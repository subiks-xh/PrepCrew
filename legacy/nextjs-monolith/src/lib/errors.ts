/**
 * Application error type + a route wrapper that guarantees every handler
 * returns the same JSON error shape and never leaks a stack trace.
 */

import { NextResponse, type NextRequest } from "next/server";
import { ZodError } from "zod";
import { logger } from "./logger";

export class AppError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;

  constructor(status: number, message: string, code = "error", details?: unknown) {
    super(message);
    this.name = "AppError";
    this.status = status;
    this.code = code;
    this.details = details;
  }

  static badRequest(message: string, details?: unknown) {
    return new AppError(400, message, "bad_request", details);
  }
  static unauthorized(message = "You must be signed in") {
    return new AppError(401, message, "unauthorized");
  }
  static notFound(message = "Not found") {
    return new AppError(404, message, "not_found");
  }
  static tooManyRequests(message = "Slow down — too many requests") {
    return new AppError(429, message, "rate_limited");
  }
  static serviceUnavailable(message: string) {
    return new AppError(503, message, "service_unavailable");
  }
  static upstream(message: string) {
    return new AppError(502, message, "upstream_error");
  }
}

export interface ApiErrorBody {
  error: { message: string; code: string; details?: unknown };
}

export function errorResponse(status: number, message: string, code: string, details?: unknown) {
  return NextResponse.json({ error: { message, code, details } } satisfies ApiErrorBody, {
    status,
  });
}

export function toErrorResponse(err: unknown) {
  if (err instanceof AppError) {
    return errorResponse(err.status, err.message, err.code, err.details);
  }

  if (err instanceof ZodError) {
    return errorResponse(400, "Invalid request body", "validation_error", err.issues);
  }

  // SyntaxError from `await req.json()` on a malformed body.
  if (err instanceof SyntaxError) {
    return errorResponse(400, "Request body must be valid JSON", "invalid_json");
  }

  const message = err instanceof Error ? err.message : "Unexpected server error";
  logger.error("Unhandled route error", { error: message, stack: err instanceof Error ? err.stack : undefined });
  return errorResponse(500, "Internal server error", "internal_error");
}

export type RouteHandler = (req: NextRequest, ctx?: unknown) => Promise<Response> | Response;

/**
 * Wraps a route handler: converts thrown errors into a consistent JSON body
 * and logs 5xx responses.
 *
 * Overloaded so handlers that need no route context can be called (and tested)
 * with just the request.
 */
export function route(handler: (req: NextRequest) => Promise<Response> | Response): (req: NextRequest) => Promise<Response>;
export function route<T>(
  handler: (req: NextRequest, ctx: T) => Promise<Response> | Response
): (req: NextRequest, ctx: T) => Promise<Response>;
export function route(handler: (req: NextRequest, ctx: never) => Promise<Response> | Response) {
  return async (req: NextRequest, ctx: never) => {
    const started = Date.now();
    try {
      const res = await handler(req, ctx);
      logger.debug("request", {
        method: req.method,
        path: new URL(req.url).pathname,
        status: res.status,
        ms: Date.now() - started,
      });
      return res;
    } catch (err) {
      const res = toErrorResponse(err);
      logger.warn("request_failed", {
        method: req.method,
        path: new URL(req.url).pathname,
        status: res.status,
        ms: Date.now() - started,
      });
      return res;
    }
  };
}
