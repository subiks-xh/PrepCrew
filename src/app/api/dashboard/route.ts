import { NextResponse } from "next/server";
import { route } from "@/lib/errors";
import { requireUser } from "@/lib/auth";
import { buildDashboard } from "@/lib/dashboard";

export const dynamic = "force-dynamic";

/**
 * Everything the dashboard renders. The caller is taken from the signed
 * session cookie, so one student cannot read another's progress.
 */
export const GET = route(async () => {
  const user = await requireUser();
  return NextResponse.json(await buildDashboard(user.id));
});
