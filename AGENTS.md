# Project Log: astro-llm-translator

This document summarizes the development journey and architectural decisions of the `astro-llm-translator` project.

## Project Overview
`astro-llm-translator` is an Astro integration that automatically translates content collections (`.md`, `.mdx`) using LLMs (OpenAI/OpenRouter) during the build process. It focuses on efficiency, robustness, and preservation of content structure.

## Development Timeline & Key Iterations

### Phase 1: Core Integration & Basic Translation
- Initialized an Astro project using **Bun**.
- Implemented the core integration using the `astro:config:setup` hook.
- Integrated the OpenAI SDK with support for custom `baseURL` and `OPENROUTER_API_KEY`.

### Phase 2: Incremental Builds & Reliability
- **State Management**: Introduced `src/.translator.json` to track translation status.
- **Hashing**: Refactored from file modification timestamps (`mtime`) to **SHA-256 content hashing** for more reliable change detection across environments.
- **Immediate Persistence**: Optimized the state saving logic to write to disk immediately after each file/language success, preventing progress loss if the build is interrupted.

### Phase 3: Robust Content Processing
- **JSON Payload Strategy**: Switched from sending raw Markdown to sending a structured JSON object (containing frontmatter fields and body) to the LLM. This prevents the LLM from breaking YAML syntax.
- **Frontmatter Handling**: Integrated `gray-matter` for safe parsing and reconstruction.
- **Slug Prefixing**: Automated the addition of language prefixes to slugs (e.g., `example` -> `es/example`).

### Phase 4: Path Synchronization & "Smart Moves"
- **Automatic Cleanup**: Implemented logic to detect deleted source files and remove orphaned translations.
- **Move Detection**: Added "Smart Move" logic. If a file with a `slug` is moved/renamed but its content is unchanged, the integration **moves** the translated files instead of re-translating them.
- **Asset/Import Correction**: Created a functional pipeline to rewrite relative image paths (`![]()`) and MDX import paths (`import ... from '...'`) to ensure they remain valid when the translation's nesting level differs from the source.

### Phase 5: Testing & Quality Assurance
- **Vitest Integration**: Established a comprehensive test suite (`src/integration/index.test.ts`).
- **Coverage**: 13 test cases covering:
    - Hash-based change detection.
    - Slug and path prefixing.
    - Special character (Chinese colon) YAML safety.
    - Relative path adjustments for images and MDX imports.
    - Deletion and move synchronization.

### Phase 6: Advanced Configuration & Reliability
- **Dictionary Support**: Added `dictionary` option to allow users to force specific translations for proprietary terms.
- **Missing File Recovery**: Implemented a check to force re-translation if a file is marked as "completed" in the state but is physically missing from the disk.

### Phase 7: Refactoring & Modularization
- **Modular Architecture**: Split the monolithic `src/integration/index.ts` into specialized modules:
    - `Translator`: Encapsulates LLM interaction and prompt construction.
    - `StateManager`: Handles persistence of translation and segment states.
    - `utils`: Shared logic for hashing and path rebasing.
    - `types`: Centralized type definitions.
- **Code Simplification**: Refactored `markdown-processor.ts` to reuse shared utilities, reducing redundancy.
- **Test Resilience**: Updated test suite mocks to align with the new modular structure and strict JSON validation.

## Architectural Decisions

| Decision | Reason |
| :--- | :--- |
| **SHA-256 Hashing** | Ensures builds are only triggered by content changes, avoiding false positives from `mtime`. |
| **gray-matter** | Essential for reliable Frontmatter manipulation and safe YAML stringification. |
| **Structured JSON Prompt** | Offloads YAML formatting responsibility from the LLM back to the integration, ensuring valid output. |
| **Functional Pipeline** | Extracted `markdown-processor.ts` logic into a `pipe` pattern for easy extensibility of content transformations. |
| **No "Demo Mock" Mode** | Removed internal mock strings in favor of robust testing mocks and clear error handling for missing API keys. |

## Current State
- **Production Ready**: Supports incremental builds, smart caching, and complex MDX structures.
- **Tested**: Full suite of integration tests passing.
- **Publishable**: Configured with `tsup` for NPM distribution.

## Next Steps
- Support for concurrent LLM requests (batching).
- Support for translating additional frontmatter fields via configuration.
- Integration with more LLM-specific features (e.g., system prompt optimization).
