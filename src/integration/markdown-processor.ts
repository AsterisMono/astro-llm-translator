import { rebaseRelativePath } from "./utils";

type Processor = (
  content: string,
  sourceFilePath: string,
  targetFilePath: string,
) => string;

/**
 * Adjusts relative image paths in Markdown content.
 * Converts paths relative to the source file to be relative to the target file.
 */
const adjustImagePaths: Processor = (
  content,
  sourceFilePath,
  targetFilePath,
) => {
  const regex = /!\[(.*?)\]\((.*?)\)/g;

  return content.replace(regex, (match, alt, url) => {
    if (
      url.startsWith("/") ||
      url.startsWith("http") ||
      url.startsWith("data:")
    ) {
      return match;
    }

    const newRelPath = rebaseRelativePath(sourceFilePath, targetFilePath, url);
    return `![${alt}](${newRelPath})`;
  });
};

/**
 * Adjusts relative import paths in MDX content.
 * Handles: import ... from './path' and import './path'
 */
const adjustImportPaths: Processor = (
  content,
  sourceFilePath,
  targetFilePath,
) => {
  // Match import statements: import ... from './path' or import './path'
  // Captures: 1. Prefix, 2. Path (must start with .), 3. Suffix (quote)
  const regex =
    /(^import\s+(?:(?:[\w*\s{},]*)\s+from\s+)?['"])(\.[^'"]+)(['"])/gm;

  return content.replace(regex, (match, prefix, url, suffix) => {
    const newRelPath = rebaseRelativePath(sourceFilePath, targetFilePath, url);
    return `${prefix}${newRelPath}${suffix}`;
  });
};

const processors: Processor[] = [adjustImagePaths, adjustImportPaths];

/**
 * Processes markdown content to adjust paths and other necessary transformations
 * after moving from source location to target location.
 * Applies a pipeline of processors.
 */
export function processMarkdownContent(
  content: string,
  sourceFilePath: string,
  targetFilePath: string,
): string {
  return processors.reduce(
    (currentContent, processor) =>
      processor(currentContent, sourceFilePath, targetFilePath),
    content,
  );
}
