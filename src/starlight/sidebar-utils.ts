import fs from "node:fs";
import path from "node:path";
import GithubSlugger from "github-slugger";
import matter from "gray-matter";
import type { SegmentState, SidebarItem } from "./types";

// Helper to safely read frontmatter
function getMetadata(filePath: string) {
  try {
    const content = fs.readFileSync(filePath, "utf-8");
    const parsed = matter(content);
    return {
      title: parsed.data.title as string | undefined,
      slug: parsed.data.slug as string | undefined,
      sidebar: (parsed.data.sidebar || {}) as Record<string, any>,
    };
  } catch {
    return { title: undefined, slug: undefined, sidebar: {} };
  }
}

function getTranslations(
  baseContentDir: string,
  relPath: string,
  targetLocales: string[],
  sourceLocale: string,
): Record<string, string> {
  const translations: Record<string, string> = {};

  for (const lang of targetLocales) {
    // Construct path for target language file.
    // If we assume the structure is consistent (mirrored), relPath applies to all locale dirs.
    const targetFullPath = path.join(baseContentDir, lang, relPath);

    if (fs.existsSync(targetFullPath)) {
      const { title, sidebar } = getMetadata(targetFullPath);
      if (sidebar.label) {
        translations[lang] = sidebar.label;
      } else if (title) {
        translations[lang] = title;
      }
    }
  }
  return translations;
}

function generateWebPath(
  relativeDir: string,
  fileName: string,
  frontmatterSlug?: string,
): string {
  if (frontmatterSlug) {
    return frontmatterSlug;
  }

  const baseName = path.basename(fileName, path.extname(fileName));
  const segments = relativeDir ? relativeDir.split(path.sep) : [];
  segments.push(baseName);

  // Create a new slugger for each segment to avoid auto-incrementing duplicates across path segments
  // e.g. /api/api should be /api/api, not /api/api-1
  return segments.map((s) => new GithubSlugger().slug(s)).join("/");
}

export function generateMultilingualSidebar(
  baseContentDir: string,
  relativeDir: string,
  sourceLocale: string,
  targetLocales: string[],
  segmentState: SegmentState,
): SidebarItem[] {
  const scanRoot =
    sourceLocale === "root"
      ? baseContentDir
      : path.join(baseContentDir, sourceLocale);

  const fullScanDir = path.join(scanRoot, relativeDir);

  if (!fs.existsSync(fullScanDir)) return [];

  const items: SidebarItem[] = [];
  let entries: string[] = [];

  try {
    entries = fs.readdirSync(fullScanDir).sort((a, b) => a.localeCompare(b));
  } catch (e) {
    return [];
  }

  for (const entry of entries) {
    if (entry.startsWith(".")) continue;

    const fullPath = path.join(fullScanDir, entry);
    let stat;
    try {
      stat = fs.statSync(fullPath);
    } catch {
      continue;
    }

    if (stat.isDirectory()) {
      // --- Process Directory (Group) ---
      const segment = entry;
      // Use segmentState for directory translations
      const translations: Record<string, string> = {};
      if (segmentState[segment]) {
        targetLocales.forEach((lang) => {
          if (segmentState[segment][lang]) {
            translations[lang] = segmentState[segment][lang];
          }
        });
      }

      const children = generateMultilingualSidebar(
        baseContentDir,
        path.join(relativeDir, entry),
        sourceLocale,
        targetLocales,
        segmentState,
      );

      if (children.length > 0) {
        // Default label: capitalize first letter
        const label = segment.charAt(0).toUpperCase() + segment.slice(1);
        items.push({
          label,
          items: children,
          translations,
        });
      }
    } else if (/\.mdx?$/.test(entry)) {
      // --- Process File (Link) ---
      const { title, slug, sidebar } = getMetadata(fullPath);

      if (sidebar.hidden) continue;

      const label =
        sidebar.label || title || path.basename(entry, path.extname(entry));
      const relPath = path.join(relativeDir, entry);

      const translations = getTranslations(
        baseContentDir,
        relPath,
        targetLocales,
        sourceLocale,
      );

      const link = generateWebPath(relativeDir, entry, slug);

      // Destructure to remove consumed props
      const { hidden, order, label: _, ...extraProps } = sidebar;

      items.push({
        label,
        link,
        translations,
        ...extraProps,
      });
    }
  }

  return items;
}
