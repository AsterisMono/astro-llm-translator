export interface TranslatorOptions {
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

export interface TranslationStateEntry {
  sourceHash: string;
  relativePath: string;
  completedLangs: string[];
}

export type TranslationState = Record<string, TranslationStateEntry>;

// Map<Segment, Map<Lang, TranslatedSegment>>
export type SegmentState = Record<string, Record<string, string>>;
