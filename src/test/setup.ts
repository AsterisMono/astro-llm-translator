// Setup file for tests (e.g., mocking global vars if needed)
import { vi } from "vitest";

// Mock OpenAI
vi.mock("openai", () => {
  return {
    default: class OpenAI {
      chat = {
        completions: {
          create: vi.fn().mockResolvedValue({
            choices: [
              {
                message: {
                  content: "Mocked translation content",
                },
              },
            ],
          }),
        },
      };
    },
  };
});

// Mock fs/promises if needed, but integration tests often write to temp dirs
// For now, we will rely on integration testing logic
