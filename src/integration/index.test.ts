import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import { glob } from "glob";
import { beforeEach, describe, expect, it, vi } from "vitest";
import llmTranslator from "./index";

// Mock dependencies
vi.mock("node:fs/promises");
vi.mock("glob");

// Mock OpenAI locally to control it
const mockCreate = vi.fn();
vi.mock("openai", () => {
  return {
    default: class OpenAI {
      chat = {
        completions: {
          create: mockCreate,
        },
      };
    },
  };
});

describe("astro-llm-translator integration", () => {
  let mockLogger: any;

  beforeEach(() => {
    mockLogger = {
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
    };
    vi.resetAllMocks();
    // Default mock implementation
    mockCreate.mockResolvedValue({
      choices: [
        {
          message: { content: JSON.stringify({ body: "Mocked translation" }) },
        },
      ],
    });
  });

  it("should skip non-build/dev commands", async () => {
    const integration = llmTranslator({
      sourceLang: "en",
      targetLangs: ["es"],
    });
    const setupHook = integration.hooks["astro:config:setup"];

    // @ts-expect-error - calling hook manually
    await setupHook({ command: "preview", logger: mockLogger });

    expect(mockLogger.info).not.toHaveBeenCalled();
  });

  it("should identify deleted files and cleanup", async () => {
    const integration = llmTranslator({
      sourceLang: "en",
      targetLangs: ["es"],
      contentDir: "src/content/docs",
      openai: { apiKey: "test" },
    });
    const setupHook = integration.hooks["astro:config:setup"];

    const mockState = {
      "deleted-slug": {
        sourceHash: "old-hash",
        relativePath: "deleted-file.md",
        completedLangs: ["es"],
      },
    };

    (fs.readFile as any).mockImplementation((path: string) => {
      if (path.endsWith(".translator.json"))
        return Promise.resolve(JSON.stringify(mockState));
      if (path.endsWith(".translator-segments.json"))
        return Promise.resolve("{}");
      return Promise.resolve("");
    });

    (fs.stat as any).mockResolvedValue({ mtimeMs: 2000 });
    (glob as any).mockResolvedValue([]);
    (fs.unlink as any).mockResolvedValue(undefined);
    (fs.writeFile as any).mockResolvedValue(undefined);

    // Run hook
    // @ts-expect-error
    await setupHook({ command: "build", logger: mockLogger });

    expect(mockLogger.info).toHaveBeenCalledWith(
      expect.stringContaining('Source file for key "deleted-slug" deleted'),
    );
    expect(fs.unlink).toHaveBeenCalledWith(
      expect.stringContaining("es/deleted-file.md"),
    );
  });

  it('should handle sourceLang: "root" correctly', async () => {
    const integration = llmTranslator({
      sourceLang: "root",
      targetLangs: ["es", "fr"],
      contentDir: "src/content/docs",
      openai: { apiKey: "test" },
    });
    const setupHook = integration.hooks["astro:config:setup"];

    (fs.readFile as any).mockImplementation((path: string) => {
      if (path.endsWith(".json")) return Promise.resolve("{}");
      return Promise.resolve("content");
    });

    (fs.stat as any).mockResolvedValue({ mtimeMs: 2000 });
    (glob as any).mockResolvedValue(["root-file.md"]);
    (fs.mkdir as any).mockResolvedValue(undefined);
    (fs.writeFile as any).mockResolvedValue(undefined);

    // Run hook
    // @ts-expect-error
    await setupHook({ command: "build", logger: mockLogger });

    expect(glob).toHaveBeenCalledWith(
      "**/*.{md,mdx}",
      expect.objectContaining({
        cwd: expect.stringMatching(/src\/content\/docs$/),
        ignore: expect.arrayContaining(["es/**", "fr/**"]),
      }),
    );
  });

  it("should handle special characters (like colons) in frontmatter safe for YAML", async () => {
    const integration = llmTranslator({
      sourceLang: "en",
      targetLangs: ["es"],
      openai: { apiKey: "test-key" },
    });
    const setupHook = integration.hooks["astro:config:setup"];

    (fs.readFile as any).mockImplementation((path: string) => {
      if (path.endsWith(".json")) return Promise.resolve("{}");
      return Promise.resolve(`---
title: "Original"
---
# Body`);
    });

    (fs.stat as any).mockResolvedValue({ mtimeMs: 2000 });
    (glob as any).mockResolvedValue(["special.md"]);
    (fs.mkdir as any).mockResolvedValue(undefined);
    (fs.writeFile as any).mockResolvedValue(undefined);

    mockCreate.mockResolvedValue({
      choices: [
        {
          message: {
            content: JSON.stringify({
              title: "Spanish: Title with colon",
              body: "# Translated Body",
            }),
          },
        },
      ],
    });

    // Run hook
    // @ts-expect-error
    await setupHook({ command: "build", logger: mockLogger });

    const expectedContentMatcher = expect.stringMatching(
      /title: ['"]Spanish: Title with colon['"]/,
    );
    expect(fs.writeFile).toHaveBeenCalledWith(
      expect.stringContaining("es/special.md"),
      expectedContentMatcher,
    );
  });

  it("should prefix slug with target language", async () => {
    const integration = llmTranslator({
      sourceLang: "en",
      targetLangs: ["fr"],
      openai: { apiKey: "test" },
    });
    const setupHook = integration.hooks["astro:config:setup"];

    (fs.readFile as any).mockImplementation((path: string) => {
      if (path.endsWith(".json")) return Promise.resolve("{}");
      return Promise.resolve(`---
title: "Slug Test"
slug: example-slug
---
# Body`);
    });

    (glob as any).mockResolvedValue(["slug-test.md"]);
    (fs.mkdir as any).mockResolvedValue(undefined);
    (fs.writeFile as any).mockResolvedValue(undefined);

    mockCreate.mockResolvedValue({
      choices: [
        {
          message: {
            content: JSON.stringify({
              title: "French Title",
              body: "# French Body",
            }),
          },
        },
      ],
    });

    // Run hook
    // @ts-expect-error
    await setupHook({ command: "build", logger: mockLogger });

    const expectedContentMatcher = expect.stringMatching(
      /slug: fr\/example-slug/,
    );
    expect(fs.writeFile).toHaveBeenCalledWith(
      expect.stringContaining("fr/slug-test.md"),
      expectedContentMatcher,
    );
  });

  it("should skip translation when hash matches (content unchanged)", async () => {
    const integration = llmTranslator({
      sourceLang: "en",
      targetLangs: ["es"],
      openai: { apiKey: "test" },
    });
    const setupHook = integration.hooks["astro:config:setup"];

    const content = "Unchanged Content";
    const hash = createHash("sha256").update(content).digest("hex");

    const mockState = {
      "unchanged.md": {
        sourceHash: hash,
        relativePath: "unchanged.md",
        completedLangs: ["es"],
      },
    };

    (fs.readFile as any).mockImplementation((path: string) => {
      if (path.endsWith(".translator.json"))
        return Promise.resolve(JSON.stringify(mockState));
      if (path.endsWith(".translator-segments.json"))
        return Promise.resolve("{}");
      return Promise.resolve(content);
    });

    (glob as any).mockResolvedValue(["unchanged.md"]);
    (fs.mkdir as any).mockResolvedValue(undefined);
    (fs.writeFile as any).mockResolvedValue(undefined);

    // Run hook
    // @ts-expect-error
    await setupHook({ command: "build", logger: mockLogger });

    expect(mockCreate).not.toHaveBeenCalled();
    expect(mockLogger.info).toHaveBeenCalledWith(
      expect.stringContaining("Skipping unchanged.md (es) - up to date"),
    );
  });

  it("should translate when hash mismatch (content changed)", async () => {
    const integration = llmTranslator({
      sourceLang: "en",
      targetLangs: ["es"],
      openai: { apiKey: "test" },
    });
    const setupHook = integration.hooks["astro:config:setup"];

    const content = "New Content";
    const mockState = {
      "changed.md": {
        sourceHash: "old-hash-value",
        relativePath: "changed.md",
        completedLangs: ["es"],
      },
    };

    (fs.readFile as any).mockImplementation((path: string) => {
      if (path.endsWith(".translator.json"))
        return Promise.resolve(JSON.stringify(mockState));
      if (path.endsWith(".translator-segments.json"))
        return Promise.resolve("{}");
      return Promise.resolve(content);
    });

    (glob as any).mockResolvedValue(["changed.md"]);
    (fs.mkdir as any).mockResolvedValue(undefined);
    (fs.writeFile as any).mockResolvedValue(undefined);

    mockCreate.mockResolvedValue({
      choices: [
        {
          message: {
            content: JSON.stringify({
              body: "Translated New Content",
            }),
          },
        },
      ],
    });

    // Run hook
    // @ts-expect-error
    await setupHook({ command: "build", logger: mockLogger });

    expect(mockCreate).toHaveBeenCalled();
    expect(fs.writeFile).toHaveBeenCalledWith(
      expect.stringContaining("es/changed.md"),
      expect.stringContaining("Translated New Content"),
    );
  });

  it("should include custom instructions in prompt", async () => {
    const integration = llmTranslator({
      sourceLang: "en",
      targetLangs: ["es"],
      customInstructions: "Translate in a pirate style.",
      openai: { apiKey: "test" },
    });
    const setupHook = integration.hooks["astro:config:setup"];

    (fs.readFile as any).mockImplementation((path: string) => {
      if (path.endsWith(".json")) return Promise.resolve("{}");
      return Promise.resolve("Some content");
    });

    (glob as any).mockResolvedValue(["pirate.md"]);
    (fs.mkdir as any).mockResolvedValue(undefined);
    (fs.writeFile as any).mockResolvedValue(undefined);

    mockCreate.mockResolvedValue({
      choices: [
        {
          message: {
            content: JSON.stringify({ body: "Pirate Content" }),
          },
        },
      ],
    });

    // Run hook
    // @ts-expect-error
    await setupHook({ command: "build", logger: mockLogger });

    expect(mockCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        messages: expect.arrayContaining([
          expect.objectContaining({
            role: "user",
            content: expect.stringContaining("Translate in a pirate style."),
          }),
        ]),
      }),
    );
  });

  it("should adjust relative image paths correctly when nesting changes", async () => {
    const integration = llmTranslator({
      sourceLang: "root",
      targetLangs: ["es"],
      openai: { apiKey: "test" },
    });
    const setupHook = integration.hooks["astro:config:setup"];

    (fs.readFile as any).mockImplementation((path: string) => {
      if (path.endsWith(".json")) return Promise.resolve("{}");
      return Promise.resolve(`---
title: "Img"
---
![Alt](./assets/image.png)`);
    });

    (glob as any).mockResolvedValue(["index.md"]);
    (fs.mkdir as any).mockResolvedValue(undefined);
    (fs.writeFile as any).mockResolvedValue(undefined);

    mockCreate.mockResolvedValue({
      choices: [
        {
          message: {
            content: JSON.stringify({
              body: "![Alt](./assets/image.png)",
            }),
          },
        },
      ],
    });

    // Run hook
    // @ts-expect-error
    await setupHook({ command: "build", logger: mockLogger });

    expect(fs.writeFile).toHaveBeenCalledWith(
      expect.stringContaining("es/index.md"),
      expect.stringContaining("![Alt](../assets/image.png)"),
    );
  });

  it("should NOT adjust absolute paths or URLs", async () => {
    const integration = llmTranslator({
      sourceLang: "en",
      targetLangs: ["es"],
      openai: { apiKey: "test" },
    });
    const setupHook = integration.hooks["astro:config:setup"];

    const content = "![Abs](/abs.png) and ![Url](https://example.com/img.png)";

    (fs.readFile as any).mockImplementation((path: string) => {
      if (path.endsWith(".json")) return Promise.resolve("{}");
      return Promise.resolve(content);
    });

    (glob as any).mockResolvedValue(["index.md"]);
    (fs.mkdir as any).mockResolvedValue(undefined);
    (fs.writeFile as any).mockResolvedValue(undefined);

    mockCreate.mockResolvedValue({
      choices: [
        {
          message: {
            content: JSON.stringify({ body: content }),
          },
        },
      ],
    });

    // Run hook
    // @ts-expect-error
    await setupHook({ command: "build", logger: mockLogger });

    expect(fs.writeFile).toHaveBeenCalledWith(
      expect.stringContaining("es/index.md"),
      expect.stringContaining("![Abs](/abs.png)"),
    );
    expect(fs.writeFile).toHaveBeenCalledWith(
      expect.stringContaining("es/index.md"),
      expect.stringContaining("![Url](https://example.com/img.png)"),
    );
  });

  it("should maintain correct relative paths when hierarchy depth is preserved", async () => {
    const integration = llmTranslator({
      sourceLang: "en",
      targetLangs: ["es"],
      contentDir: "src/content/docs",
      openai: { apiKey: "test" },
    });
    const setupHook = integration.hooks["astro:config:setup"];

    const content = "![Rel](../../assets/img.png)";

    (fs.readFile as any).mockImplementation((path: string) => {
      if (path.endsWith(".json")) return Promise.resolve("{}");
      return Promise.resolve(content);
    });

    (glob as any).mockResolvedValue(["nested/page.md"]);
    (fs.mkdir as any).mockResolvedValue(undefined);
    (fs.writeFile as any).mockResolvedValue(undefined);

    mockCreate.mockResolvedValue({
      choices: [
        {
          message: {
            content: JSON.stringify({ body: content }),
          },
        },
      ],
    });

    // Run hook
    // @ts-expect-error
    await setupHook({ command: "build", logger: mockLogger });

    expect(fs.writeFile).toHaveBeenCalledWith(
      expect.stringContaining("es/nested/page.md"),
      expect.stringContaining("![Rel](../../assets/img.png)"),
    );
  });

  it("should handle file moves (rename) correctly by moving translations when hash matches", async () => {
    const integration = llmTranslator({
      sourceLang: "en",
      targetLangs: ["es"],
      openai: { apiKey: "test" },
    });
    const setupHook = integration.hooks["astro:config:setup"];

    const content = "---\nslug: moved-slug\n---\nContent";
    const hash = createHash("sha256").update(content).digest("hex");

    const mockState = {
      "moved-slug": {
        sourceHash: hash,
        relativePath: "old.md",
        completedLangs: ["es"],
      },
    };

    (fs.readFile as any).mockImplementation((path: string) => {
      if (path.endsWith(".translator.json"))
        return Promise.resolve(JSON.stringify(mockState));
      if (path.endsWith(".translator-segments.json"))
        return Promise.resolve(JSON.stringify({ folder: { es: "Carpeta" } }));
      return Promise.resolve(content);
    });
    (glob as any).mockResolvedValue(["folder/new.md"]);
    (fs.mkdir as any).mockResolvedValue(undefined);
    (fs.writeFile as any).mockResolvedValue(undefined);
    (fs.rename as any).mockResolvedValue(undefined);

    // Run hook
    // @ts-expect-error
    await setupHook({ command: "build", logger: mockLogger });

    expect(mockCreate).not.toHaveBeenCalled();
    expect(fs.rename).toHaveBeenCalledWith(
      expect.stringContaining("es/old.md"),
      expect.stringContaining("es/folder/new.md"),
    );
    expect(mockLogger.info).toHaveBeenCalledWith(
      expect.stringContaining("Detected file move"),
    );
  });

  it("should adjust relative import paths in MDX", async () => {
    const integration = llmTranslator({
      sourceLang: "root",
      targetLangs: ["es"],
      openai: { apiKey: "test" },
    });
    const setupHook = integration.hooks["astro:config:setup"];

    const content = `---
title: MDX
---
import data from '../data.json';
import { comp } from './components/Comp.astro';

# Body`;

    (fs.readFile as any).mockImplementation((path: string) => {
      if (path.endsWith(".json")) return Promise.resolve("{}");
      return Promise.resolve(content);
    });

    (glob as any).mockResolvedValue(["page.mdx"]);
    (fs.mkdir as any).mockResolvedValue(undefined);
    (fs.writeFile as any).mockResolvedValue(undefined);

    mockCreate.mockResolvedValue({
      choices: [
        {
          message: {
            content: JSON.stringify({
              body: `import data from '../data.json';\nimport { comp } from './components/Comp.astro';\n\n# Body`,
            }),
          },
        },
      ],
    });

    // Run hook
    // @ts-expect-error
    await setupHook({ command: "build", logger: mockLogger });

    expect(fs.writeFile).toHaveBeenCalledWith(
      expect.stringContaining("es/page.mdx"),
      expect.stringContaining("import data from '../../data.json';"),
    );
    expect(fs.writeFile).toHaveBeenCalledWith(
      expect.stringContaining("es/page.mdx"),
      expect.stringContaining(
        "import { comp } from '../components/Comp.astro';",
      ),
    );
  });

  it("should re-translate when hash matches but target file is missing", async () => {
    const integration = llmTranslator({
      sourceLang: "en",
      targetLangs: ["es"],
      openai: { apiKey: "test" },
    });
    const setupHook = integration.hooks["astro:config:setup"];

    const content = "Content";
    const hash = createHash("sha256").update(content).digest("hex");

    // State says it's completed
    const mockState = {
      "file.md": {
        sourceHash: hash,
        relativePath: "file.md",
        completedLangs: ["es"],
      },
    };

    (fs.readFile as any).mockImplementation((path: string) => {
      if (path.endsWith(".translator.json"))
        return Promise.resolve(JSON.stringify(mockState));
      if (path.endsWith(".translator-segments.json"))
        return Promise.resolve("{}");
      return Promise.resolve(content);
    });

    (glob as any).mockResolvedValue(["file.md"]);
    (fs.mkdir as any).mockResolvedValue(undefined);
    (fs.writeFile as any).mockResolvedValue(undefined);

    // CRITICAL: Mock stat/access to throw ENOENT for the target file
    const fileMissingMock = (path: string) => {
      if (path.includes("es/file.md")) {
        return Promise.reject({ code: "ENOENT" });
      }
      return Promise.resolve();
    };
    (fs.stat as any).mockImplementation(fileMissingMock);
    (fs.access as any).mockImplementation(fileMissingMock);

    // Run hook
    // @ts-expect-error
    await setupHook({ command: "build", logger: mockLogger });

    // Expect translation to happen despite hash match
    expect(mockCreate).toHaveBeenCalled();
    expect(fs.writeFile).toHaveBeenCalledWith(
      expect.stringContaining("es/file.md"),
      expect.anything(),
    );
  });

  it("should include dictionary in prompt", async () => {
    const integration = llmTranslator({
      sourceLang: "en",
      targetLangs: ["es"],
      dictionary: {
        Astro: "AstroFramework",
        Component: "Componente",
      },
      openai: { apiKey: "test" },
    });
    const setupHook = integration.hooks["astro:config:setup"];

    (fs.readFile as any).mockImplementation((path: string) => {
      if (path.endsWith(".json")) return Promise.resolve("{}");
      return Promise.resolve("Content with Astro and Component");
    });

    (glob as any).mockResolvedValue(["dict.md"]);
    (fs.mkdir as any).mockResolvedValue(undefined);
    (fs.writeFile as any).mockResolvedValue(undefined);
    (fs.stat as any).mockResolvedValue({ mtimeMs: 2000 });

    mockCreate.mockResolvedValue({
      choices: [
        {
          message: {
            content: JSON.stringify({ body: "Translated content" }),
          },
        },
      ],
    });

    // Run hook
    // @ts-expect-error
    await setupHook({ command: "build", logger: mockLogger });

    expect(mockCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        messages: expect.arrayContaining([
          expect.objectContaining({
            role: "user",
            content: expect.stringContaining('- "Astro": "AstroFramework"'),
          }),
        ]),
      }),
    );
  });

  it("should inject banner into frontmatter", async () => {
    const integration = llmTranslator({
      sourceLang: "en",
      targetLangs: ["es"],
      banner: {
        es: "Welcome to the new version!",
      },
      openai: { apiKey: "test" },
    });
    const setupHook = integration.hooks["astro:config:setup"];

    (fs.readFile as any).mockImplementation((path: string) => {
      if (path.endsWith(".json")) return Promise.resolve("{}");
      return Promise.resolve("Content");
    });

    (glob as any).mockResolvedValue(["banner.md"]);
    (fs.mkdir as any).mockResolvedValue(undefined);
    (fs.writeFile as any).mockResolvedValue(undefined);

    mockCreate.mockResolvedValue({
      choices: [
        {
          message: {
            content: JSON.stringify({ body: "Translated content" }),
          },
        },
      ],
    });

    // Run hook
    // @ts-expect-error
    await setupHook({ command: "build", logger: mockLogger });

    expect(fs.writeFile).toHaveBeenCalledWith(
      expect.stringContaining("es/banner.md"),
      expect.stringContaining("banner:"),
    );
    expect(fs.writeFile).toHaveBeenCalledWith(
      expect.stringContaining("es/banner.md"),
      expect.stringContaining("content: Welcome to the new version!"),
    );
  });

  it("should update banner on skipped files when banner config changes", async () => {
    const integration = llmTranslator({
      sourceLang: "en",
      targetLangs: ["es"],
      banner: {
        es: "NEW BANNER",
      },
      openai: { apiKey: "test" },
    });
    const setupHook = integration.hooks["astro:config:setup"];

    const content = "Source Content";
    const hash = createHash("sha256").update(content).digest("hex");

    // State says completed
    const mockState = {
      "file.md": {
        sourceHash: hash,
        relativePath: "file.md",
        completedLangs: ["es"],
      },
    };

    (fs.readFile as any).mockImplementation((path: string) => {
      if (path.endsWith(".translator.json"))
        return Promise.resolve(JSON.stringify(mockState));
      if (path.endsWith(".translator-segments.json"))
        return Promise.resolve("{}");
      // Simulate existing translated file with OLD banner
      if (path.includes("es/file.md")) {
        return Promise.resolve(
          "---\ntitle: Old\nbanner:\n  content: OLD BANNER\n---\nBody",
        );
      }
      return Promise.resolve(content);
    });

    (glob as any).mockResolvedValue(["file.md"]);
    (fs.mkdir as any).mockResolvedValue(undefined);
    (fs.writeFile as any).mockResolvedValue(undefined);
    (fs.access as any).mockResolvedValue(undefined);

    // Run hook
    // @ts-expect-error
    await setupHook({ command: "build", logger: mockLogger });

    // Should NOT call OpenAI
    expect(mockCreate).not.toHaveBeenCalled();

    // Should write file with NEW banner
    expect(fs.writeFile).toHaveBeenCalledWith(
      expect.stringContaining("es/file.md"),
      expect.stringContaining("content: NEW BANNER"),
    );
    expect(mockLogger.info).toHaveBeenCalledWith(
      expect.stringContaining("Updated banner for file.md (es)"),
    );
  });

  it("should skip translation when ASTRO_LLM_SKIP_TRANSLATE is set", async () => {
    process.env.ASTRO_LLM_SKIP_TRANSLATE = "true";
    const integration = llmTranslator({
      sourceLang: "en",
      targetLangs: ["es"],
      openai: { apiKey: "test" },
    });
    const setupHook = integration.hooks["astro:config:setup"];

    // @ts-expect-error
    await setupHook({ command: "build", logger: mockLogger });

    expect(mockLogger.info).toHaveBeenCalledWith(
      expect.stringContaining(
        "ASTRO_LLM_SKIP_TRANSLATE is set, skipping translation.",
      ),
    );
    expect(glob).not.toHaveBeenCalled();

    // Cleanup
    delete process.env.ASTRO_LLM_SKIP_TRANSLATE;
  });

  it("should NOT write file or update state when LLM API fails", async () => {
    const integration = llmTranslator({
      sourceLang: "en",
      targetLangs: ["es"],
      openai: { apiKey: "test" },
    });
    const setupHook = integration.hooks["astro:config:setup"];

    (fs.readFile as any).mockImplementation((path: string) => {
      if (path.endsWith(".json")) return Promise.resolve("{}");
      return Promise.resolve("Some content");
    });

    (glob as any).mockResolvedValue(["fail.md"]);
    (fs.mkdir as any).mockResolvedValue(undefined);
    (fs.writeFile as any).mockResolvedValue(undefined);

    mockCreate.mockRejectedValueOnce(new Error("API Error"));

    // Run hook
    // @ts-expect-error
    await setupHook({ command: "build", logger: mockLogger });

    expect(fs.writeFile).not.toHaveBeenCalledWith(
      expect.stringContaining("es/fail.md"),
      expect.anything(),
    );
    expect(mockLogger.error).toHaveBeenCalledWith(
      expect.stringContaining("Failed to translate fail.md to es"),
      expect.any(Error),
    );
  });
});
