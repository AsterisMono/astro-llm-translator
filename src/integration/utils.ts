import crypto from "node:crypto";
import path from "node:path";
import matter from "gray-matter";

/**
 * Computes the SHA-256 hash of a string.
 */
export function computeHash(content: string): string {
  return crypto.createHash("sha256").update(content).digest("hex");
}

/**
 * Re-bases a relative path from a source file's directory to a target file's directory.
 * Used for adjusting image and import paths when files are moved/translated.
 *
 * @param sourceFilePath Absolute path of the original file
 * @param targetFilePath Absolute path of the new file
 * @param relativeUrl The relative URL/path found in the content
 * @returns The new relative path adjusted for the target location
 */
export function rebaseRelativePath(
  sourceFilePath: string,
  targetFilePath: string,
  relativeUrl: string,
): string {
  try {
    const sourceDir = path.dirname(sourceFilePath);
    const absPath = path.resolve(sourceDir, relativeUrl);

    const targetDir = path.dirname(targetFilePath);
    let newRelPath = path.relative(targetDir, absPath);

    if (!newRelPath.startsWith(".")) {
      newRelPath = `./${newRelPath}`;
    }
    return newRelPath;
  } catch (_e) {
    return relativeUrl;
  }
}

/**
 * Extracts the slug or key from content or falls back to the relative path.
 * Normalizes to NFC for consistency.
 */
export function getKey(content: string, relativePath: string): string {
  try {
    const parsed = matter(content);
    if (parsed.data.slug) {
      return parsed.data.slug.normalize("NFC");
    }
  } catch (e) {
    // Fallback to manual regex if gray-matter fails or isn't needed
  }

  // Fallback regex for robust frontmatter parsing
  const match = content.match(/^---([\s\S]*?)---/);
  if (match) {
    const frontmatter = match[1];
    const slugMatch = frontmatter.match(/^\s*slug:\s*(.+)$/m);
    if (slugMatch) {
      return slugMatch[1]
        .trim()
        .replace(/^['"]|['"]$/g, "")
        .normalize("NFC");
    }
  }
  return relativePath.normalize("NFC");
}

/**
 * Injects or updates the banner in the frontmatter.
 * Returns the updated content string if changes were made, or null if no changes were needed.
 */
export function ensureBanner(
  content: string,
  bannerText: string | undefined,
): string | null {
  if (!bannerText) return null;

  try {
    const parsed = matter(content);
    const currentBanner = parsed.data.banner;

    // Check if banner is already up to date
    if (
      currentBanner &&
      typeof currentBanner === "object" &&
      currentBanner.content === bannerText
    ) {
      return null;
    }

    // Update banner
    parsed.data.banner = { content: bannerText };
    return matter.stringify(parsed.content, parsed.data);
  } catch (e) {
    // If parsing fails, return original content
    return null;
  }
}
