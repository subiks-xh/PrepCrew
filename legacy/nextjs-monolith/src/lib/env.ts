/**
 * Centralised, validated runtime configuration.
 *
 * Every value the app needs from the environment is read here exactly once so
 * the rest of the codebase never touches `process.env` directly.
 */

/**
 * Root of the Groq API. `groq-sdk` appends `/openai/v1/...` to this itself, so
 * it must NOT already contain the `/openai/v1` prefix.
 */
export const DEFAULT_GROQ_BASE_URL = "https://api.groq.com";

/** Primary reasoning model — used for interviews, diagnosis and resume review. */
export const DEFAULT_GROQ_MODEL = "llama-3.3-70b-versatile";
/** Cheap/fast model — used for high-volume, short calls (drill questions). */
export const DEFAULT_GROQ_FAST_MODEL = "llama-3.1-8b-instant";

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

export interface AppConfig {
  /** Groq API key. Required for any agent endpoint to work. */
  groqApiKey: string | undefined;
  groqBaseUrl: string;
  /** Model used for reasoning-heavy agent work. */
  model: string;
  /** Model used for cheap, high-volume generation. */
  fastModel: string;
  /** Per-request LLM timeout in ms. */
  llmTimeoutMs: number;
  /** Extra retries on 429/5xx from Groq. */
  llmMaxRetries: number;
  /** `"live"` calls Groq; `"mock"` answers locally with no network. */
  llmMode: "live" | "mock";
  /** True when mock mode is active and therefore simulated. */
  llmIsMock: boolean;
  /** Secret used to sign session cookies. */
  authSecret: string;
  /** Whether a usable AUTH_SECRET was supplied (vs. the dev fallback). */
  authSecretIsDefault: boolean;
  /** Session lifetime in seconds. */
  sessionTtlSeconds: number;
  /** Postgres connection string. When unset the app uses the file store. */
  databaseUrl: string | undefined;
  /** Directory for the file-backed store. */
  dataDir: string;
  /** Requests allowed per window per client on LLM endpoints. */
  rateLimitMax: number;
  /** Rate-limit window in ms. */
  rateLimitWindowMs: number;
  /** Enable the per-IP/agent token bucket. */
  rateLimitEnabled: boolean;
  isProduction: boolean;
}

const DEV_SECRET = "prepcrew-development-secret-change-me";

/**
 * Mock mode is for demos, local testing and CI. It is refused in production
 * unless someone explicitly opts in, so a simulated app can never be shipped by
 * accident.
 */
function llmMode(): { llmMode: "live" | "mock"; llmIsMock: boolean } {
  const requested = (process.env.LLM_MODE ?? "live").trim().toLowerCase();
  if (requested !== "mock") return { llmMode: "live", llmIsMock: false };

  const production = process.env.NODE_ENV === "production";
  const allowed = ["1", "true", "yes"].includes((process.env.ALLOW_MOCK_LLM_IN_PRODUCTION ?? "").toLowerCase());

  if (production && !allowed) return { llmMode: "live", llmIsMock: false };
  return { llmMode: "mock", llmIsMock: true };
}

export function loadConfig(): AppConfig {
  const secret = process.env.AUTH_SECRET?.trim();
  return {
    groqApiKey: process.env.GROQ_API_KEY?.trim() || undefined,
    groqBaseUrl: (process.env.GROQ_BASE_URL?.trim() || DEFAULT_GROQ_BASE_URL).replace(/\/$/, ""),
    model: process.env.GROQ_MODEL?.trim() || DEFAULT_GROQ_MODEL,
    fastModel: process.env.GROQ_FAST_MODEL?.trim() || DEFAULT_GROQ_FAST_MODEL,
    llmTimeoutMs: int("LLM_TIMEOUT_MS", 60_000),
    llmMaxRetries: int("LLM_MAX_RETRIES", 2),
    ...llmMode(),
    authSecret: secret || DEV_SECRET,
    authSecretIsDefault: !secret,
    sessionTtlSeconds: int("SESSION_TTL_SECONDS", 60 * 60 * 24 * 30),
    databaseUrl: process.env.DATABASE_URL?.trim() || undefined,
    dataDir: process.env.DATA_DIR?.trim() || ".data",
    rateLimitMax: int("RATE_LIMIT_MAX", 20),
    rateLimitWindowMs: int("RATE_LIMIT_WINDOW_MS", 60_000),
    rateLimitEnabled: bool("RATE_LIMIT_ENABLED", true),
    isProduction: process.env.NODE_ENV === "production",
  };
}

let cached: AppConfig | null = null;

export function config(): AppConfig {
  if (!cached) cached = loadConfig();
  return cached;
}

/** Test hook: rebuild the cached config after mutating `process.env`. */
export function resetConfigCache(): void {
  cached = null;
}

/** `true` when the AI agents can actually be called. */
export function hasGroqKey(): boolean {
  return Boolean(config().groqApiKey);
}

/**
 * Human-readable list of what is misconfigured. Used by `/api/health` so an
 * operator can tell at a glance why the agents are not responding.
 */
export function configIssues(): string[] {
  const cfg = config();
  const issues: string[] = [];
  if (!cfg.groqApiKey) {
    issues.push("GROQ_API_KEY is not set — AI agents will return 503");
  } else if (!cfg.groqApiKey.startsWith("gsk_")) {
    issues.push("GROQ_API_KEY does not look like a Groq key (expected a 'gsk_' prefix)");
  }
  if (cfg.llmIsMock) {
    issues.push("LLM_MODE=mock — AI responses are simulated locally, not produced by Groq");
  }
  if (cfg.authSecretIsDefault) {
    issues.push("AUTH_SECRET is not set — sessions are signed with an insecure development secret");
  }
  return issues;
}
