import fs from "node:fs/promises";
import path from "node:path";
import type { AstroIntegrationLogger } from "astro";
import pLimit from "p-limit";
import { MoveDetector } from "./move-detector";
import { OrphanCleaner } from "./orphan-cleaner";
import type { StateManager } from "./state-manager";
import type { Translator } from "./translator";
import type { TranslatorOptions } from "./types";
import { computeHash, ensureBanner, getKey } from "./utils";

export class TranslationOrchestrator {
  private limit: ReturnType<typeof pLimit>;
  private moveDetector: MoveDetector;
  private orphanCleaner: OrphanCleaner;

  constructor(
    private options: TranslatorOptions,
    private translator: Translator,
    private stateManager: StateManager,
    private logger: AstroIntegrationLogger,
    private rootDir: string,
  ) {
    const concurrency = options.concurrency || 5;
    this.limit = pLimit(concurrency);

    this.moveDetector = new MoveDetector(
      rootDir,
      options.contentDir || "src/content/docs",
      stateManager,
      logger,
    );

    this.orphanCleaner = new OrphanCleaner(
      rootDir,
      options.contentDir || "src/content/docs",
      options.targetLangs,
      stateManager,
      logger,
    );
  }

  async translateFile(
    file: string,
    sourceContent: string,
    key: string,
    sourceDir: string,
  ): Promise<void> {
    const {
      sourceLang,
      targetLangs,
      contentDir = "src/content/docs",
      banner,
    } = this.options;

    const dir = path.dirname(file);
    if (dir !== "." && dir !== "") {
      const segments = dir.split(path.sep);
      for (const segment of segments) {
        for (const lang of targetLangs) {
          if (!this.stateManager.getSegmentTranslation(segment, lang)) {
            this.logger.info(
              `Translating directory segment "${segment}" to ${lang}...`,
            );
            try {
              const translatedSeg = await this.translator.translateSegment(
                segment,
                lang,
              );
              this.stateManager.setSegmentTranslation(
                segment,
                lang,
                translatedSeg,
              );
              await this.stateManager.saveSegmentState();
            } catch (e) {
              this.logger.warn(`Failed to translate segment ${segment}: ${e}`);
            }
          }
        }
      }
    }

    const currentHash = computeHash(sourceContent);
    const stateEntry = this.stateManager.getEntry(key);
    const sourceFilePath = path.join(sourceDir, file);

    if (stateEntry && stateEntry.relativePath !== file) {
      const handled = await this.moveDetector.handleMove(
        key,
        currentHash,
        file,
        stateEntry,
      );
      if (handled) return;
    }

    if (!stateEntry || currentHash !== stateEntry.sourceHash) {
      this.stateManager.updateTranslationEntry(key, currentHash, file);
      await this.stateManager.saveTranslationState();
    }

    await Promise.all(
      targetLangs.map(async (lang) => {
        const targetDir = path.join(this.rootDir, contentDir, lang);
        const targetFilePath = path.join(targetDir, file);

        let isCompleted = this.stateManager
          .getEntry(key)
          ?.completedLangs.includes(lang);

        if (isCompleted) {
          try {
            await fs.access(targetFilePath);
          } catch {
            isCompleted = false;
            this.logger.warn(
              `Missing file for ${lang}/${file}. Re-translating...`,
            );
          }
        }

        if (!isCompleted) {
          this.logger.info(`Translating ${file} to ${lang}...`);
          try {
            await fs.mkdir(path.dirname(targetFilePath), { recursive: true });

            const translatedContent = await this.translator.translateContent(
              sourceContent,
              sourceLang,
              lang,
              sourceFilePath,
              targetFilePath,
              this.logger,
            );

            const finalContent = ensureBanner(
              translatedContent,
              banner?.[lang],
            );
            await fs.writeFile(
              targetFilePath,
              finalContent || translatedContent,
            );

            this.stateManager.markLanguageCompleted(key, lang);
            await this.stateManager.saveTranslationState();

            this.logger.info(`✓ Translated ${file} to ${lang}`);
          } catch (error) {
            (this.logger as any).error(
              `Failed to translate ${file} to ${lang}`,
              error,
            );
          }
        } else {
          const bannerText = banner?.[lang];
          if (bannerText) {
            try {
              const existingContent = await fs.readFile(
                targetFilePath,
                "utf-8",
              );
              const updatedContent = ensureBanner(existingContent, bannerText);
              if (updatedContent) {
                await fs.writeFile(targetFilePath, updatedContent);
                this.logger.info(`Updated banner for ${file} (${lang})`);
              }
            } catch (e) {
              this.logger.warn(`Failed to update banner for ${file} (${lang})`);
            }
          }
          this.logger.info(`Skipping ${file} (${lang}) - up to date.`);
        }
      }),
    );
  }

  async run(sourceFiles: string[], sourceDir: string): Promise<Set<string>> {
    const foundKeys = new Set<string>();

    const promises = sourceFiles.map((rawFile) => {
      return this.limit(async () => {
        const file = rawFile.normalize("NFC");
        const sourceFilePath = path.join(sourceDir, file);

        let sourceContent = "";
        try {
          sourceContent = await fs.readFile(sourceFilePath, "utf-8");
        } catch (_e) {
          this.logger.error(`Failed to read source file: ${file}`);
          return;
        }

        const key = getKey(sourceContent, file);
        foundKeys.add(key);

        await this.translateFile(file, sourceContent, key, sourceDir);
      });
    });

    await Promise.all(promises);

    await this.orphanCleaner.cleanup(foundKeys);

    return foundKeys;
  }
}
