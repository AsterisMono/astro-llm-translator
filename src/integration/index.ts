import fs from "node:fs/promises";
import path from "node:path";
import type { AstroIntegration } from "astro";
import { glob } from "glob";
import "dotenv/config";

import { StateManager } from "./state-manager";
import { Translator } from "./translator";
import { type TranslatorOptions, TranslatorOptionsSchema } from "./types";
import { computeHash, ensureBanner, getKey } from "./utils";

export default function llmTranslator(
  inputOptions: TranslatorOptions,
): AstroIntegration {
  const options = TranslatorOptionsSchema.parse(inputOptions);
  const {
    sourceLang,
    targetLangs,
    contentDir = "src/content/docs",
    banner,
  } = options;

  return {
    name: "astro-llm-translator",
    hooks: {
      "astro:config:setup": async ({ command, logger }) => {
        // Only run during build or dev startup
        if (command !== "build" && command !== "dev") return;

        if (process.env.ASTRO_LLM_SKIP_TRANSLATE) {
          logger.info("ASTRO_LLM_SKIP_TRANSLATE is set, skipping translation.");
          return;
        }

        logger.info("Starting LLM Translation...");

        let translator: Translator;
        try {
          translator = new Translator(options);
        } catch (e) {
          logger.error(
            `Translator init failed: ${e instanceof Error ? e.message : String(e)}`,
          );
          return;
        }

        const rootDir = process.cwd();
        const stateManager = new StateManager(rootDir);
        await stateManager.load();

        const isRootSource = sourceLang === "root";
        const sourceDir = isRootSource
          ? path.join(rootDir, contentDir)
          : path.join(rootDir, contentDir, sourceLang);

        const ignore = isRootSource
          ? targetLangs.map((lang) => `${lang}/**`)
          : [];
        const sourceFiles = await glob("**/*.{md,mdx}", {
          cwd: sourceDir,
          ignore,
        });

        if (sourceFiles.length === 0) {
          logger.warn(`No source files found in ${sourceDir}`);
        }

        const foundKeys = new Set<string>();

        for (const rawFile of sourceFiles) {
          const file = rawFile.normalize("NFC");
          const sourceFilePath = path.join(sourceDir, file);

          let sourceContent = "";
          try {
            sourceContent = await fs.readFile(sourceFilePath, "utf-8");
          } catch (_e) {
            logger.error(`Failed to read source file: ${file}`);
            continue;
          }

          const key = getKey(sourceContent, file);
          foundKeys.add(key);

          // --- Directory Segment Translation ---
          const dir = path.dirname(file);
          if (dir !== "." && dir !== "") {
            const segments = dir.split(path.sep);
            for (const segment of segments) {
              for (const lang of targetLangs) {
                if (!stateManager.getSegmentTranslation(segment, lang)) {
                  logger.info(
                    `Translating directory segment "${segment}" to ${lang}...`,
                  );
                  try {
                    const translatedSeg = await translator.translateSegment(
                      segment,
                      lang,
                    );
                    stateManager.setSegmentTranslation(
                      segment,
                      lang,
                      translatedSeg,
                    );
                    await stateManager.saveSegmentState();
                  } catch (e) {
                    logger.warn(`Failed to translate segment ${segment}: ${e}`);
                  }
                }
              }
            }
          }

          // --- Change Detection & Move Logic ---
          const currentHash = computeHash(sourceContent);
          const stateEntry = stateManager.getEntry(key);

          // Detect Move
          if (stateEntry && stateEntry.relativePath !== file) {
            const oldRelativePath = stateEntry.relativePath;

            if (stateEntry.sourceHash === currentHash) {
              // Case A: Pure Move
              logger.info(
                `Detected file move for slug "${key}": ${oldRelativePath} -> ${file}. Moving translations...`,
              );

              for (const lang of stateEntry.completedLangs) {
                const oldTargetPath = path.join(
                  rootDir,
                  contentDir,
                  lang,
                  oldRelativePath,
                );
                const newTargetPath = path.join(
                  rootDir,
                  contentDir,
                  lang,
                  file,
                );

                try {
                  await fs.mkdir(path.dirname(newTargetPath), {
                    recursive: true,
                  });
                  await fs.rename(oldTargetPath, newTargetPath);
                } catch (e) {
                  logger.warn(`Failed to move translation: ${e}`);
                }
              }

              // Backup completed langs before update clears them
              const completedLangs = [...stateEntry.completedLangs];

              stateManager.updateTranslationEntry(key, currentHash, file);

              // Restore completed langs
              // biome-ignore lint/suspicious/useIterableCallbackReturn: suppressed
              completedLangs.forEach((lang) =>
                stateManager.markLanguageCompleted(key, lang),
              );

              await stateManager.saveTranslationState();
              continue;
            } else {
              // Case B: Move + Update (Cleanup old, then re-translate)
              logger.info(
                `Detected file move with update for slug "${key}". Cleaning up old path...`,
              );
              for (const lang of stateEntry.completedLangs) {
                const oldTargetPath = path.join(
                  rootDir,
                  contentDir,
                  lang,
                  oldRelativePath,
                );
                try {
                  await fs.unlink(oldTargetPath);
                } catch {}
              }
              // Proceed to normal translation flow
            }
          }

          // Initialize/Update State
          if (!stateEntry || currentHash !== stateEntry.sourceHash) {
            stateManager.updateTranslationEntry(key, currentHash, file);
            await stateManager.saveTranslationState();
          }

          // --- Translation Loop ---
          for (const lang of targetLangs) {
            const targetDir = path.join(rootDir, contentDir, lang);
            const targetFilePath = path.join(targetDir, file);

            // Check completion & existence
            let isCompleted = stateManager
              .getEntry(key)
              ?.completedLangs.includes(lang);
            if (isCompleted) {
              try {
                await fs.access(targetFilePath);
              } catch {
                isCompleted = false;
                logger.warn(
                  `Missing file for ${lang}/${file}. Re-translating...`,
                );
              }
            }

            if (!isCompleted) {
              logger.info(`Translating ${file} to ${lang}...`);
              try {
                await fs.mkdir(path.dirname(targetFilePath), {
                  recursive: true,
                });

                const translatedContent = await translator.translateContent(
                  sourceContent,
                  sourceLang,
                  lang,
                  sourceFilePath,
                  targetFilePath,
                  logger,
                );

                const finalContent = ensureBanner(
                  translatedContent,
                  banner?.[lang],
                );
                await fs.writeFile(
                  targetFilePath,
                  finalContent || translatedContent,
                );
                stateManager.markLanguageCompleted(key, lang);
                await stateManager.saveTranslationState();

                logger.info(`✓ Translated ${file} to ${lang}`);
              } catch (error) {
                logger.error(
                  `Failed to translate ${file} to ${lang}: ${error}`,
                );
              }
            } else {
              // --- Skip Path (Check for banner updates) ---
              const bannerText = banner?.[lang];
              if (bannerText) {
                try {
                  const existingContent = await fs.readFile(
                    targetFilePath,
                    "utf-8",
                  );
                  const updatedContent = ensureBanner(
                    existingContent,
                    bannerText,
                  );
                  if (updatedContent) {
                    await fs.writeFile(targetFilePath, updatedContent);
                    logger.info(`Updated banner for ${file} (${lang})`);
                  }
                } catch (e) {
                  logger.warn(`Failed to update banner for ${file} (${lang})`);
                }
              }

              // Skipping log to reduce noise, or keep debug level
              logger.info(`Skipping ${file} (${lang}) - up to date.`);
            }
          }
        }

        // --- Orphan Cleanup ---
        for (const key of Object.keys(stateManager.translationState)) {
          if (!foundKeys.has(key)) {
            logger.info(`Source file for key "${key}" deleted. Cleaning up...`);
            const entry = stateManager.getEntry(key);
            if (!entry) continue;

            const relativePath = entry.relativePath;
            for (const lang of targetLangs) {
              const targetPath = path.join(
                rootDir,
                contentDir,
                lang,
                relativePath,
              );
              try {
                await fs.unlink(targetPath);
                logger.info(`Deleted orphan translation: ${targetPath}`);
              } catch {}
            }
            stateManager.removeEntry(key);
            await stateManager.saveTranslationState();
          }
        }

        logger.info("LLM Translation complete.");
      },
    },
  };
}
