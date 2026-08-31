/** JWT access + refresh, bcrypt password hashing. */
import bcrypt from "bcrypt";
import jwt from "jsonwebtoken";
import { createHash } from "node:crypto";
import { config } from "../config.js";
import { unauthorised } from "./errors.js";

export interface AccessPayload {
  sub: string;
  email: string;
}

export function hashPassword(plain: string): Promise<string> {
  return bcrypt.hash(plain, config().bcryptRounds);
}

export function verifyPassword(plain: string, hash: string): Promise<boolean> {
  return bcrypt.compare(plain, hash);
}

export function signAccessToken(payload: AccessPayload): string {
  const { accessSecret, accessTtlSeconds } = config().jwt;
  return jwt.sign(payload, accessSecret, { expiresIn: accessTtlSeconds });
}

export function signRefreshToken(userId: string): string {
  const { refreshSecret, refreshTtlSeconds } = config().jwt;
  return jwt.sign({ sub: userId, typ: "refresh" }, refreshSecret, {
    expiresIn: refreshTtlSeconds,
  });
}

export function verifyAccessToken(token: string): AccessPayload {
  try {
    const decoded = jwt.verify(token, config().jwt.accessSecret) as jwt.JwtPayload;
    if (typeof decoded.sub !== "string" || typeof decoded.email !== "string") {
      throw new Error("malformed claims");
    }
    return { sub: decoded.sub, email: decoded.email };
  } catch {
    throw unauthorised("Access token is invalid or expired");
  }
}

export function verifyRefreshToken(token: string): string {
  try {
    const decoded = jwt.verify(token, config().jwt.refreshSecret) as jwt.JwtPayload;
    if (decoded.typ !== "refresh" || typeof decoded.sub !== "string") {
      throw new Error("not a refresh token");
    }
    return decoded.sub;
  } catch {
    throw unauthorised("Refresh token is invalid or expired");
  }
}

/**
 * Refresh tokens are stored only as a SHA-256 digest.
 *
 * A database leak then does not hand an attacker working tokens, and lookup is
 * still a single indexed equality check.
 */
export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function refreshTokenTtlMs(): number {
  return config().jwt.refreshTtlSeconds * 1000;
}
