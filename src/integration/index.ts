import type { AstroIntegration } from "astro";
import fs from "node:fs/promises";
import path from "node:path";
import { glob } from "glob";
import OpenAI from "openai";
import "dotenv/config";

interface TranslatorOptions {
  sourceLang: string;
  targetLangs: string[];
  contentDir?: string;
  openai?: {
    baseURL?: string;
    apiKey?: string;
    model?: string;
  };
}

// Map<Key, { sourceMtime, relativePath, completedLangs }>
type TranslationState = Record<
  string,
  {
    sourceMtime: number;
    relativePath: string;
    completedLangs: string[];
  }
>;

export default function llmTranslator(
  options: TranslatorOptions,
): AstroIntegration {
  const {
    sourceLang,
    targetLangs,
    contentDir = "src/content/docs",
    openai: openaiConfig = {},
  } = options;

  return {
    name: "astro-llm-translator",
    hooks: {
      "astro:config:setup": async ({ command, logger }) => {
        // Only run during build or dev startup
        if (command !== "build" && command !== "dev") return;

        logger.info("Starting LLM Translation...");

        // Resolve API Key and Base URL
        const apiKey =
          openaiConfig.apiKey ||
          process.env.OPENAI_API_KEY ||
          process.env.OPENROUTER_API_KEY ||
          "mock-key";
        const baseURL =
          openaiConfig.baseURL ||
          process.env.OPENAI_BASE_URL ||
          process.env.OPENROUTER_BASE_URL;
        const model =
          openaiConfig.model || process.env.OPENAI_MODEL || "gpt-4o-mini";

        const openai = new OpenAI({
          apiKey,
          baseURL,
        });

        const rootDir = process.cwd();
        const stateFilePath = path.join(rootDir, "src", ".translator.json");

        // Load state
        let translationState: TranslationState = {};
        try {
          const stateContent = await fs.readFile(stateFilePath, "utf-8");
          translationState = JSON.parse(stateContent);
        } catch (e) {
          // File doesn't exist or is invalid, start fresh
        }

        let stateChanged = false;
        const isRootSource = sourceLang === "root";

        // Determine source directory
        const sourceDir = isRootSource
          ? path.join(rootDir, contentDir)
          : path.join(rootDir, contentDir, sourceLang);

        // Find all source files
        const ignore = isRootSource
          ? targetLangs.map((lang) => `${lang}/**`)
          : [];

        const sourceFiles = await glob("**/*.{md,mdx}", {
          cwd: sourceDir,
          ignore,
        });

        const foundKeys = new Set<string>();

        if (sourceFiles.length === 0) {
          logger.warn(`No source files found in ${sourceDir}`);
        }

        const isMock = apiKey === "mock-key";

        for (const file of sourceFiles) {
          const sourceFilePath = path.join(sourceDir, file);
          let sourceContent = "";
          let sourceStats;

          try {
            sourceContent = await fs.readFile(sourceFilePath, "utf-8");
            sourceStats = await fs.stat(sourceFilePath);
          } catch (e) {
            logger.error(`Failed to read source file: ${file}`);
            continue;
          }

          const key = getKey(sourceContent, file);
          foundKeys.add(key);
          const currentMtime = sourceStats.mtimeMs;

          // Initialize state entry if missing or if source has changed
          if (
            !translationState[key] ||
            currentMtime > translationState[key].sourceMtime
          ) {
            if (!translationState[key]) {
              translationState[key] = {
                sourceMtime: currentMtime,
                relativePath: file,
                completedLangs: [],
              };
            } else {
              // Source updated: update mtime, relativePath and clear completedLangs
              translationState[key].sourceMtime = currentMtime;
              translationState[key].relativePath = file;
              translationState[key].completedLangs = [];
              stateChanged = true;
            }
          }

          for (const lang of targetLangs) {
            const targetDir = path.join(rootDir, contentDir, lang);
            const targetFilePath = path.join(targetDir, file);

            // Check if already translated
            const isCompleted =
              translationState[key].completedLangs.includes(lang);

            if (!isCompleted) {
              logger.info(`Translating ${file} to ${lang}...`);

              try {
                // Ensure directory exists
                await fs.mkdir(path.dirname(targetFilePath), {
                  recursive: true,
                });

                const translatedContent = await translateContent(
                  openai,
                  sourceContent,
                  sourceLang,
                  lang,
                  logger,
                  model,
                  isMock,
                );
                await fs.writeFile(targetFilePath, translatedContent);

                // Update state
                translationState[key].completedLangs.push(lang);
                stateChanged = true;

                logger.info(`✓ Translated ${file} to ${lang}`);
              } catch (error) {
                logger.error(
                  `Failed to translate ${file} to ${lang}: ${error instanceof Error ? error.message : String(error)}`,
                );
              }
            } else {
              logger.info(`Skipping ${file} (${lang}) - up to date.`);
            }
          }
        }

        // Handle deletions
        for (const key of Object.keys(translationState)) {
          if (!foundKeys.has(key)) {
            logger.info(`Source file for key "${key}" deleted. Cleaning up...`);

            // Use stored relativePath for accurate deletion
            // Fallback to key if relativePath is missing (legacy state)
            const relativePath = translationState[key].relativePath || key;

            for (const lang of targetLangs) {
              const targetDir = path.join(rootDir, contentDir, lang);
              const targetFilePath = path.join(targetDir, relativePath);

              try {
                await fs.unlink(targetFilePath);
                logger.info(`Deleted orphan translation: ${targetFilePath}`);
              } catch (e) {
                // Ignore if file not found
              }
            }

            delete translationState[key];
            stateChanged = true;
          }
        }

        if (stateChanged) {
          await fs.writeFile(
            stateFilePath,
            JSON.stringify(translationState, null, 2),
          );
          logger.info("Updated translation state.");
        }

        logger.info("LLM Translation complete.");
      },
    },
  };
}

