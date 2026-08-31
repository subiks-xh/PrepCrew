import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    // Route tests mock next/headers; keeping them serial avoids cross-test leaks.
    pool: "forks",
    testTimeout: 30_000,
  },
});
