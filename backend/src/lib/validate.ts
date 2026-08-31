/** zod validation applied to every endpoint. */
import type { Request } from "express";
import type { ZodType } from "zod";
import { badRequest } from "./errors.js";

export function parseBody<T>(req: Request, schema: ZodType<T>): T {
  const result = schema.safeParse(req.body);
  if (!result.success) {
    throw badRequest("Request validation failed", flatten(result.error.issues));
  }
  return result.data;
}

export function parseQuery<T>(req: Request, schema: ZodType<T>): T {
  const result = schema.safeParse(req.query);
  if (!result.success) {
    throw badRequest("Query validation failed", flatten(result.error.issues));
  }
  return result.data;
}

function flatten(issues: Array<{ path: readonly PropertyKey[]; message: string }>) {
  return issues.slice(0, 20).map((issue) => ({
    field: issue.path.map((part) => String(part)).join(".") || "(root)",
    message: issue.message,
  }));
}
