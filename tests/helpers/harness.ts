/**
 * Shared harness: a real file-backed store plus a stub Groq endpoint, wired
 * through the same env vars the app reads in production.
 */

import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { groqError, startGroqStub, type GroqStub, type StubResponder } from "./groq-stub";
import { resetConfigCache } from "@/lib/env";
import { resetGroqClient } from "@/lib/llm";
import { resetRateLimiter } from "@/lib/ratelimit";
import { createFileStore } from "@/lib/store/file";
import { setStore } from "@/lib/store";
import type { DataStore } from "@/lib/store/types";

export interface Harness {
  store: DataStore;
  stub: GroqStub;
  dir: string;
  teardown: () => Promise<void>;
}

const ENV_KEYS = [
  "GROQ_API_KEY",
  "GROQ_BASE_URL",
  "GROQ_MODEL",
  "GROQ_FAST_MODEL",
  "LLM_MAX_RETRIES",
  "DATA_DIR",
  "DATABASE_URL",
  "AUTH_SECRET",
  "RATE_LIMIT_ENABLED",
] as const;

export async function createHarness(responder: StubResponder = () => "ok"): Promise<Harness> {
  const saved: Record<string, string | undefined> = {};
  for (const key of ENV_KEYS) saved[key] = process.env[key];

  const stub = await startGroqStub(responder);
  const dir = await mkdtemp(path.join(tmpdir(), "prepcrew-"));

  process.env.GROQ_API_KEY = "gsk_test_key";
  process.env.GROQ_BASE_URL = stub.url;
  process.env.LLM_MAX_RETRIES = "0";
  process.env.AUTH_SECRET = "test-secret-that-is-long-enough";
  process.env.DATA_DIR = dir;
  delete process.env.DATABASE_URL;
  resetConfigCache();
  resetGroqClient();
  resetRateLimiter();

  const store = createFileStore(dir);
  setStore(store);

  return {
    store,
    stub,
    dir,
    teardown: async () => {
      await stub.close();
      setStore(null);
      for (const [key, value] of Object.entries(saved)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
      resetConfigCache();
      resetGroqClient();
      resetRateLimiter();
      await rm(dir, { recursive: true, force: true });
    },
  };
}

export { groqError };
