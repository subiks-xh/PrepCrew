/**
 * Typed environment configuration.
 *
 * Read once, here. Nothing else in the backend touches process.env directly.
 */

import "dotenv/config";

function int(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function bool(name: string, fallback: boolean): boolean {
  const raw = process.env[name];
  if (raw === undefined) return fallback;
  return ["1", "true", "yes", "on"].includes(raw.toLowerCase());
}

function list(name: string, fallback: string[]): string[] {
  const raw = process.env[name]?.trim();
  if (!raw) return fallback;
  return raw.split(",").map((v) => v.trim()).filter(Boolean);
}

export interface AppConfig {
  env: "development" | "test" | "production";
  port: number;
  logLevel: string;
  databaseUrl: string | undefined;
  redisUrl: string | undefined;
  agentServiceUrl: string;
  backendSharedSecret: string;
  jwt: {
    accessSecret: string;
    refreshSecret: string;
    accessTtlSeconds: number;
    refreshTtlSeconds: number;
    secretsAreDefault: boolean;
  };
  bcryptRounds: number;
  corsOrigins: string[];
  llmMode: "live" | "mock";
  rateLimit: { enabled: boolean; windowMs: number; maxLlm: number };
  storage: { driver: "local" | "s3"; localDir: string; bucket: string };
  s3Region: string;
  s3AccessKey: string;
  s3SecretKey: string;
  s3Endpoint: string | undefined;
  queueConcurrency: number;
  queueRateMax: number;
  queueRateWindowMs: number;
}

const DEV_ACCESS_SECRET = "prepcrew-development-access-secret-change-me";
const DEV_REFRESH_SECRET = "prepcrew-development-refresh-secret-change-me";

export function loadConfig(): AppConfig {
  const accessSecret = process.env.JWT_ACCESS_SECRET?.trim() || DEV_ACCESS_SECRET;
  const refreshSecret = process.env.JWT_REFRESH_SECRET?.trim() || DEV_REFRESH_SECRET;
  const llmMode = (process.env.LLM_MODE ?? "live").trim().toLowerCase();

  return {
    env: (process.env.NODE_ENV as AppConfig["env"]) ?? "development",
    port: int("PORT", 4000),
    logLevel: process.env.LOG_LEVEL ?? "info",
    databaseUrl: process.env.DATABASE_URL?.trim() || undefined,
    redisUrl: process.env.REDIS_URL?.trim() || undefined,
    agentServiceUrl: (process.env.AGENT_SERVICE_URL ?? "http://localhost:8100").replace(/\/$/, ""),
    backendSharedSecret: process.env.BACKEND_SHARED_SECRET?.trim() ?? "",
    jwt: {
      accessSecret,
      refreshSecret,
      accessTtlSeconds: int("JWT_ACCESS_TTL_SECONDS", 900),
      refreshTtlSeconds: int("JWT_REFRESH_TTL_SECONDS", 2_592_000),
      secretsAreDefault:
        accessSecret === DEV_ACCESS_SECRET || refreshSecret === DEV_REFRESH_SECRET,
    },
    bcryptRounds: int("BCRYPT_ROUNDS", 12),
    corsOrigins: list("CORS_ORIGINS", ["http://localhost:5173"]),
    llmMode: llmMode === "mock" ? "mock" : "live",
    rateLimit: {
      enabled: bool("RATE_LIMIT_ENABLED", true),
      windowMs: int("RATE_LIMIT_WINDOW_MS", 60_000),
      maxLlm: int("RATE_LIMIT_MAX_LLM", 20),
    },
    storage: {
      driver: process.env.STORAGE_DRIVER === "s3" ? "s3" : "local",
      localDir: process.env.STORAGE_LOCAL_DIR?.trim() || "./storage",
      bucket: process.env.S3_BUCKET?.trim() || "prepcrew-resumes",
    },
    s3Region: process.env.S3_REGION?.trim() || "us-east-1",
    s3AccessKey: process.env.S3_ACCESS_KEY?.trim() || "",
    s3SecretKey: process.env.S3_SECRET_KEY?.trim() || "",
    s3Endpoint: process.env.S3_ENDPOINT?.trim() || undefined,
    queueConcurrency: int("QUEUE_CONCURRENCY", 4),
    queueRateMax: int("QUEUE_RATE_MAX", 30),
    queueRateWindowMs: int("QUEUE_RATE_WINDOW_MS", 60_000),
  };
}

let cached: AppConfig | null = null;

export function config(): AppConfig {
  if (!cached) cached = loadConfig();
  return cached;
}

/** Test hook. */
export function resetConfigCache(): void {
  cached = null;
}

/** What is misconfigured, surfaced by /api/v1/health. */
export function configIssues(): string[] {
  const cfg = config();
  const issues: string[] = [];
  if (!cfg.databaseUrl) issues.push("DATABASE_URL is not set — persistence is unavailable");
  if (!cfg.redisUrl) issues.push("REDIS_URL is not set — the async job queue is unavailable");
  if (cfg.jwt.secretsAreDefault) {
    issues.push("JWT secrets are still the development defaults — set JWT_ACCESS_SECRET and JWT_REFRESH_SECRET");
  }
  if (cfg.llmMode === "mock") {
    issues.push("LLM_MODE=mock — agent responses are simulated, not produced by Groq");
  }
  return issues;
}
