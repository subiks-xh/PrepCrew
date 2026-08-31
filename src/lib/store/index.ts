/**
 * Store selection.
 *
 * Postgres when `DATABASE_URL` is present, otherwise the zero-config file
 * store. The decision is made once per process and cached.
 */

import { config } from "@/lib/env";
import { logger } from "@/lib/logger";
import { createFileStore } from "./file";
import { createPgStore } from "./pg";
import type { DataStore } from "./types";

let store: DataStore | null = null;

export function getStore(): DataStore {
  if (store) return store;

  const cfg = config();
  if (cfg.databaseUrl) {
    logger.info("Using Postgres store");
    store = createPgStore(cfg.databaseUrl);
  } else {
    logger.warn("DATABASE_URL is not set — falling back to the file store", { dataDir: cfg.dataDir });
    store = createFileStore(cfg.dataDir);
  }
  return store;
}

/** Test hook: install a store implementation (or clear the cache with `null`). */
export function setStore(next: DataStore | null): void {
  store = next;
}

export type { DataStore } from "./types";
export * from "./types";
