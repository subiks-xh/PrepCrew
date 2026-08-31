/**
 * One error shape for the whole API.
 *
 * Clients can rely on `error.code` to branch and `error.message` to show. Stack
 * traces never leave the process.
 */

export type ErrorCode =
  | "validation_error"
  | "invalid_json"
  | "unauthorised"
  | "forbidden"
  | "not_found"
  | "conflict"
  | "rate_limited"
  | "request_cancelled"
  | "invalid_api_key"
  | "model_unavailable"
  | "service_unavailable"
  | "upstream_error"
  | "upstream_timeout"
  | "bad_model_output"
  | "job_failed"
  | "drill_exhausted"
  | "resume_unreadable"
  | "internal_error";

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: ErrorCode,
    message: string,
    public readonly details?: unknown
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export const badRequest = (message: string, details?: unknown) =>
  new ApiError(400, "validation_error", message, details);
export const invalidJson = () => new ApiError(400, "invalid_json", "Request body is not valid JSON");
export const unauthorised = (message = "Authentication required") =>
  new ApiError(401, "unauthorised", message);
export const forbidden = (message = "You do not have access to that resource") =>
  new ApiError(403, "forbidden", message);
export const notFound = (message = "Not found") => new ApiError(404, "not_found", message);
export const conflict = (message: string) => new ApiError(409, "conflict", message);
export const rateLimited = (message = "Too many requests") => new ApiError(429, "rate_limited", message);
export const upstreamError = (message: string) => new ApiError(502, "upstream_error", message);
export const upstreamTimeout = () => new ApiError(504, "upstream_timeout", "The agent service timed out");
export const serviceUnavailable = (message: string) =>
  new ApiError(503, "service_unavailable", message);