function getKey(content: string, relativePath: string): string {
  const match = content.match(/^---([\s\S]*?)---/);
  if (match) {
    const frontmatter = match[1];
    // Simple regex to match "slug: value" or "slug: 'value'"
    const slugMatch = frontmatter.match(/^\s*slug:\s*(.+)$/m);
    if (slugMatch) {
      return slugMatch[1].trim().replace(/^['"]|['"]$/g, "");
    }
  }
  return relativePath;
}

async function translateContent(
  openai: OpenAI,
  content: string,
  sourceLang: string,
  targetLang: string,
  logger: any,
  model: string,
  isMock: boolean,
): Promise<string> {
  // If no API key is set, return a mock translation
  if (isMock) {
    logger.warn("No valid API key found. Using mock translation.");
    return content
      .replace(/^title: "(.*)"/m, `title: "[${targetLang}] $1"`)
      .replace(/^# (.*)/m, `# [${targetLang}] $1`);
  }

  const sourceLangName =
    sourceLang === "root" ? "the original language" : sourceLang;

  // Basic prompt to preserve frontmatter and translate content
  const prompt = `
    You are a professional translator. Translate the following Markdown content from ${sourceLangName} to ${targetLang}.

    IMPORTANT INSTRUCTIONS:
    1. Preserve the Frontmatter (YAML block between ---) exactly as is, BUT translate values for keys like 'title', 'description', or 'summary' if they exist. Do NOT translate keys like 'date', 'slug', 'tags', 'layout'.
    2. Preserve all Markdown formatting (headers, lists, links, code blocks).
    3. Do not output any explanations, just the translated markdown.

    Content to translate:
    ${content}
    `;

  const completion = await openai.chat.completions.create({
    messages: [{ role: "user", content: prompt }],
    model: model,
  });

  return completion.choices[0].message.content || content;
}
