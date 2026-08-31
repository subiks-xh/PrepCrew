import { defineConfig } from "vitest/config";

/**
 * Env is set here rather than at the top of the test file: ESM imports are
 * hoisted, so assignments written above an import statement still run *after*
 * it, and the config module would already have cached the wrong values.
 */
export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    testTimeout: 20_000,
    env: {
      NODE_ENV: "test",
      JWT_ACCESS_SECRET: "test-access-secret-value-long-enough",
      JWT_REFRESH_SECRET: "test-refresh-secret-value-long-enough",
      DATABASE_URL: "postgresql://user:pass@localhost:5432/db",
      REDIS_URL: "redis://localhost:6379",
      RATE_LIMIT_ENABLED: "false",
      LLM_MODE: "mock",
      LOG_LEVEL: "silent",
    },
  },
});
