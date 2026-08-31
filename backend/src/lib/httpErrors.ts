import type { Request } from "express";
import { ApiError, unauthorised } from "./errors.js";
import { verifyAccessToken } from "./auth.js";

export interface AuthedRequest extends Request {
  userId: string;
  userEmail: string;
}

/** Identity always comes from the token, never from the request body. */
export function requireAuth(req: Request): AuthedRequest {
  const header = req.headers.authorization;
  if (!header?.startsWith("Bearer ")) throw unauthorised();
  const payload = verifyAccessToken(header.slice(7));
  return Object.assign(req, { userId: payload.sub, userEmail: payload.email }) as AuthedRequest;
}

export function isApiError(error: unknown): error is ApiError {
  return error instanceof ApiError;
}
