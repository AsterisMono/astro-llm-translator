import { z } from "zod";

export const TranslatorOptionsSchema = z.object({
  sourceLang: z.string().min(1),
  targetLangs: z.array(z.string().min(1)).min(1),
  contentDir: z.string().optional(),
  customInstructions: z.string().optional(),
  dictionary: z.record(z.string()).optional(),
  banner: z.record(z.object({ content: z.string() })).optional(),
  openai: z
    .object({
      baseURL: z.string().url().optional(),
      apiKey: z.string().optional(),
      model: z.string().optional(),
    })
    .optional(),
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
