import { NextRequest, NextResponse } from "next/server";
import { AppError, route } from "@/lib/errors";
import { requireUser } from "@/lib/auth";
import { gradeSession } from "@/lib/agents/drill";
import { getStore } from "@/lib/store";
import { drillSubmitSchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

/**
 * Grade a drill session and persist the score.
 *
 * Grading is done here against the stored questions, never from anything the
 * client claims about correctness.
 */
export const POST = route(async (req: NextRequest) => {
  const user = await requireUser();
  const { sessionId, answers } = drillSubmitSchema.parse(await req.json());

  const store = getStore();
  const session = await store.getQuizSession(sessionId);
  if (!session) throw AppError.notFound("Quiz session not found");
  if (session.userId !== user.id) throw AppError.unauthorized("This session does not belong to you.");
  if (session.completed) throw AppError.badRequest("This session has already been submitted.");

  const graded = gradeSession(session, answers);

  await store.completeQuizSession({ id: sessionId, answers: graded.answers, score: graded.score });
  await store.logActivity({
    userId: user.id,
    activityType: "drill_completed",
    description: `Scored ${graded.correct}/${graded.total} on ${session.topic}`,
    metadata: { sessionId, score: graded.score, topic: session.topic },
  });

  return NextResponse.json({
    sessionId,
    score: graded.score,
    correct: graded.correct,
    total: graded.total,
    results: graded.results,
  });
});
