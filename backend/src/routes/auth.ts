import { Router } from "express";
import { z } from "zod";
import { hashPassword, hashToken, refreshTokenTtlMs, signAccessToken, signRefreshToken, verifyPassword, verifyRefreshToken } from "../lib/auth.js";
import { asyncHandler } from "../lib/asyncHandler.js";
import { conflict, unauthorised } from "../lib/errors.js";
import { newId } from "../lib/ids.js";
import { requireAuth } from "../lib/httpErrors.js";
import { authLimiter } from "../lib/rateLimit.js";
import { parseBody } from "../lib/validate.js";
import { store } from "../db/store.js";

export const authRouter = Router();

const credentials = z.object({
  name: z.string().min(1).max(120),
  email: z.string().email().max(200).transform((value) => value.toLowerCase()),
  password: z.string().min(8).max(200),
  targetCompanies: z.array(z.string().min(1).max(120)).max(20).default([]),
});

const loginSchema = z.object({
  email: z.string().email().transform((value) => value.toLowerCase()),
  password: z.string().min(1).max(200),
});

const refreshSchema = z.object({ refreshToken: z.string().min(10) });

function publicUser(user: { id: string; email: string; name: string; targetCompanies: string[] }) {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    targetCompanies: user.targetCompanies ?? [],
  };
}

authRouter.post(
  "/register",
  authLimiter,
  asyncHandler(async (req, res) => {
    const input = parseBody(req, credentials);
    if (await store.findUserByEmail(input.email)) {
      throw conflict("An account with that email already exists");
    }
    const user = await store.createUser({
      id: newId(),
      email: input.email,
      name: input.name,
      passwordHash: await hashPassword(input.password),
      targetCompanies: input.targetCompanies,
    });

    const refresh = signRefreshToken(user.id);
    await store.createRefreshToken(
      user.id,
      hashToken(refresh),
      new Date(Date.now() + refreshTokenTtlMs())
    );

    res.status(201).json({
      user: publicUser(user),
      accessToken: signAccessToken({ sub: user.id, email: user.email }),
      refreshToken: refresh,
    });
  })
);

authRouter.post(
  "/login",
  authLimiter,
  asyncHandler(async (req, res) => {
    const input = parseBody(req, loginSchema);
    const user = await store.findUserByEmail(input.email);
    // Same message and same work whether or not the account exists, so the
    // endpoint cannot be used to enumerate registered emails.
    const passwordHash = user?.passwordHash ?? "$2b$12$invalidinvalidinvalidinvalidinvalidinvalidinvalidinvalidinv";
    const ok = await verifyPassword(input.password, passwordHash);
    if (!user || !ok) throw unauthorised("Incorrect email or password");

    const refresh = signRefreshToken(user.id);
    await store.createRefreshToken(
      user.id,
      hashToken(refresh),
      new Date(Date.now() + refreshTokenTtlMs())
    );

    res.json({
      user: publicUser(user),
      accessToken: signAccessToken({ sub: user.id, email: user.email }),
      refreshToken: refresh,
    });
  })
);

authRouter.post(
  "/refresh",
  asyncHandler(async (req, res) => {
    const { refreshToken } = parseBody(req, refreshSchema);
    const userId = verifyRefreshToken(refreshToken);
    const digest = hashToken(refreshToken);

    const row = await store.findRefreshToken(digest);
    if (!row || row.revokedAt || (row.expiresAt as Date) < new Date()) {
      throw unauthorised("Refresh token is no longer valid");
    }

    // Rotate: the presented token is retired, a fresh one is issued. A replayed
    // old token then fails, which is what makes theft detectable.
    await store.revokeRefreshToken(digest);
    const next = signRefreshToken(userId);
    await store.createRefreshToken(userId, hashToken(next), new Date(Date.now() + refreshTokenTtlMs()));

    const user = await store.findUserById(userId);
    if (!user) throw unauthorised();

    res.json({
      accessToken: signAccessToken({ sub: user.id, email: user.email }),
      refreshToken: next,
    });
  })
);

authRouter.post(
  "/logout",
  asyncHandler(async (req, res) => {
    const { refreshToken } = parseBody(req, refreshSchema);
    await store.revokeRefreshToken(hashToken(refreshToken)).catch(() => undefined);
    res.json({ ok: true });
  })
);

authRouter.get(
  "/me",
  asyncHandler(async (req, res) => {
    const authed = requireAuth(req);
    const user = await store.findUserById(authed.userId);
    if (!user) throw unauthorised();
    res.json({ user: publicUser(user) });
  })
);
