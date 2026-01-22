import matter from "gray-matter";
import OpenAI from "openai";
import { processMarkdownContent } from "./markdown-processor";
import type { TranslatorOptions } from "./types";

export class Translator {
  private openai: OpenAI;
  private model: string;
  private customInstructions?: string;
  private dictionary?: Record<string, string>;
  private banner?: Record<string, { content: string }>;

  constructor(options: TranslatorOptions) {
    const apiKey =
      options.openai?.apiKey ||
      process.env.OPENAI_API_KEY ||
      process.env.OPENROUTER_API_KEY;

    if (!apiKey) {
      throw new Error("No OpenAI API Key found.");
    }

    const baseURL =
      options.openai?.baseURL ||
      process.env.OPENAI_BASE_URL ||
      process.env.OPENROUTER_BASE_URL;

    this.model =
      options.openai?.model || process.env.OPENAI_MODEL || "gpt-4o-mini";

    this.openai = new OpenAI({ apiKey, baseURL });
    this.customInstructions = options.customInstructions;
    this.dictionary = options.dictionary;
    this.banner = options.banner;
  }

  async translateSegment(segment: string, targetLang: string): Promise<string> {
    const prompt = `
Translate the following directory name/category label into ${targetLang}.
Return ONLY the translated string. Keep it short and title-cased if appropriate for a menu label.
Preserve any emojis or special symbols from the original text.
Do not include quotes or extra text.

Original: "${segment}"
    `;

    try {
      const completion = await this.openai.chat.completions.create({
        messages: [{ role: "user", content: prompt }],
        model: this.model,
      });
      return completion.choices[0].message.content?.trim() || segment;
    } catch (e) {
      return segment;
    }
  }

  async translateContent(
    content: string,
    sourceLang: string,
    targetLang: string,
    sourceFilePath: string,
    targetFilePath: string,
    logger?: any,
  ): Promise<string> {
    // 1. Parse source content
    let parsed: matter.GrayMatterFile<string>;
    try {
      parsed = matter(content);
    } catch (e) {
      const msg = `Failed to parse source content: ${e}`;
      logger ? logger.error(msg) : console.error(msg);
      return content;
    }

    const { data, content: body } = parsed;

    // 2. Prepare payload
    const payload: Record<string, string> = { body };
    if (data.title) payload.title = data.title;
    if (data.description) payload.description = data.description;
    if (data.summary) payload.summary = data.summary;

    // 3. Build Prompt
    const sourceLangName =
      sourceLang === "root" ? "the original language" : sourceLang;

    let dictionaryPrompt = "";
    if (this.dictionary && Object.keys(this.dictionary).length > 0) {
      dictionaryPrompt = `
USE THE FOLLOWING DICTIONARY FOR SPECIFIC TERMS:
${Object.entries(this.dictionary)
  .map(([key, value]) => `- "${key}": "${value}"`)
  .join("\n")}
`;
    }

    const prompt = `
You are a professional translator. Translate the content in the following JSON object from ${sourceLangName} to ${targetLang}.

${this.customInstructions || ""}
${dictionaryPrompt}

INSTRUCTIONS:
1. Return ONLY a valid JSON object. Do not include markdown code blocks.
2. The JSON keys must match the input exactly ("title", "description", "body", etc.).
3. Translate the VALUES associated with the keys.
4. For the "body" key, preserve all Markdown formatting (headers, lists, links) exactly.
5. Do NOT translate technical terms if inappropriate.

Input JSON:
${JSON.stringify(payload, null, 2)}
    `;

    // 4. Call API
    let translatedPayload: Record<string, string> = { ...payload };
    try {
      const completion = await this.openai.chat.completions.create({
        messages: [{ role: "user", content: prompt }],
        model: this.model,
        response_format: { type: "json_object" },
      });

      const responseContent = completion.choices[0].message.content || "{}";
      translatedPayload = JSON.parse(responseContent);
    } catch (e) {
      const msg = `LLM Translation failed for ${targetLang}: ${e}`;
      logger ? logger.error(msg) : console.error(msg);
    }

    // 5. Reconstruct Data
    const translatedData = { ...data };
    if (translatedPayload.title) translatedData.title = translatedPayload.title;
    if (translatedPayload.description)
      translatedData.description = translatedPayload.description;
    if (translatedPayload.summary)
      translatedData.summary = translatedPayload.summary;

    // Update Slug
    if (translatedData.slug) {
      const cleanSlug = translatedData.slug.replace(/^\/+/, "");
      translatedData.slug = `${targetLang}/${cleanSlug}`;
    }

    // Inject Banner
    if (this.banner && this.banner[targetLang]) {
      translatedData.banner = this.banner[targetLang];
    }

    // 6. Post-process (Adjust paths)
    const finalBody = processMarkdownContent(
      translatedPayload.body || body,
      sourceFilePath,
      targetFilePath,
    );

    return matter.stringify(finalBody, translatedData);
  }
}
