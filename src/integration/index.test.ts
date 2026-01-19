import { describe, it, expect, vi, beforeEach } from "vitest";
import llmTranslator from "./index";
import fs from "node:fs/promises";
import { glob } from "glob";
import { createHash } from "node:crypto";

// Mock dependencies
vi.mock("node:fs/promises");
vi.mock("glob");
// ... rest of file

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
      choices: [{ message: { content: "Mocked translation" } }],
    });
  });

  it("should skip non-build/dev commands", async () => {
    const integration = llmTranslator({
      sourceLang: "en",
      targetLangs: ["es"],
    });
    const setupHook = integration.hooks["astro:config:setup"];

    // @ts-ignore - calling hook manually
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

    // Mock FS
    // 1. .translator.json exists with a file that no longer exists
    const mockState = {
      "deleted-slug": {
        sourceHash: "old-hash",
        relativePath: "deleted-file.md",
        completedLangs: ["es"],
      },
    };

    // readFile called for state only (glob returns empty)
    (fs.readFile as any).mockResolvedValue(JSON.stringify(mockState));

    // 2. glob returns EMPTY list (source file deleted)
    (glob as any).mockResolvedValue([]);

    // 3. Setup mocks for file operations
    (fs.unlink as any).mockResolvedValue(undefined);
    (fs.writeFile as any).mockResolvedValue(undefined);

    // Run hook
    // @ts-ignore
    await setupHook({ command: "build", logger: mockLogger });

    // Expectations
    expect(mockLogger.info).toHaveBeenCalledWith(
      expect.stringContaining('Source file for key "deleted-slug" deleted'),
    );
    expect(fs.unlink).toHaveBeenCalledWith(
      expect.stringContaining("es/deleted-file.md"),
    );
    expect(fs.writeFile).toHaveBeenCalledWith(
      expect.stringContaining(".translator.json"),
      expect.stringContaining("{}"), // State should be empty after deletion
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

    // Mock FS
    // 1. State read (empty)
    // 2. Source file read
    (fs.readFile as any)
      .mockResolvedValueOnce("{}") // State
      .mockResolvedValueOnce("content"); // Source content

    // Mock glob
    (glob as any).mockResolvedValue(["root-file.md"]);

    // Mock FS mkdir/writeFile
    (fs.mkdir as any).mockResolvedValue(undefined);
    (fs.writeFile as any).mockResolvedValue(undefined);

    // Run hook
    // @ts-ignore
    await setupHook({ command: "build", logger: mockLogger });

    // Assert glob was called with correct ignore patterns and cwd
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

    // Mock FS
    // 1. State read
    // 2. Source read
    (fs.readFile as any)
      .mockResolvedValueOnce("{}")
      .mockResolvedValueOnce('---\ntitle: "Original"\n---\n# Body');

    (glob as any).mockResolvedValue(["special.md"]);
    (fs.mkdir as any).mockResolvedValue(undefined);
    (fs.writeFile as any).mockResolvedValue(undefined);

    // Customize Mock OpenAI response for this test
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
    // @ts-ignore
    await setupHook({ command: "build", logger: mockLogger });

    // Assert fs.writeFile called with properly quoted title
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

    // Mock FS
    (fs.readFile as any)
      .mockResolvedValueOnce("{}")
      .mockResolvedValueOnce(
        '---\ntitle: "Slug Test"\nslug: example-slug\n---\n# Body',
      );

    (glob as any).mockResolvedValue(["slug-test.md"]);
    (fs.mkdir as any).mockResolvedValue(undefined);
    (fs.writeFile as any).mockResolvedValue(undefined);

    // Customize Mock OpenAI response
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
    // @ts-ignore
    await setupHook({ command: "build", logger: mockLogger });

    // Assert fs.writeFile called with prefixed slug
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

    // Mock FS
    // 1. State with matching hash
    const mockState = {
      "unchanged.md": {
        sourceHash: hash,
        relativePath: "unchanged.md",
        completedLangs: ["es"],
      },
    };

    (fs.readFile as any)
      .mockResolvedValueOnce(JSON.stringify(mockState))
      .mockResolvedValueOnce(content);

    (glob as any).mockResolvedValue(["unchanged.md"]);
    (fs.mkdir as any).mockResolvedValue(undefined);
    (fs.writeFile as any).mockResolvedValue(undefined);

    // Run hook
    // @ts-ignore
    await setupHook({ command: "build", logger: mockLogger });

    // Assert OpenAI NOT called
    expect(mockCreate).not.toHaveBeenCalled();
    // Assert log "Skipping"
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

    // Mock FS
    // 1. State with OLD hash
    const mockState = {
      "changed.md": {
        sourceHash: "old-hash-value",
        relativePath: "changed.md",
        completedLangs: ["es"],
      },
    };

    (fs.readFile as any)
      .mockResolvedValueOnce(JSON.stringify(mockState))
      .mockResolvedValueOnce(content);

    (glob as any).mockResolvedValue(["changed.md"]);
    (fs.mkdir as any).mockResolvedValue(undefined);
    (fs.writeFile as any).mockResolvedValue(undefined);

    // Customize Mock OpenAI response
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
    // @ts-ignore
    await setupHook({ command: "build", logger: mockLogger });

    // Assert OpenAI WAS called
    expect(mockCreate).toHaveBeenCalled();
    // Assert file written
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

    // Mock FS
    (fs.readFile as any)
      .mockResolvedValueOnce("{}")
      .mockResolvedValueOnce("Some content");

    (glob as any).mockResolvedValue(["pirate.md"]);
    (fs.mkdir as any).mockResolvedValue(undefined);
    (fs.writeFile as any).mockResolvedValue(undefined);

    // Customize Mock OpenAI response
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
    // @ts-ignore
    await setupHook({ command: "build", logger: mockLogger });

    // Assert OpenAI was called with custom instructions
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

    // Mock FS
    (fs.readFile as any)
      .mockResolvedValueOnce("{}")
      .mockResolvedValueOnce(
        '---\ntitle: "Img"\n---\n![Alt](./assets/image.png)',
      );

    (glob as any).mockResolvedValue(["index.md"]);
    (fs.mkdir as any).mockResolvedValue(undefined);
    (fs.writeFile as any).mockResolvedValue(undefined);

    // Customize Mock OpenAI response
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
    // @ts-ignore
    await setupHook({ command: "build", logger: mockLogger });

    // Assert fs.writeFile called with Adjusted Path
    // Source: src/content/docs/index.md
    // Target: src/content/docs/es/index.md
    // ./assets/image.png -> ../assets/image.png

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

    // Mock FS
    (fs.readFile as any)
      .mockResolvedValueOnce("{}")
      .mockResolvedValueOnce(content);

    (glob as any).mockResolvedValue(["index.md"]);
    (fs.mkdir as any).mockResolvedValue(undefined);
    (fs.writeFile as any).mockResolvedValue(undefined);

    // Mock OpenAI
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
    // @ts-ignore
    await setupHook({ command: "build", logger: mockLogger });

    // Assert paths are unchanged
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

    // Source: src/content/docs/en/nested/page.md
    // Target: src/content/docs/es/nested/page.md
    // Image: ../../assets/img.png (relative to page.md)

    const content = "![Rel](../../assets/img.png)";

    // Mock FS
    (fs.readFile as any)
      .mockResolvedValueOnce("{}")
      .mockResolvedValueOnce(content);

    (glob as any).mockResolvedValue(["nested/page.md"]);
    (fs.mkdir as any).mockResolvedValue(undefined);
    (fs.writeFile as any).mockResolvedValue(undefined);

    // Mock OpenAI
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
    // @ts-ignore
    await setupHook({ command: "build", logger: mockLogger });

    // Assert path remains ../../assets/img.png
    // Logic:
    // Source Dir: .../en/nested
    // Abs Img: .../en/assets/img.png (WAIT! ../../ from en/nested goes to en/ then src/content/docs. So assets is in src/content/docs/assets)
    // Target Dir: .../es/nested
    // Relative from Target to Abs Img: ../../assets/img.png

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

    // State tracks "old.md"
    const mockState = {
      "moved-slug": {
        sourceHash: hash,
        relativePath: "old.md",
        completedLangs: ["es"],
      },
    };

    // FS: old.md gone, new.md exists
    (fs.readFile as any)
      .mockResolvedValueOnce(JSON.stringify(mockState)) // State read
      .mockResolvedValueOnce(content); // Source file read

    (glob as any).mockResolvedValue(["folder/new.md"]);

    (fs.mkdir as any).mockResolvedValue(undefined);
    (fs.writeFile as any).mockResolvedValue(undefined);
    (fs.rename as any).mockResolvedValue(undefined); // Mock rename

    // Run hook
    // @ts-ignore
    await setupHook({ command: "build", logger: mockLogger });

    // Assert:
    // 1. OpenAI NOT called (hash match)
    expect(mockCreate).not.toHaveBeenCalled();

    // 2. fs.rename CALLED (es/old.md -> es/folder/new.md)
    expect(fs.rename).toHaveBeenCalledWith(
      expect.stringContaining("es/old.md"),
      expect.stringContaining("es/folder/new.md"),
    );

    // 3. State updated (check logs)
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

    // Mock FS
    (fs.readFile as any)
      .mockResolvedValueOnce("{}")
      .mockResolvedValueOnce(content);

    (glob as any).mockResolvedValue(["page.mdx"]);
    (fs.mkdir as any).mockResolvedValue(undefined);
    (fs.writeFile as any).mockResolvedValue(undefined);

    // Mock OpenAI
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
    // @ts-ignore
    await setupHook({ command: "build", logger: mockLogger });

    // Assert paths adjusted
    // ../data.json -> ../../data.json
    // ./components/Comp.astro -> ../components/Comp.astro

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
});
