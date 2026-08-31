/**
 * Client for the Python agent service.
 *
 * The request id is forwarded so one user action produces a single traceable
 * line of evidence across backend -> queue -> agent -> memory.
 */
import { config } from "../config.js";
import { ApiError, serviceUnavailable, upstreamError, upstreamTimeout } from "./errors.js";
import { logger } from "./logger.js";

interface AgentCallOptions {
  path: string;
  body: unknown;
  requestId?: string;
  timeoutMs?: number;
}

export class AgentClient {
  private readonly baseUrl: string;
  private readonly secret: string;

  constructor(baseUrl = config().agentServiceUrl, secret = config().backendSharedSecret) {
    this.baseUrl = baseUrl.replace(/\/$/, "");
    this.secret = secret;
  }

  async post<T>(options: AgentCallOptions): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 120_000);

    const started = Date.now();
    try {
      const response = await fetch(`${this.baseUrl}${options.path}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(options.requestId ? { "x-request-id": options.requestId } : {}),
          ...(this.secret ? { "x-service-token": this.secret } : {}),
        },
        body: JSON.stringify(options.body),
        signal: controller.signal,
      });

      const text = await response.text();
      const payload = text ? safeParse(text) : null;
      const durationMs = Date.now() - started;

      if (!response.ok) {
        const detail = (payload as { detail?: { message?: string; code?: string } } | null)?.detail;
        const message = detail?.message ?? `Agent service returned ${response.status}`;
        logger.warn({ path: options.path, status: response.status, durationMs }, "agent.error");
        throw mapAgentError(response.status, detail?.code, message);
      }

      logger.info({ path: options.path, durationMs }, "agent.call");
      return payload as T;
    } catch (error) {
      if (error instanceof ApiError) throw error;
      if ((error as Error)?.name === "AbortError") throw upstreamTimeout();
      throw serviceUnavailable(`Agent service unreachable: ${(error as Error).message}`);
    } finally {
      clearTimeout(timer);
    }
  }
}

function safeParse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** Mirror the agent service's codes onto the API's error shape. */
function mapAgentError(status: number, code: string | undefined, message: string): ApiError {
  switch (status) {
    case 401:
      return new ApiError(503, "service_unavailable", "Agent service rejected the caller");
    case 409:
      return new ApiError(409, code === "drill_exhausted" ? "drill_exhausted" : "conflict", message);
    case 422:
      return new ApiError(422, code === "resume_unreadable" ? "resume_unreadable" : "validation_error", message);
    case 429:
      return new ApiError(429, "rate_limited", message);
    case 503:
      return new ApiError(503, code === "invalid_api_key" ? "invalid_api_key" : "service_unavailable", message);
    case 504:
      return upstreamTimeout();
    default:
      return upstreamError(message);
  }
}
