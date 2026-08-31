import { NextRequest, NextResponse } from "next/server";
import { route } from "@/lib/errors";
import { createSessionToken, publicUser, withSessionCookie } from "@/lib/auth";
import { getStore } from "@/lib/store";
import { signupSchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

/**
 * Create (or refresh) a profile and issue a signed session cookie.
 *
 * PrepCrew is a demo product with no password store: the email identifies the
 * student, and the signed cookie is what actually authorises later requests.
 */
export const POST = route(async (req: NextRequest) => {
  const parsed = signupSchema.parse(await req.json());

  const user = await getStore().upsertUser({
    name: parsed.name,
    email: parsed.email.toLowerCase(),
    targetCompanies: parsed.targetCompanies,
  });

  return withSessionCookie(NextResponse.json({ user: publicUser(user) }), createSessionToken(user.id));
});
