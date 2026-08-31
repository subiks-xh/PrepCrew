import { describe, expect, it } from "vitest";
import { createSessionToken, verifySessionToken } from "@/lib/auth";
import { consume, resetRateLimiter } from "@/lib/ratelimit";
import { configIssues, loadConfig, resetConfigCache } from "@/lib/env";

describe("session tokens", () => {
  it("round-trips a user id", () => {
    const token = createSessionToken(42);
    expect(verifySessionToken(token)).toBe(42);
  });

  it("rejects a tampered user id", () => {
    const token = createSessionToken(42);
    const [, , expiry, sig] = token.split(".");
    const forged = `v1.43.${expiry}.${sig}`;
    expect(verifySessionToken(forged)).toBeNull();
  });

  it("rejects a tampered signature", () => {
    const token = createSessionToken(42);
    const parts = token.split(".");
    parts[3] = parts[3]!.slice(0, -2) + "aa";
    expect(verifySessionToken(parts.join("."))).toBeNull();
  });

  it("rejects an expired token", () => {
    const now = Date.now();
    const token = createSessionToken(7, now - 60_000);
    // Issued in the past, but the TTL is 30 days so it is still valid...
    expect(verifySessionToken(token, now)).toBe(7);
    // ...until we evaluate it after the expiry.
    const farFuture = now + 31 * 24 * 60 * 60 * 1000;
    expect(verifySessionToken(token, farFuture)).toBeNull();
  });

  it("rejects garbage", () => {
    expect(verifySessionToken(undefined)).toBeNull();
    expect(verifySessionToken("")).toBeNull();
    expect(verifySessionToken("v1.1.1")).toBeNull();
    expect(verifySessionToken("v2.1.99999999999999.abc")).toBeNull();
    expect(verifySessionToken("v1.notanumber.99999999999999.abc")).toBeNull();
  });
});

describe("rate limiter", () => {
  it("allows up to the limit and then blocks", () => {
    resetRateLimiter();
    const now = Date.now();
    const key = "drill:1.2.3.4";

    for (let i = 0; i < 20; i++) {
      expect(consume(key, now).allowed).toBe(true);
    }
    const blocked = consume(key, now);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSeconds).toBeGreaterThan(0);
  });

  it("scopes buckets per key", () => {
    resetRateLimiter();
    const now = Date.now();
    for (let i = 0; i < 20; i++) consume("drill:a", now);
    expect(consume("drill:a", now).allowed).toBe(false);
    expect(consume("interview:a", now).allowed).toBe(true);
  });

  it("releases the budget once the window slides past", () => {
    resetRateLimiter();
    const now = Date.now();
    for (let i = 0; i < 20; i++) consume("resume:z", now);
    expect(consume("resume:z", now).allowed).toBe(false);
    expect(consume("resume:z", now + 61_000).allowed).toBe(true);
  });

  it("reports the remaining budget", () => {
    resetRateLimiter();
    const now = Date.now();
    expect(consume("fresh:key", now).remaining).toBe(19);
  });
});

describe("config", () => {
  it("flags a missing Groq key and the default auth secret", () => {
    const saved = { key: process.env.GROQ_API_KEY, secret: process.env.AUTH_SECRET };
    try {
      delete process.env.GROQ_API_KEY;
      delete process.env.AUTH_SECRET;
      resetConfigCache();
      const issues = configIssues();
      expect(issues.some((i) => i.includes("GROQ_API_KEY"))).toBe(true);
      expect(issues.some((i) => i.includes("AUTH_SECRET"))).toBe(true);
    } finally {
      process.env.GROQ_API_KEY = saved.key;
      process.env.AUTH_SECRET = saved.secret;
      resetConfigCache();
    }
  });

  it("warns when the key does not look like a Groq key", () => {
    const saved = process.env.GROQ_API_KEY;
    try {
      process.env.GROQ_API_KEY = "sk-proj-not-a-groq-key";
      resetConfigCache();
      expect(configIssues().some((i) => i.includes("gsk_"))).toBe(true);
    } finally {
      process.env.GROQ_API_KEY = saved;
      resetConfigCache();
    }
  });

  it("defaults the models and base URL to Groq", () => {
    const cfg = loadConfig();
    expect(cfg.groqBaseUrl).toBe("https://api.groq.com");
    expect(cfg.model).toBe("llama-3.3-70b-versatile");
    expect(cfg.fastModel).toBe("llama-3.1-8b-instant");
  });
});
