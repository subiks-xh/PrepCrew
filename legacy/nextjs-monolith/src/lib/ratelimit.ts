/**
 * Sliding-window rate limiter for the LLM endpoints.
 *
 * Groq's free tier is roughly 30 requests/minute, so an unthrottled client can
 * burn the whole budget in seconds and take the product down for everyone.
 * This is per-instance in memory: fine for a single container or a demo, and
 * for multi-instance deployments swap in Redis behind the same interface.
 */

import { NextRequest } from "next/server";
import { config } from "@/lib/env";
import { AppError } from "@/lib/errors";

interface Bucket {
  hits: number[];
}

const buckets = new Map<string, Bucket>();
let lastSweep = Date.now();

function sweep(now: number, windowMs: number) {
  if (now - lastSweep < windowMs) return;
  lastSweep = now;
  for (const [key, bucket] of buckets) {
    bucket.hits = bucket.hits.filter((t) => now - t < windowMs);
    if (bucket.hits.length === 0) buckets.delete(key);
  }
}

/** Best-effort client identity. Honours the first value of proxy headers. */
export function clientKey(req: NextRequest): string {
  const forwarded = req.headers.get("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0]!.trim();
  return req.headers.get("x-real-ip") ?? "unknown";
}

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  limit: number;
  retryAfterSeconds: number;
}

export function consume(key: string, now = Date.now()): RateLimitResult {
  const cfg = config();
  const windowMs = cfg.rateLimitWindowMs;

  if (!cfg.rateLimitEnabled) {
    return { allowed: true, remaining: Number.POSITIVE_INFINITY, limit: 0, retryAfterSeconds: 0 };
  }

  sweep(now, windowMs);

  const bucket = buckets.get(key) ?? { hits: [] };
  bucket.hits = bucket.hits.filter((t) => now - t < windowMs);

  if (bucket.hits.length >= cfg.rateLimitMax) {
    buckets.set(key, bucket);
    const oldest = bucket.hits[0] ?? now;
    return {
      allowed: false,
      remaining: 0,
      limit: cfg.rateLimitMax,
      retryAfterSeconds: Math.max(1, Math.ceil((oldest + windowMs - now) / 1000)),
    };
  }

  bucket.hits.push(now);
  buckets.set(key, bucket);

  return {
    allowed: true,
    remaining: cfg.rateLimitMax - bucket.hits.length,
    limit: cfg.rateLimitMax,
    retryAfterSeconds: 0,
  };
}

/**
 * Consume one unit for `req` on `scope`, throwing 429 (with a Retry-After
 * hint) when the budget is exhausted.
 */
export function assertRateLimit(req: NextRequest, scope: string): RateLimitResult {
  const result = consume(`${scope}:${clientKey(req)}`);
  if (!result.allowed) {
    throw AppError.tooManyRequests(
      `Too many requests. Try again in ${result.retryAfterSeconds}s.`
    );
  }
  return result;
}

/** Test hook. */
export function resetRateLimiter(): void {
  buckets.clear();
  lastSweep = Date.now();
}
