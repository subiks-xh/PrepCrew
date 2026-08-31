import { NextResponse } from "next/server";
import { route } from "@/lib/errors";
import { publicUser, readSessionUserId } from "@/lib/auth";
import { getStore } from "@/lib/store";

export const dynamic = "force-dynamic";

/** Returns the signed-in user, or `{ user: null }` — never a 401, so the UI
 *  can render the landing page without special-casing an error. */
export const GET = route(async () => {
  const userId = await readSessionUserId();
  if (!userId) return NextResponse.json({ user: null });

  const user = await getStore().getUser(userId);
  return NextResponse.json({ user: user ? publicUser(user) : null });
});
