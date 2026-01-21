import fs from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { generateMultilingualSidebar } from "./sidebar-utils";

vi.mock("node:fs");

describe("generateMultilingualSidebar", () => {
  const mockSegmentState = {
    guides: { es: "Guías" },
    api: { es: "API (es)" },
  };

  beforeEach(() => {
    vi.resetAllMocks();
    (fs.existsSync as any).mockReturnValue(true);
  });

  it("should generate groups with translations", () => {
    // Setup FS structure:
    // src/content/docs/guides/intro.md

    (fs.readdirSync as any).mockReturnValue(["guides"]);
    (fs.statSync as any).mockImplementation((p: string) => ({
      isDirectory: () => !p.endsWith(".md"),
    }));

    // Mock readdir for submenu
    (fs.readdirSync as any).mockImplementation((p: string) => {
      if (p.endsWith("guides")) return ["intro.md"];
      return ["guides"];
    });

    const sidebar = generateMultilingualSidebar(
      "src/content/docs",
      "",
      "root", // Source is root
      ["es"],
      mockSegmentState,
    );

    // Expect Top Level Group 'Guides' with translation 'Guías'
    expect(sidebar).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          label: "Guides",
          translations: { es: "Guías" },
          items: expect.any(Array),
        }),
      ]),
    );
  });

  it("should use frontmatter slug for links", () => {
    // Setup: src/content/docs/page.md with slug: custom-slug
    (fs.readdirSync as any).mockReturnValue(["page.md"]);
    (fs.statSync as any).mockReturnValue({ isDirectory: () => false });
    (fs.existsSync as any).mockReturnValue(true);
    (fs.readFileSync as any).mockReturnValue(
      "---\ntitle: Page\nslug: custom-slug\n---",
    );

    const sidebar = generateMultilingualSidebar(
      "src/content/docs",
      "",
      "root",
      ["es"],
      {},
    );

    expect(sidebar[0]).toEqual(
      expect.objectContaining({
        label: "Page",
        link: "custom-slug",
      }),
    );
  });

  it("should respect sidebar.hidden: true", () => {
    // Setup: hidden.md
    (fs.readdirSync as any).mockReturnValue(["hidden.md", "visible.md"]);
    (fs.statSync as any).mockReturnValue({ isDirectory: () => false });
    (fs.existsSync as any).mockReturnValue(true);

    (fs.readFileSync as any).mockImplementation((p: string) => {
      if (p.includes("hidden.md"))
        return "---\ntitle: Hidden\nsidebar:\n  hidden: true\n---";
      return "---\ntitle: Visible\n---";
    });

    const sidebar = generateMultilingualSidebar(
      "src/content/docs",
      "",
      "root",
      ["es"],
      {},
    );

    expect(sidebar).toHaveLength(1);
    expect(sidebar[0].label).toBe("Visible");
  });

  it("should merge extra sidebar properties like badge", () => {
    // Setup: badge.md
    (fs.readdirSync as any).mockReturnValue(["badge.md"]);
    (fs.statSync as any).mockReturnValue({ isDirectory: () => false });
    (fs.existsSync as any).mockReturnValue(true);
    (fs.readFileSync as any).mockReturnValue(
      "---\ntitle: Badge\nsidebar:\n  badge: New\n---",
    );

    const sidebar = generateMultilingualSidebar(
      "src/content/docs",
      "",
      "root",
      ["es"],
      {},
    );

    expect(sidebar[0]).toEqual(
      expect.objectContaining({
        label: "Badge",
        badge: "New",
      }),
    );
  });

  it("should slugify paths without explicit slug using github-slugger", () => {
    // Setup: src/content/docs/Guides & Tips/Start 🚀.md
    const dirName = "Guides & Tips";
    const fileName = "Start 🚀.md";

    (fs.readdirSync as any).mockImplementation((p: string) => {
      if (p.endsWith("docs")) return [dirName];
      if (p.includes(dirName)) return [fileName];
      return [];
    });

    (fs.statSync as any).mockImplementation((p: string) => ({
      isDirectory: () => p.endsWith(dirName),
    }));

    (fs.existsSync as any).mockReturnValue(true);
    (fs.readFileSync as any).mockReturnValue("---\ntitle: Page\n---"); // No slug

    const sidebar = generateMultilingualSidebar(
      "src/content/docs",
      "",
      "root",
      ["es"],
      {},
    );

    // Link should be slugified
    // Guides & Tips -> guides--tips (github-slugger behavior)
    // Start 🚀 -> start-
    // Expected: guides--tips/start-
    const group = sidebar[0] as any;
    expect(group.items[0].link).toBe("guides--tips/start-");
  });
});
