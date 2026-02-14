### Regression Test for API Failure
- Added a test case to `src/integration/index.test.ts` that mocks LLM API failure.
- Verified that the current implementation incorrectly writes the target file and updates the state even when the API fails.
- The test failed as expected, confirming the bug exists.
## Task 2: Update Translator to Throw on Error
- Updated `src/integration/translator.ts` to throw errors instead of returning fallback content.
- Updated `src/integration/orchestrator.ts` to pass the error object to the logger, satisfying the regression test.
- Verified that all tests pass, including the new regression test.
- Removed unused `this.logger` argument from `this.translator.translateContent` call in `src/integration/orchestrator.ts` to match the updated `Translator` signature.
