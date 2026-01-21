import type { AstroIntegration } from "astro";
import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { glob } from "glob";
import OpenAI from "openai";
import matter from "gray-matter";
import "dotenv/config";
import { processMarkdownContent } from "./markdown-processor";

interface TranslatorOptions {
  sourceLang: string;
  targetLangs: string[];
  contentDir?: string;
  customInstructions?: string;
  dictionary?: Record<string, string>;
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

// Map<Segment, Map<Lang, TranslatedSegment>>
type SegmentState = Record<string, Record<string, string>>;

export default function llmTranslator(
  options: TranslatorOptions,
): AstroIntegration {
  const {
    sourceLang,
    targetLangs,
    contentDir = "src/content/docs",
    customInstructions,
    dictionary = {},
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
        const segmentStateFilePath = path.join(rootDir, "src", ".translator-segments.json");

        // Load states
        let translationState: TranslationState = {};
        try {
          const stateContent = await fs.readFile(stateFilePath, "utf-8");
          translationState = JSON.parse(stateContent);
        } catch (e) {
          // File doesn't exist or is invalid, start fresh
        }

        let segmentState: SegmentState = {};
        try {
          const segContent = await fs.readFile(segmentStateFilePath, "utf-8");
          segmentState = JSON.parse(segContent);
        } catch (e) {
          // Fresh start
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

        const saveSegmentState = async () => {
          try {
            await fs.writeFile(
              segmentStateFilePath,
              JSON.stringify(segmentState, null, 2)
            );
          } catch (e) {
            logger.error(`Failed to save segment state: ${e}`);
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

        for (const rawFile of sourceFiles) {
          const file = rawFile.normalize('NFC');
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

          // Path Segment Translation Logic
          const dir = path.dirname(file);
          if (dir !== '.' && dir !== '') {
            const segments = dir.split(path.sep);
            for (const segment of segments) {
              if (!segmentState[segment]) {
                segmentState[segment] = {};
              }

              for (const lang of targetLangs) {
                if (!segmentState[segment][lang]) {
                  logger.info(`Translating directory segment "${segment}" to ${lang}...`);
                  try {
                    const translatedSeg = await translateSegment(openai, segment, lang, model);
                    segmentState[segment][lang] = translatedSeg;
                    await saveSegmentState();
                  } catch (e) {
                    logger.warn(`Failed to translate segment ${segment}: ${e}`);
                  }
                }
              }
            }
          }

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
            let isCompleted =
              translationState[key].completedLangs.includes(lang);

            // Double check if file actually exists
            if (isCompleted) {
              try {
                await fs.access(targetFilePath);
              } catch {
                isCompleted = false;
                logger.warn(
                  `Translation state says ${lang}/${file} is complete, but file is missing. Re-translating...`,
                );
              }
            }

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
                  customInstructions,
                  dictionary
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
      return parsed.data.slug.normalize('NFC');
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
      return slugMatch[1].trim().replace(/^['"]|['"]$/g, "").normalize('NFC');
    }
  }
  return relativePath.normalize('NFC');
}

async function translateSegment(openai: OpenAI, segment: string, targetLang: string, model: string): Promise<string> {
  const prompt = `
Translate the following directory name/category label into ${targetLang}.
Return ONLY the translated string. Keep it short and title-cased if appropriate for a menu label.
Preserve any emojis or special symbols from the original text.
Do not include quotes or extra text.

Original: "${segment}"
    `;

  try {
    const completion = await openai.chat.completions.create({
      messages: [{ role: "user", content: prompt }],
      model: model,
    });
    return completion.choices[0].message.content?.trim() || segment;
  } catch (e) {
    return segment;
  }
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
  dictionary?: Record<string, string>,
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
    body: body,
  };
  if (data.title) payload.title = data.title;
  if (data.description) payload.description = data.description;
  if (data.summary) payload.summary = data.summary;

  // 3. Translate
  let translatedPayload: Record<string, string> = { ...payload };
  const sourceLangName =
    sourceLang === "root" ? "the original language" : sourceLang;

  let dictionaryPrompt = "";
  if (dictionary && Object.keys(dictionary).length > 0) {
    dictionaryPrompt = `
USE THE FOLLOWING DICTIONARY FOR SPECIFIC TERMS:
${Object.entries(dictionary)
        .map(([key, value]) => `- "${key}": "${value}"`)
        .join("\n")}
`;
  }

  const prompt = `
You are a professional translator. Translate the content in the following JSON object from ${sourceLangName} to ${targetLang}.

${customInstructions || ""}
${dictionaryPrompt}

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
    logger.error(
      `LLM Translation failed or returned invalid JSON for ${targetLang}. Error: ${e}`,
    );
  }

  // 4. Reconstruct Data
  const translatedData = { ...data };

  if (translatedPayload.title) translatedData.title = translatedPayload.title;
  if (translatedPayload.description)
    translatedData.description = translatedPayload.description;
  if (translatedPayload.summary)
    translatedData.summary = translatedPayload.summary;

  // Update Slug
  if (translatedData.slug) {
    const cleanSlug = translatedData.slug.replace(/^\/+/, "");
    translatedData.slug = `${targetLang}/${cleanSlug}`;
  }

  // 5. Post-process (Adjust paths using pipeline)
  const finalBody = processMarkdownContent(
    translatedPayload.body || body,
    sourceFilePath,
    targetFilePath,
  );

  // 6. Stringify
  return matter.stringify(finalBody, translatedData);
}
