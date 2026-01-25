import fs from "node:fs/promises";
import path from "node:path";
import type { AstroIntegrationLogger } from "astro";
import type { StateManager } from "./state-manager";

export class MoveDetector {
  constructor(
    private rootDir: string,
    private contentDir: string,
    private stateManager: StateManager,
    private logger: AstroIntegrationLogger,
  ) {}

  async handleMove(
    key: string,
    currentHash: string,
    file: string,
    stateEntry: {
      sourceHash: string;
      relativePath: string;
      completedLangs: string[];
    },
  ): Promise<boolean> {
    const oldRelativePath = stateEntry.relativePath;

    if (stateEntry.sourceHash === currentHash) {
      this.logger.info(
        `Detected file move for slug "${key}": ${oldRelativePath} -> ${file}. Moving translations...`,
      );

      await Promise.all(
        stateEntry.completedLangs.map(async (lang) => {
          const oldTargetPath = path.join(
            this.rootDir,
            this.contentDir,
            lang,
            oldRelativePath,
          );
          const newTargetPath = path.join(
            this.rootDir,
            this.contentDir,
            lang,
            file,
          );

          try {
            await fs.mkdir(path.dirname(newTargetPath), { recursive: true });
            await fs.rename(oldTargetPath, newTargetPath);
          } catch (e) {
            this.logger.warn(`Failed to move translation (${lang}): ${e}`);
          }
        }),
      );

      const completedLangs = [...stateEntry.completedLangs];

      this.stateManager.updateTranslationEntry(key, currentHash, file);

      completedLangs.forEach((lang) =>
        this.stateManager.markLanguageCompleted(key, lang),
      );

      await this.stateManager.saveTranslationState();
      return true;
    }

    this.logger.info(
      `Detected file move with update for slug "${key}". Cleaning up old path...`,
    );

    await Promise.all(
      stateEntry.completedLangs.map(async (lang) => {
        const oldTargetPath = path.join(
          this.rootDir,
          this.contentDir,
          lang,
          oldRelativePath,
        );
        try {
          await fs.unlink(oldTargetPath);
        } catch {}
      }),
    );

    return false;
  }
}
