import { describe, it, expect, vi, beforeEach } from "vitest";
import llmTranslator from "./index";
import fs from "node:fs/promises";
import { glob } from "glob";

// Mock dependencies
vi.mock("node:fs/promises");
vi.mock("glob");

// Mock OpenAI locally to control it
const mockCreate = vi.fn();
vi.mock('openai', () => {
  return {
    default: class OpenAI {
      chat = {
        completions: {
          create: mockCreate
        }
      }
    }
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
      choices: [{ message: { content: 'Mocked translation' } }]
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
        sourceMtime: 1000,
        relativePath: "deleted-file.md",
        completedLangs: ["es"],
      },
    };

    (fs.readFile as any).mockResolvedValue(JSON.stringify(mockState));
    (fs.stat as any).mockResolvedValue({ mtimeMs: 2000 });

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
    (fs.readFile as any).mockResolvedValue("{}"); // Empty state
    (fs.stat as any).mockResolvedValue({ mtimeMs: 2000 });

    // Mock glob
    (glob as any).mockResolvedValue(["root-file.md"]);

    // Mock FS mkdir/writeFile
    (fs.mkdir as any).mockResolvedValue(undefined);
    (fs.writeFile as any).mockResolvedValue(undefined);

    // Run hook
    // @ts-ignore
    await setupHook({ command: "build", logger: mockLogger });

    // Assert glob was called with correct ignore patterns and cwd
    // cwd should end with src/content/docs (not src/content/docs/root)
    // ignore should contain target langs
    expect(glob).toHaveBeenCalledWith(
      "**/*.{md,mdx}",
      expect.objectContaining({
        cwd: expect.stringMatching(/src\/content\/docs$/),
        ignore: expect.arrayContaining(["es/**", "fr/**"]),
      }),
    );
  });

  it('should handle special characters (like colons) in frontmatter safe for YAML', async () => {
    const integration = llmTranslator({
      sourceLang: 'en',
      targetLangs: ['es'],
      openai: { apiKey: 'test-key' }
    });
    const setupHook = integration.hooks['astro:config:setup'];

    // Mock FS
    (fs.readFile as any).mockResolvedValue('---\ntitle: "Original"\n---\n# Body');
    (fs.stat as any).mockResolvedValue({ mtimeMs: 2000 });
    (glob as any).mockResolvedValue(['special.md']);
    (fs.mkdir as any).mockResolvedValue(undefined);
    (fs.writeFile as any).mockResolvedValue(undefined);

    // Customize Mock OpenAI response for this test
    mockCreate.mockResolvedValue({
      choices: [{
        message: {
          content: JSON.stringify({
            title: "Spanish: Title with colon",
            body: "# Translated Body"
          })
        }
      }]
    });

    // Run hook
    // @ts-ignore
    await setupHook({ command: 'build', logger: mockLogger });

    // Assert fs.writeFile called with properly quoted title
    const expectedContentMatcher = expect.stringMatching(/title: ['"]Spanish: Title with colon['"]/);

    expect(fs.writeFile).toHaveBeenCalledWith(
      expect.stringContaining('es/special.md'),
      expectedContentMatcher
    );
  });

  it('should prefix slug with target language', async () => {
    const integration = llmTranslator({
      sourceLang: 'en',
      targetLangs: ['fr'],
      openai: { apiKey: 'test' }
    });
    const setupHook = integration.hooks['astro:config:setup'];

    // Mock FS
    (fs.readFile as any).mockResolvedValue('---\ntitle: "Slug Test"\nslug: example-slug\n---\n# Body');
    (fs.stat as any).mockResolvedValue({ mtimeMs: 2000 });
    (glob as any).mockResolvedValue(['slug-test.md']);
    (fs.mkdir as any).mockResolvedValue(undefined);
    (fs.writeFile as any).mockResolvedValue(undefined);

    // Customize Mock OpenAI response
    mockCreate.mockResolvedValue({
      choices: [{
        message: {
          content: JSON.stringify({
            title: "French Title",
            body: "# French Body"
          })
        }
      }]
    });

    // Run hook
    // @ts-ignore
    await setupHook({ command: 'build', logger: mockLogger });

    // Assert fs.writeFile called with prefixed slug
    // Expected: slug: fr/example-slug
    const expectedContentMatcher = expect.stringMatching(/slug: fr\/example-slug/);

    expect(fs.writeFile).toHaveBeenCalledWith(
      expect.stringContaining('fr/slug-test.md'),
      expectedContentMatcher
    );
  });
});
