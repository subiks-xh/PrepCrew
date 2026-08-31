/**
 * Rate limiting for LLM-backed endpoints.
 *
 * Groq's free tier is roughly 30 requests/minute, so an unthrottled client can
 * exhaust the quota for every user. Limits are per authenticated user, keyed so
 * an anonymous flood cannot share one bucket with a signed-in user.
 */
import { ipKeyGenerator, rateLimit, type Options } from "express-rate-limit";
import type { Request } from "express";
import { config } from "../config.js";
import { logger } from "./logger.js";

const keyByUser = (req: Request): string => {
  const auth = req.headers.authorization;
  if (auth?.startsWith("Bearer ")) return `user:${auth.slice(7, 40)}`;
  // The library's own helper collapses IPv6 addresses to their subnet. Using a
  // hand-rolled normalisation instead trips its IPv6 validation, and an
  // unkeyable request would bypass the limiter entirely.
  return `ip:${ipKeyGenerator(req.ip ?? "unknown")}`;
};

function build(options: Partial<Options>) {
  return rateLimit({
    windowMs: config().rateLimit.windowMs,
    limit: config().rateLimit.maxLlm,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    keyGenerator: keyByUser,
    handler: (_req, res) => {
      logger.warn("rate_limit.hit");
      res.status(429).json({
        error: { message: "Too many requests. Please wait a moment.", code: "rate_limited" },
      });
    },
    skip: () => !config().rateLimit.enabled,
    ...options,
  });
}

/** One bucket per agent scope, matching the legacy API's behaviour. */
export const llmLimiter = build({});
export const authLimiter = build({ limit: 20 });
export const uploadLimiter = build({ limit: 10 });
