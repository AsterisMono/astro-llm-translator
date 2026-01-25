import { z } from "zod";

export const TranslatorOptionsSchema = z.object({
  /**
   * The language code of your source content (e.g., 'en').
   * Set to 'root' if your source files are directly inside contentDir.
   */
  sourceLang: z.string().min(1),

  /**
   * Array of language codes to translate into (e.g., ['es', 'fr']).
   */
  targetLangs: z.array(z.string().min(1)).min(1),

  /**
   * Directory relative to project root containing your content.
   * @default "src/content/docs"
   */
  contentDir: z.string().optional(),

  /**
   * Additional instructions to guide the translator.
   */
  customInstructions: z.string().optional(),

  /**
   * Key-value pairs of terms to force translation for.
   */
  dictionary: z.record(z.string()).optional(),

  /**
   * Optional configuration to inject banner content into the frontmatter.
   */
  banner: z.record(z.string()).optional(),

  /**
   * Optional configuration for the LLM client.
   */
  openai: z
    .object({
      baseURL: z.string().url().optional(),
      apiKey: z.string().optional(),
      model: z.string().optional(),
    })
    .optional(),

  /**
   * The number of concurrent translations to run.
   * @default 5
   */
  concurrency: z.number().positive().default(5).optional(),

  /**
   * The file extensions to process.
   * @default [".md", ".mdx"]
   */
  extensions: z.array(z.string()).default([".md", ".mdx"]).optional(),
});

export type TranslatorOptions = z.infer<typeof TranslatorOptionsSchema>;

export interface TranslationStateEntry {
  sourceHash: string;
  relativePath: string;
  completedLangs: string[];
}

export type TranslationState = Record<string, TranslationStateEntry>;

// Map<Segment, Map<Lang, TranslatedSegment>>
export type SegmentState = Record<string, Record<string, string>>;
