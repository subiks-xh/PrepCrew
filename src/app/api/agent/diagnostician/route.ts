import { NextRequest, NextResponse } from "next/server";
import { route, AppError } from "@/lib/errors";
import { requireUser } from "@/lib/auth";
import { assertRateLimit } from "@/lib/ratelimit";
import { diagnose } from "@/lib/agents/diagnostician";
import { gradeSession } from "@/lib/agents/drill";
import type { GradedAnswer } from "@/lib/agents/types";
import { getStore } from "@/lib/store";
import { diagnosticianSchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

/**
 * Diagnostician: fold a completed drill into the user's weak-area profile and
 * return a written diagnosis.
 *
 * Passing `sessionId` is preferred — the answers are then re-derived from the
 * stored session rather than trusted from the client.
 */
export const POST = route(async (req: NextRequest) => {
  assertRateLimit(req, "diagnostician");
  const user = await requireUser();
  const input = diagnosticianSchema.parse(await req.json());

  let answers: GradedAnswer[];

  if (input.sessionId) {
    const store = getStore();
    const session = await store.getQuizSession(input.sessionId);
    if (!session) throw AppError.notFound("Quiz session not found");
    if (session.userId !== user.id) throw AppError.unauthorized("This session does not belong to you.");
    answers = gradeSession(session).results;
  } else {
    answers = (input.answers ?? []).map((a) => ({ ...a, explanation: "" }));
  }

  if (answers.length === 0) {
    throw AppError.badRequest("No answers to diagnose.");
  }

  const result = await diagnose({ userId: user.id, answers });
  return NextResponse.json(result);
});
