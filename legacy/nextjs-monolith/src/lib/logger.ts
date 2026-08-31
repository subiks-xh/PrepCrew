/**
 * Tiny structured logger.
 *
 * Emits single-line JSON in production (easy to ship to any log sink) and a
 * compact human-readable line in development. Never logs secrets.
 */

type Level = "debug" | "info" | "warn" | "error";

const LEVEL_WEIGHT: Record<Level, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

const REDACT_KEYS = new Set([
  "apikey",
  "api_key",
  "authorization",
  "cookie",
  "password",
  "secret",
  "token",
]);

function redact(value: unknown, depth = 0): unknown {
  if (depth > 4 || value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.slice(0, 20).map((v) => redact(v, depth + 1));

  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    out[k] = REDACT_KEYS.has(k.toLowerCase()) ? "[redacted]" : redact(v, depth + 1);
  }
  return out;
}

function threshold(): number {
  const raw = (process.env.LOG_LEVEL ?? "").toLowerCase();
  return LEVEL_WEIGHT[raw as Level] ?? (process.env.NODE_ENV === "production" ? 20 : 10);
}

function emit(level: Level, message: string, meta?: Record<string, unknown>) {
  if (LEVEL_WEIGHT[level] < threshold()) return;

  const entry = {
    ts: new Date().toISOString(),
    level,
    message,
    ...(redact(meta ?? {}) as Record<string, unknown>),
  } as Record<string, unknown>;

  const line = process.env.NODE_ENV === "production"
    ? JSON.stringify(entry)
    : `${entry.ts} ${level.toUpperCase().padEnd(5)} ${message}${
        meta ? ` ${JSON.stringify(redact(meta))}` : ""
      }`;

  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.log(line);
}

export const logger = {
  debug: (message: string, meta?: Record<string, unknown>) => emit("debug", message, meta),
  info: (message: string, meta?: Record<string, unknown>) => emit("info", message, meta),
  warn: (message: string, meta?: Record<string, unknown>) => emit("warn", message, meta),
  error: (message: string, meta?: Record<string, unknown>) => emit("error", message, meta),
  /** Returns a child logger that merges `base` into every call. */
  child(base: Record<string, unknown>) {
    const withBase = (level: Level, message: string, meta?: Record<string, unknown>) =>
      emit(level, message, { ...base, ...(meta ?? {}) });
    return {
      debug: (m: string, meta?: Record<string, unknown>) => withBase("debug", m, meta),
      info: (m: string, meta?: Record<string, unknown>) => withBase("info", m, meta),
      warn: (m: string, meta?: Record<string, unknown>) => withBase("warn", m, meta),
      error: (m: string, meta?: Record<string, unknown>) => withBase("error", m, meta),
    };
  },
};
