import { defineConfig } from "vitest/config";

// An online database can be slow, so tests get more than the default 5 seconds.
export default defineConfig({
  test: {
    testTimeout: 30_000,
    hookTimeout: 30_000,
    env: { AI_API_KEY: "" }, // Tests never use your real AI key.
  },
});