/** Structured logging. One request id, carried everywhere. */
import pino from "pino";
import { randomUUID } from "node:crypto";
import { config } from "../config.js";

export const logger = pino({
  level: config().logLevel,
  base: { service: "backend" },
  redact: {
    paths: ["req.headers.authorization", "req.headers.cookie", "*.password", "*.token"],
    censor: "[redacted]",
  },
});

export function newRequestId(existing?: string | string[]): string {
  if (typeof existing === "string" && existing.length > 0 && existing.length <= 128) return existing;
  return randomUUID();
}

export type Logger = typeof logger;
