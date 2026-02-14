# Plan: Prevent File Generation on LLM Error

## TL;DR

> **Quick Summary**: Modify the translation logic to stop suppressing LLM errors. If the API fails or returns invalid data, the process will "Skip and Retry" (log error, skip file write, do not update state) instead of generating a fallback file.
> 
> **Deliverables**:
> - Updated `src/integration/translator.ts` (removes error suppression).
> - Updated `src/integration/index.test.ts` (adds regression test for failure scenario).
> 
> **Estimated Effort**: Short
> **Parallel Execution**: Sequential (Single wave)
> **Critical Path**: Update Translator → Add Test

---

## Context

### Original Request
The user wants to ensure that if the LLM API fails during translation, the system does **not** generate a target file (no empty file, no fallback to source content). It should simple skip the file so it can be retried on the next build.

### Interview Summary
**Key Discussions**:
- **Strategy**: "Skip and Retry" confirmed (don't delete existing, don't write new).
- **Testing**: Regression test is required.

### Metis Review
**Identified Gaps** (addressed):
- **Empty Responses**: Explicitly treat empty LLM responses or empty JSON as errors to trigger the skip logic.
- **State Integrity**: Verified that `Orchestrator` only updates state after successful write.

---

## Work Objectives

### Core Objective
Prevent generation of invalid/fallback files when the LLM API encounters an error.

### Concrete Deliverables
- Modified `src/integration/translator.ts` to throw errors instead of returning safe fallbacks.
- New test case in `src/integration/index.test.ts` verifying `fs.writeFile` is NOT called on API error.

### Definition of Done
- [x] `npm test` passes with the new test case.
- [x] Logic explicitly throws on API error or invalid JSON.
- [x] State is not updated for failed files.

### Must Have
- Explicit error throwing in `Translator.translateContent`.
- Validation of non-empty response.

### Must NOT Have (Guardrails)
- Do NOT delete existing target files on error (preserve stale content rather than 404).
- Do NOT write empty files.

---

## Verification Strategy

### Test Decision
- **Infrastructure exists**: YES (Vitest).
- **Automated tests**: YES (TDD/Regression).
- **Framework**: Vitest.

### Agent-Executed QA Scenarios

```
Scenario: LLM API Failure prevents file write
  Tool: Bash
  Preconditions: Test environment with mocked OpenAI that rejects promises
  Steps:
    1. Run `npm test` (specifically the new test case)
    2. Analyze test output to confirm `fs.writeFile` was NOT called for the failed file.
    3. Verify `logger.error` captured the failure.
  Expected Result: Test passes, confirming no side effects on error.
  Evidence: Terminal output of test run.
```

---

## TODOs

- [x] 1. Add Regression Test for API Failure

  **What to do**:
  - Open `src/integration/index.test.ts`.
  - Add a new `it` block: "should NOT write file or update state when LLM API fails".
  - Mock `openai.chat.completions.create` to reject with an error (e.g., "API Error").
  - Run the hook.
  - Assert `fs.writeFile` is **not** called.
  - Assert `logger.error` **is** called.

  **Recommended Agent Profile**:
  - **Category**: `quick`
  - **Skills**: [`playwright`] (Not needed, but standard set), `git-master`
  - **Reason**: Simple test addition in existing file.

  **Parallelization**:
  - **Can Run In Parallel**: NO (modifies same test file)
  - **Parallel Group**: Sequential

  **References**:
  - `src/integration/index.test.ts:319` - Example of mocking OpenAI response.

  **Acceptance Criteria**:
  - [x] Test file updated with new case.
  - [x] Test fails initially (if run against current code) or passes (after fix).

- [x] 2. Update Translator to Throw on Error

  **What to do**:
  - Open `src/integration/translator.ts`.
  - Locate `translateContent` method.
  - Remove the `try-catch` block around `this.openai.chat.completions.create`.
  - Instead of returning `payload` (fallback) on error, allow the error to bubble up.
  - Add check: If `responseContent` is empty or `JSON.parse` fails, throw an explicit error.

  **Recommended Agent Profile**:
  - **Category**: `quick`
  - **Skills**: `git-master`

  **Parallelization**:
  - **Can Run In Parallel**: NO (dependent on test for verification)
  - **Parallel Group**: Sequential

  **References**:
  - `src/integration/translator.ts:115` - Current try-catch block to remove.

  **Acceptance Criteria**:
  - [x] `translateContent` throws error on API failure.
  - [x] `translateContent` throws error on invalid JSON.
  - [x] Regression test from Task 1 passes.

---

## Success Criteria

### Verification Commands
```bash
npm test
```

### Final Checklist
- [x] New test case "should NOT write file..." passes.
- [x] `Translator.ts` code is cleaner (less silence-swallowing).
