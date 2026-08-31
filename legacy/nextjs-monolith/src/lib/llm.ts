/**
 * Groq LLM client.
 *
 * PrepCrew talks to exactly one model provider: Groq (https://console.groq.com).
 * This module is the only place in the codebase that knows about it, so swapping
 * models or adding a proxy is a one-line config change.
 */

import Groq, {
  APIConnectionError,
  APIConnectionTimeoutError,
  APIError,
  APIUserAbortError,
  RateLimitError,
} from "groq-sdk";
import { config } from "./env";
import { AppError } from "./errors";
import { extractJson, JsonParseError } from "./json";
import { mockComplete } from "./llm/mock";
import { logger } from "./logger";
import type { ChatMessage } from "./llm/types";

export type { ChatMessage } from "./llm/types";

export interface ChatOptions {
  messages: ChatMessage[];
  /** `"reasoning"` (default, higher quality) or `"fast"` (cheaper model). */
  tier?: "reasoning" | "fast";
  temperature?: number;
  maxTokens?: number;
  /** Ask Groq for a JSON object response. */
  json?: boolean;
  /** Explicit model override. */
  model?: string;
  /** Abort the call, e.g. when the client disconnects. */
  signal?: AbortSignal;
}

let client: Groq | null = null;

/** Build (and memoise) the Groq client. Throws if no API key is configured. */
export function getGroqClient(): Groq {
  const cfg = config();

  if (!cfg.groqApiKey && !cfg.llmIsMock) {
    throw AppError.serviceUnavailable(
      "AI is not configured on this server. Set GROQ_API_KEY and restart."
    );
  }

  if (!client) {
    client = new Groq({
      apiKey: cfg.groqApiKey,
      baseURL: cfg.groqBaseUrl,
      timeout: cfg.llmTimeoutMs,
      maxRetries: cfg.llmMaxRetries,
    });
  }
  return client;
}

/** Test hook: drop the memoised client (e.g. after changing GROQ_BASE_URL). */
export function resetGroqClient(): void {
  client = null;
}

/**
 * `true` when the agents can produce a response — either a real Groq key is
 * present, or mock mode is answering locally.
 */
export function isGroqConfigured(): boolean {
  const cfg = config();
  return Boolean(cfg.groqApiKey) || cfg.llmIsMock;
}

function translateError(err: unknown): never {
  if (err instanceof AppError) throw err;

  if (err instanceof RateLimitError) {
    throw AppError.tooManyRequests(
      "The AI provider is rate limiting us. Please wait a moment and try again."
    );
  }
  if (err instanceof APIConnectionTimeoutError) {
    throw new AppError(504, "The AI provider did not respond in time. Please try again.", "upstream_timeout");
  }
  if (err instanceof APIUserAbortError) {
    throw new AppError(499, "The request was cancelled.", "request_cancelled");
  }
  // APIConnectionError is the parent of the timeout case, so it comes after.
  if (err instanceof APIConnectionError) {
    logger.error("Could not reach the Groq API", { detail: err.message });
    throw new AppError(
      502,
      "Could not reach the AI provider. Check the server's outbound network and GROQ_BASE_URL.",
      "upstream_unreachable"
    );
  }
  if (err instanceof APIError) {
    const detail = typeof err.message === "string" ? err.message.slice(0, 300) : "unknown error";
    logger.error("Groq API error", { status: err.status, detail });

    if (err.status === 401 || err.status === 403) {
      throw new AppError(503, "The configured GROQ_API_KEY was rejected by Groq.", "invalid_api_key");
    }
    if (err.status === 404) {
      throw new AppError(
        503,
        `Model not available on this Groq key. Set GROQ_MODEL to a model your key can access.`,
        "model_unavailable"
      );
    }
    if (err.status === 429) {
      throw AppError.tooManyRequests("The AI provider is rate limiting us. Please try again shortly.");
    }
    if (err.status && err.status >= 500) {
      throw AppError.upstream(`The AI provider returned an error (${err.status}). Please try again.`);
    }
    throw AppError.upstream(`The AI provider rejected the request: ${detail}`);
  }

  logger.error("Unexpected LLM failure", { error: err instanceof Error ? err.message : String(err) });
  throw AppError.upstream("The AI request failed unexpectedly.");
}

