import fs from "node:fs/promises";
import path from "node:path";
import type { StarlightPlugin } from "@astrojs/starlight/types";
import { generateMultilingualSidebar } from "./sidebar-utils";
import type { SegmentState } from "./types";

export default function starlightTranslator(): StarlightPlugin {
  return {
    name: "astro-llm-translator-starlight",
    hooks: {
      async setup({ config, updateConfig, logger }) {
        let segmentState: SegmentState = {};
        try {
          const statePath = path.resolve(
            process.cwd(),
            "src",
            ".translator-segments.json",
          );
          const content = await fs.readFile(statePath, "utf-8");
          segmentState = JSON.parse(content);
        } catch (e) {
          // Ignore
        }

        const locales = config.locales ? Object.keys(config.locales) : ["root"];
        const sourceLocale = config.defaultLocale || "root";
        const targetLocales = locales.filter((l) => l !== sourceLocale);

        // Helper to expand sidebar items
        const expandItems = (items: any[]): any[] => {
          return items.flatMap((item) => {
            if (item.autogenerate) {
              const dir = item.autogenerate.directory;
              const generated = generateMultilingualSidebar(
                "src/content/docs",
                dir,
                sourceLocale,
                targetLocales,
                segmentState,
              );

              // If the autogenerate was wrapped in a group with label, preserve it
              if (item.label) {
                return [
                  {
                    label: item.label,
                    translations: item.translations,
                    items: generated,
                    collapsed: item.collapsed,
                  },
                ];
              }
              return generated;
            } else if (item.items) {
              return [
                {
                  ...item,
                  items: expandItems(item.items),
                },
              ];
            }
            return [item];
          });
        };

        if (Array.isArray(config.sidebar)) {
          const newSidebar = expandItems(config.sidebar);
          updateConfig({
            sidebar: newSidebar,
          });
          logger.info("Starlight sidebar expanded with multilingual labels.");
        }
      },
    },
  };
}
