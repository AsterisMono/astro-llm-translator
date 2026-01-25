import fs from "node:fs/promises";
import path from "node:path";
import type { SegmentState, TranslationState } from "./types";

export class StateManager {
  private rootDir: string;
  private stateFilePath: string;
  private segmentStateFilePath: string;

  public translationState: TranslationState = {};
  public segmentState: SegmentState = {};

  private saveQueue: Promise<void> = Promise.resolve();

  constructor(rootDir: string) {
    this.rootDir = rootDir;
    this.stateFilePath = path.join(rootDir, "src", ".translator.json");
    this.segmentStateFilePath = path.join(
      rootDir,
      "src",
      ".translator-segments.json",
    );
  }

  async load(): Promise<void> {
    try {
      const stateContent = await fs.readFile(this.stateFilePath, "utf-8");
      this.translationState = JSON.parse(stateContent);
    } catch {
      this.translationState = {};
    }

    try {
      const segContent = await fs.readFile(this.segmentStateFilePath, "utf-8");
      this.segmentState = JSON.parse(segContent);
    } catch {
      this.segmentState = {};
    }
  }

  async saveTranslationState(): Promise<void> {
    this.saveQueue = this.saveQueue
      .then(async () => {
        try {
          await fs.writeFile(
            this.stateFilePath,
            JSON.stringify(this.translationState, null, 2),
          );
        } catch (e) {
          console.error(`Failed to save translation state: ${e}`);
        }
      })
      .catch((e) => {
        console.error(`Save queue error (Translation): ${e}`);
      });
    return this.saveQueue;
  }

  async saveSegmentState(): Promise<void> {
    this.saveQueue = this.saveQueue
      .then(async () => {
        try {
          await fs.writeFile(
            this.segmentStateFilePath,
            JSON.stringify(this.segmentState, null, 2),
          );
        } catch (e) {
          console.error(`Failed to save segment state: ${e}`);
        }
      })
      .catch((e) => {
        console.error(`Save queue error (Segment): ${e}`);
      });
    return this.saveQueue;
  }

  updateTranslationEntry(
    key: string,
    hash: string,
    relativePath: string,
  ): void {
    if (!this.translationState[key]) {
      this.translationState[key] = {
        sourceHash: hash,
        relativePath,
        completedLangs: [],
      };
    } else {
      this.translationState[key].sourceHash = hash;
      this.translationState[key].relativePath = relativePath;
      this.translationState[key].completedLangs = [];
    }
  }

  markLanguageCompleted(key: string, lang: string): void {
    if (
      this.translationState[key] &&
      !this.translationState[key].completedLangs.includes(lang)
    ) {
      this.translationState[key].completedLangs.push(lang);
    }
  }

  getEntry(key: string) {
    return this.translationState[key];
  }

  removeEntry(key: string) {
    delete this.translationState[key];
  }

  getSegmentTranslation(segment: string, lang: string): string | undefined {
    return this.segmentState[segment]?.[lang];
  }

  setSegmentTranslation(
    segment: string,
    lang: string,
    translation: string,
  ): void {
    if (!this.segmentState[segment]) {
      this.segmentState[segment] = {};
    }
    this.segmentState[segment][lang] = translation;
  }
}
