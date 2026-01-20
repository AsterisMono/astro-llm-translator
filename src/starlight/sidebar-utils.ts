import fs from 'node:fs';
import path from 'node:path';
import matter from 'gray-matter';
import GithubSlugger from 'github-slugger';

// Types from Starlight
interface SidebarLink {
  label: string;
  link: string;
  translations?: Record<string, string>;
  [key: string]: any;
}

interface SidebarGroup {
  label: string;
  items: (SidebarLink | SidebarGroup)[];
  collapsed?: boolean;
  translations?: Record<string, string>;
  [key: string]: any;
}

type SidebarItem = SidebarLink | SidebarGroup;
type SegmentState = Record<string, Record<string, string>>;

export function generateMultilingualSidebar(
  baseContentDir: string, // e.g. src/content/docs
  relativeDir: string, // e.g. guides (relative to locale root)
  sourceLocale: string, // e.g. 'en' or 'root'
  targetLocales: string[], // e.g. ['es', 'fr']
  segmentState: SegmentState
): SidebarItem[] {

  let scanRoot = baseContentDir;
  if (sourceLocale !== 'root') {
    scanRoot = path.join(baseContentDir, sourceLocale);
  }

  const fullScanDir = path.join(scanRoot, relativeDir);
  const items: SidebarItem[] = [];

  let entries: string[] = [];
  try {
    entries = fs.readdirSync(fullScanDir);
  } catch (e) {
    return [];
  }

  entries.sort((a, b) => a.localeCompare(b));

  for (const entry of entries) {
    if (entry.startsWith('.')) continue;

    const fullPath = path.join(fullScanDir, entry);
    const stat = fs.statSync(fullPath);

    if (stat.isDirectory()) {
      // Group
      const segment = entry;
      // Default Label (Source)
      let label = segment.charAt(0).toUpperCase() + segment.slice(1);

      // Translations
      const translations: Record<string, string> = {};
      for (const lang of targetLocales) {
        if (segmentState[segment] && segmentState[segment][lang]) {
          translations[lang] = segmentState[segment][lang];
        }
      }

      const children = generateMultilingualSidebar(
        baseContentDir,
        path.join(relativeDir, entry),
        sourceLocale,
        targetLocales,
        segmentState
      );

      if (children.length > 0) {
        items.push({
          label,
          items: children,
          translations
        });
      }
    } else if (entry.endsWith('.md') || entry.endsWith('.mdx')) {
      // Link
      // Get Source Title & Slug
      let label = path.basename(entry, path.extname(entry));
      let linkSlug = path.join(relativeDir, path.basename(entry, path.extname(entry)));
      let sidebarConfig: any = {};

      try {
        const content = fs.readFileSync(fullPath, 'utf-8');
        const parsed = matter(content);

        if (parsed.data.sidebar) {
          sidebarConfig = parsed.data.sidebar;
        }

        if (sidebarConfig.hidden) continue;

        if (parsed.data.title) label = parsed.data.title;
        if (sidebarConfig.label) label = sidebarConfig.label;
        if (parsed.data.slug) linkSlug = parsed.data.slug;
      } catch (e) { }

      // Get Translations for Title
      const translations: Record<string, string> = {};
      for (const lang of targetLocales) {
        try {
          let targetFullPath = '';
          const relPath = path.join(relativeDir, entry);

          if (sourceLocale === 'root') {
            targetFullPath = path.join(baseContentDir, lang, relPath);
          } else {
            targetFullPath = path.join(baseContentDir, lang, relPath);
          }

          if (fs.existsSync(targetFullPath)) {
            const content = fs.readFileSync(targetFullPath, 'utf-8');
            const parsed = matter(content);
            if (parsed.data.title) translations[lang] = parsed.data.title;
            if (parsed.data.sidebar?.label) translations[lang] = parsed.data.sidebar.label;
          }
        } catch (e) { }
      }

      // Calculate Web Path (Slug)
      let webPath = '';
      // If explicit slug in frontmatter, use it as is (assuming user knows what they are doing, usually relative to content root or just 'slug')
      // Actually, if parsed.data.slug was found, linkSlug is set to it.
      // Check if linkSlug is different from default path
      const defaultLinkSlug = path.join(relativeDir, path.basename(entry, path.extname(entry)));

      if (linkSlug !== defaultLinkSlug) {
        webPath = linkSlug;
      } else {
        // Use GithubSlugger to slugify path segments
        const segments = [];
        if (relativeDir) {
          segments.push(...relativeDir.split(path.sep));
        }
        segments.push(path.basename(entry, path.extname(entry)));

        // Determine if we need to slugify each segment. Starlight does.
        webPath = segments.map(s => new GithubSlugger().slug(s)).join('/');
      }

      // Destructure to remove consumed props
      const { hidden, order, label: _, ...extraProps } = sidebarConfig;

      items.push({
        label,
        link: webPath,
        translations,
        ...extraProps
      });
    }
  }

  return items;
}
