import { NextRequest, NextResponse } from "next/server";
import { route } from "@/lib/errors";
import { requireUser } from "@/lib/auth";
import { assertRateLimit } from "@/lib/ratelimit";
import { continueInterview, listInterviews, startInterview } from "@/lib/agents/interviewer";
import { interviewContinueSchema, interviewStartSchema, userIdQuerySchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

/** Interviewer: begin a mock interview round. */
export const POST = route(async (req: NextRequest) => {
  assertRateLimit(req, "interview");
  const user = await requireUser();
  const input = interviewStartSchema.parse(await req.json());

  const result = await startInterview({
    userId: user.id,
    targetCompany: input.targetCompany,
    interviewType: input.interviewType,
  });

  return NextResponse.json(
    {
      sessionId: result.sessionId,
      message: result.message,
      targetCompany: result.targetCompany,
      interviewType: result.interviewType,
    },
    { status: 201 }
  );
});

/** Interviewer: send an answer, or end the round and get structured feedback. */
export const PUT = route(async (req: NextRequest) => {
  assertRateLimit(req, "interview");
  const user = await requireUser();
  const input = interviewContinueSchema.parse(await req.json());

  const result = await continueInterview({
    sessionId: input.sessionId,
    userId: user.id,
    userMessage: input.userMessage,
    endInterview: input.endInterview,
  });

  return NextResponse.json(result);
});

/** Interview history for the signed-in user. */
export const GET = route(async (req: NextRequest) => {
  const user = await requireUser();
  const { limit } = userIdQuerySchema.parse(Object.fromEntries(new URL(req.url).searchParams));
  return NextResponse.json({ interviews: await listInterviews(user.id, limit) });
});