/** Single completion. Returns the assistant's text content. */
export async function chat(options: ChatOptions): Promise<string> {
  const cfg = config();

  if (cfg.llmIsMock) {
    logger.debug("llm_call_mock", { json: Boolean(options.json) });
    return mockComplete(options.messages, Boolean(options.json));
  }

  const groq = getGroqClient();
  const model = options.model ?? (options.tier === "fast" ? cfg.fastModel : cfg.model);

  let completion;
  try {
    completion = await groq.chat.completions.create(
      {
        model,
        messages: options.messages,
        temperature: options.temperature ?? 0.7,
        max_completion_tokens: options.maxTokens ?? 700,
        ...(options.json ? { response_format: { type: "json_object" as const } } : {}),
      },
      options.signal ? { signal: options.signal } : undefined
    );
  } catch (err) {
    return translateError(err);
  }

  const content = completion.choices[0]?.message?.content;
  if (!content) {
    logger.warn("Groq returned an empty completion", { model });
    throw AppError.upstream("The AI provider returned an empty response.");
  }

  logger.debug("llm_call", {
    model,
    promptTokens: completion.usage?.prompt_tokens,
    completionTokens: completion.usage?.completion_tokens,
  });

  return content;
}

export interface ChatJsonOptions extends ChatOptions {
  /** Attempts before giving up, re-prompting with the previous parse failure. */
  attempts?: number;
}

/**
 * Completion that must return JSON. If the model wraps or mangles the payload
 * we re-prompt once with the exact parse error rather than failing outright.
 */
export async function chatJson<T = Record<string, unknown>>(options: ChatJsonOptions): Promise<T> {
  const attempts = Math.max(1, options.attempts ?? 2);
  const messages: ChatMessage[] = [...options.messages];
  let lastError: unknown;
  let lastRaw = "";

  for (let attempt = 1; attempt <= attempts; attempt++) {
    const raw = await chat({ ...options, messages, json: true });
    lastRaw = raw;

    try {
      return extractJson<T>(raw);
    } catch (err) {
      lastError = err;
      logger.warn("Model returned unparseable JSON", {
        attempt,
        error: err instanceof Error ? err.message : String(err),
      });

      if (attempt >= attempts) break;

      messages.push(
        { role: "assistant", content: raw },
        {
          role: "user",
          content:
            "That response was not valid JSON and could not be parsed. " +
            "Reply again with ONLY the raw JSON object — no markdown fences, no commentary, no trailing commas.",
        }
      );
    }
  }

  const message = lastError instanceof JsonParseError ? lastError.message : "Model returned invalid JSON";
  throw new AppError(502, `The AI response could not be read as JSON. Please try again. (${message})`, "bad_model_output", {
    preview: lastRaw.slice(0, 200),
  });
}

/**
 * Liveness probe used by `/api/health`. Sends a one-token request so operators
 * can distinguish "no key configured" from "key is rejected" from "all good".
 */
export async function pingGroq(signal?: AbortSignal): Promise<{ ok: boolean; model: string; detail?: string }> {
  const cfg = config();

  if (cfg.llmIsMock) {
    return { ok: true, model: "mock (local)", detail: "LLM_MODE=mock — no provider call was made" };
  }
  if (!cfg.groqApiKey) return { ok: false, model: cfg.model, detail: "GROQ_API_KEY is not set" };

  try {
    const groq = getGroqClient();
    const res = await groq.chat.completions.create(
      { model: cfg.model, messages: [{ role: "user", content: "ping" }], max_completion_tokens: 1 },
      signal ? { signal } : undefined
    );
    return { ok: Boolean(res.choices?.length), model: cfg.model };
  } catch (err) {
    const detail = err instanceof AppError ? err.message : err instanceof Error ? err.message : String(err);
    return { ok: false, model: cfg.model, detail };
  }
}
