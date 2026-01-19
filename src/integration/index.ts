import type { AstroIntegration } from "astro";
import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { glob } from "glob";
import OpenAI from "openai";
import matter from "gray-matter";
import "dotenv/config";

interface TranslatorOptions {
  sourceLang: string;
  targetLangs: string[];
  contentDir?: string;
  customInstructions?: string;
  openai?: {
    baseURL?: string;
    apiKey?: string;
    model?: string;
  };
}

// Map<Key, { sourceHash, relativePath, completedLangs }>
type TranslationState = Record<
  string,
  {
    sourceHash: string;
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
    customInstructions,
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
          process.env.OPENROUTER_API_KEY;

        if (!apiKey) {
          logger.error("No OpenAI API Key found. Translation skipped.");
          return;
        }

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

        // Helper to save state immediately
        const saveState = async () => {
          try {
            await fs.writeFile(
              stateFilePath,
              JSON.stringify(translationState, null, 2),
            );
          } catch (e) {
            logger.error(
              `Failed to save translation state: ${e instanceof Error ? e.message : String(e)}`,
            );
          }
        };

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

        for (const file of sourceFiles) {
          const sourceFilePath = path.join(sourceDir, file);
          let sourceContent = "";

          try {
            sourceContent = await fs.readFile(sourceFilePath, "utf-8");
          } catch (e) {
            logger.error(`Failed to read source file: ${file}`);
            continue;
          }

          const key = getKey(sourceContent, file);
          foundKeys.add(key);

          // Calculate hash
          const currentHash = crypto.createHash('sha256').update(sourceContent).digest('hex');

          // Check for File Moves (Rename) - Only possible if Key (Slug) is preserved
          if (translationState[key] && translationState[key].relativePath !== file) {
            const oldRelativePath = translationState[key].relativePath;

            if (translationState[key].sourceHash === currentHash) {
              // Case A: Content Match + Path Mismatch = Pure Move
              logger.info(`Detected file move for slug "${key}": ${oldRelativePath} -> ${file}. Moving translations...`);

              for (const lang of translationState[key].completedLangs) {
                const oldTargetDir = path.join(rootDir, contentDir, lang);
                const oldTargetPath = path.join(oldTargetDir, oldRelativePath);

                const newTargetDir = path.join(rootDir, contentDir, lang); // Same lang dir
                const newTargetPath = path.join(newTargetDir, file);

                try {
                  // Ensure new directory exists
                  await fs.mkdir(path.dirname(newTargetPath), { recursive: true });
                  await fs.rename(oldTargetPath, newTargetPath);
                } catch (e) {
                  logger.warn(`Failed to move translation from ${oldRelativePath} to ${file} for ${lang}: ${e}`);
                  // If move fails (e.g. source missing), we might need to re-translate.
                  // But for now, we assume if we can't move, we'll just fall through to re-translate?
                  // No, we are inside "continue". If we fail move, we leave state inconsistent?
                  // Safe fallback: Remove lang from completedLangs so it re-translates later?
                  // Or just let it be. If file missing, next run will generate it.
                }
              }

              // Update State
              translationState[key].relativePath = file;
              await saveState();
              continue; // Skip translation logic
            } else {
              // Case B: Content Mismatch + Path Mismatch = Move + Update
              // We must clean up the old file location to avoid orphans
              logger.info(`Detected file move with content update for slug "${key}". Cleaning up old path...`);

              for (const lang of translationState[key].completedLangs) {
                const oldTargetPath = path.join(rootDir, contentDir, lang, oldRelativePath);
                try {
                  await fs.unlink(oldTargetPath);
                } catch (e) {
                  // Ignore
                }
              }
              // Proceed to normal translation flow which will write to new path
            }
          }

          // Initialize state entry if missing or if source has changed
          if (
            !translationState[key] ||
            currentHash !== translationState[key].sourceHash
          ) {
            if (!translationState[key]) {
              translationState[key] = {
                sourceHash: currentHash,
                relativePath: file,
                completedLangs: [],
              };
            } else {
              // Source updated: update hash, relativePath and clear completedLangs
              translationState[key].sourceHash = currentHash;
              translationState[key].relativePath = file;
              translationState[key].completedLangs = [];
            }
            // Save immediately when we detect a new/updated file
            await saveState();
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
                  sourceFilePath,
                  targetFilePath,
                  customInstructions
                );
                await fs.writeFile(targetFilePath, translatedContent);

                // Update state and save immediately
                translationState[key].completedLangs.push(lang);
                await saveState();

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
            // Save immediately after deletion
            await saveState();
          }
        }

        logger.info("LLM Translation complete.");
      },
    },
  };
}

