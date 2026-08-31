/**
 * Signed, stateless session cookies.
 *
 * PrepCrew has no password login — a user is identified by the email they
 * signed up with — but every agent endpoint still needs to know *who* is
 * calling, otherwise any visitor could read another student's weak-area
 * profile by changing an id in the request body. The cookie below is HMAC
 * signed, so the server can trust the id without a session table.
 */

import { createHmac, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { config } from "@/lib/env";
import { AppError } from "@/lib/errors";
import { getStore } from "@/lib/store";
import type { UserRecord } from "@/lib/store/types";
import { logger } from "./logger";

export const SESSION_COOKIE = "prepcrew_session";
const TOKEN_VERSION = "v1";

function base64url(input: string | Buffer): string {
  return Buffer.from(input).toString("base64url");
}

function sign(payload: string, secret: string): string {
  return createHmac("sha256", secret).update(payload).digest("base64url");
}

export function createSessionToken(userId: number, now = Date.now()): string {
  const cfg = config();
  const expiresAt = now + cfg.sessionTtlSeconds * 1000;
  const payload = `${TOKEN_VERSION}.${userId}.${expiresAt}`;
  return `${payload}.${sign(payload, cfg.authSecret)}`;
}

/** Returns the user id when the token is valid and unexpired, else `null`. */
export function verifySessionToken(token: string | undefined | null, now = Date.now()): number | null {
  if (!token) return null;

  const parts = token.split(".");
  if (parts.length !== 4) return null;
  const [version, rawId, rawExpiry, signature] = parts;
  if (version !== TOKEN_VERSION) return null;

  const expected = sign(`${version}.${rawId}.${rawExpiry}`, config().authSecret);
  const given = Buffer.from(signature);
  const want = Buffer.from(expected);
  if (given.length !== want.length || !timingSafeEqual(given, want)) return null;

  const userId = Number.parseInt(rawId, 10);
  const expiresAt = Number.parseInt(rawExpiry, 10);
  if (!Number.isInteger(userId) || userId <= 0) return null;
  if (!Number.isFinite(expiresAt) || expiresAt <= now) return null;

  return userId;
}

export function sessionCookieOptions() {
  const cfg = config();
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: cfg.isProduction,
    path: "/",
    maxAge: cfg.sessionTtlSeconds,
  };
}

/** Attach the session cookie to a response. */
export function withSessionCookie(res: NextResponse, token: string): NextResponse {
  res.cookies.set(SESSION_COOKIE, token, sessionCookieOptions());
  return res;
}

/** Read the signed session cookie off an incoming request. */
export async function readSessionUserId(): Promise<number | null> {
  const store = await cookies();
  return verifySessionToken(store.get(SESSION_COOKIE)?.value);
}

/**
 * Resolve the caller. Throws 401 when there is no valid session, and 401 when
 * the session points at a user that no longer exists.
 */
export async function requireUser(): Promise<UserRecord> {
  const userId = await readSessionUserId();
  if (!userId) throw AppError.unauthorized("You are not signed in. Please start again from the home page.");

  const user = await getStore().getUser(userId);
  if (!user) {
    logger.warn("Session referenced a missing user", { userId });
    throw AppError.unauthorized("Your session is no longer valid. Please sign in again.");
  }
  return user;
}

/** Public shape sent to the browser — never includes anything sensitive. */
export function publicUser(user: UserRecord) {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    targetCompanies: user.targetCompanies,
    createdAt: user.createdAt,
  };
}
