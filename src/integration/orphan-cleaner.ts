import fs from "node:fs/promises";
import path from "node:path";
import type { AstroIntegrationLogger } from "astro";
import type { StateManager } from "./state-manager";

export class OrphanCleaner {
  constructor(
    private rootDir: string,
    private contentDir: string,
    private targetLangs: string[],
    private stateManager: StateManager,
    private logger: AstroIntegrationLogger,
  ) {}

  async cleanup(foundKeys: Set<string>): Promise<void> {
    const removalPromises: Promise<void>[] = [];

    for (const key of Object.keys(this.stateManager.translationState)) {
      if (!foundKeys.has(key)) {
        this.logger.info(
          `Source file for key "${key}" deleted. Cleaning up...`,
        );
        const entry = this.stateManager.getEntry(key);
        if (!entry) continue;

        const relativePath = entry.relativePath;

        const fileRemovals = this.targetLangs.map(async (lang) => {
          const targetPath = path.join(
            this.rootDir,
            this.contentDir,
            lang,
            relativePath,
          );
          try {
            await fs.unlink(targetPath);
            this.logger.info(`Deleted orphan translation: ${targetPath}`);
          } catch (e: any) {
            if (e.code !== "ENOENT") {
              this.logger.warn(
                `Failed to delete orphan ${targetPath}: ${e.message}`,
              );
            }
          }
        });

        removalPromises.push(...fileRemovals);

        this.stateManager.removeEntry(key);
      }
    }

    if (removalPromises.length > 0) {
      await Promise.all(removalPromises);
      await this.stateManager.saveTranslationState();
    }
  }
}