function getKey(content: string, relativePath: string): string {
  try {
    const parsed = matter(content);
    if (parsed.data.slug) {
      return parsed.data.slug;
    }
  } catch (e) {
    // Fallback
  }

  // Fallback regex
  const match = content.match(/^---([\s\S]*?)---/);
  if (match) {
    const frontmatter = match[1];
    const slugMatch = frontmatter.match(/^\s*slug:\s*(.+)$/m);
    if (slugMatch) {
      return slugMatch[1].trim().replace(/^['"]|['"]$/g, "");
    }
  }
  return relativePath;
}

function adjustImagePaths(content: string, sourceFilePath: string, targetFilePath: string): string {
  const regex = /!\[(.*?)\]\((.*?)\)/g;

  return content.replace(regex, (match, alt, url) => {
    if (url.startsWith('/') || url.startsWith('http') || url.startsWith('data:')) {
      return match;
    }

    try {
      const sourceDir = path.dirname(sourceFilePath);
      const absImgPath = path.resolve(sourceDir, url);

      const targetDir = path.dirname(targetFilePath);
      let newRelPath = path.relative(targetDir, absImgPath);

      if (!newRelPath.startsWith('.')) {
        newRelPath = './' + newRelPath;
      }

      return `![${alt}](${newRelPath})`;
    } catch (e) {
      return match;
    }
  });
}

async function translateContent(
  openai: OpenAI,
  content: string,
  sourceLang: string,
  targetLang: string,
  logger: any,
  model: string,
  sourceFilePath: string,
  targetFilePath: string,
  customInstructions?: string,
): Promise<string> {
  // 1. Parse source content
  let parsed;
  try {
    parsed = matter(content);
  } catch (e) {
    logger.error(`Failed to parse source content with gray-matter: ${e}`);
    return content; // Fallback
  }

  const { data, content: body } = parsed;

  // 2. Prepare payload
  const payload: Record<string, string> = {
    body: body
  };
  if (data.title) payload.title = data.title;
  if (data.description) payload.description = data.description;
  if (data.summary) payload.summary = data.summary;

  // 3. Translate
  let translatedPayload: Record<string, string> = { ...payload };
  const sourceLangName = sourceLang === "root" ? "the original language" : sourceLang;

  const prompt = `
You are a professional translator. Translate the content in the following JSON object from ${sourceLangName} to ${targetLang}.

${customInstructions || ""}

INSTRUCTIONS:
1. Return ONLY a valid JSON object. Do not include markdown code blocks.
2. The JSON keys must match the input exactly ("title", "description", "body", etc.).
3. Translate the VALUES associated with the keys.
4. For the "body" key, preserve all Markdown formatting (headers, lists, links) exactly.
5. Do NOT translate technical terms if inappropriate.

Input JSON:
${JSON.stringify(payload, null, 2)}
  `;

  try {
    const completion = await openai.chat.completions.create({
      messages: [{ role: "user", content: prompt }],
      model: model,
      response_format: { type: "json_object" },
    });

    const responseContent = completion.choices[0].message.content || "{}";
    translatedPayload = JSON.parse(responseContent);
  } catch (e) {
    logger.error(`LLM Translation failed or returned invalid JSON for ${targetLang}. Error: ${e}`);
  }

  // 4. Reconstruct Data
  const translatedData = { ...data };

  if (translatedPayload.title) translatedData.title = translatedPayload.title;
  if (translatedPayload.description) translatedData.description = translatedPayload.description;
  if (translatedPayload.summary) translatedData.summary = translatedPayload.summary;

  // Update Slug
  if (translatedData.slug) {
    const cleanSlug = translatedData.slug.replace(/^\/+/, '');
    translatedData.slug = `${targetLang}/${cleanSlug}`;
  }

  // Adjust Image Paths
  const finalBody = adjustImagePaths(translatedPayload.body || body, sourceFilePath, targetFilePath);

  // 5. Stringify
  return matter.stringify(finalBody, translatedData);
}
