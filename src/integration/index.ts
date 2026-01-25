import path from "node:path";
import type { AstroIntegration } from "astro";
import { glob } from "glob";
import "dotenv/config";

import { TranslationOrchestrator } from "./orchestrator";
import { StateManager } from "./state-manager";
import { Translator } from "./translator";
import { type TranslatorOptions, TranslatorOptionsSchema } from "./types";

export default function llmTranslator(
  inputOptions: TranslatorOptions,
): AstroIntegration {
  const options = TranslatorOptionsSchema.parse(inputOptions);
  const {
    sourceLang,
    targetLangs,
    contentDir = "src/content/docs",
    extensions = [".md", ".mdx"],
  } = options;

  return {
    name: "astro-llm-translator",
    hooks: {
      "astro:config:setup": async ({ command, logger }) => {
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

        const orchestrator = new TranslationOrchestrator(
          options,
          translator,
          stateManager,
          logger,
          rootDir,
        );

        const isRootSource = sourceLang === "root";
        const sourceDir = isRootSource
          ? path.join(rootDir, contentDir)
          : path.join(rootDir, contentDir, sourceLang);

        const ignore = isRootSource
          ? targetLangs.map((lang) => `${lang}/**`)
          : [];

        const extPattern = extensions
          .map((e) => (e.startsWith(".") ? e.slice(1) : e))
          .join(",");
        const pattern = `**/*.{${extPattern}}`;

        const sourceFiles = await glob(pattern, {
          cwd: sourceDir,
          ignore,
        });

        if (sourceFiles.length === 0) {
          logger.warn(`No source files found in ${sourceDir}`);
        }

        await orchestrator.run(sourceFiles, sourceDir);

        logger.info("LLM Translation complete.");
      },
    },
  };
}
