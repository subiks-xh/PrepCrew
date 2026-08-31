import { NextRequest, NextResponse } from "next/server";
import { route } from "@/lib/errors";
import { requireUser } from "@/lib/auth";
import { assertRateLimit } from "@/lib/ratelimit";
import { listReviews, reviewResume } from "@/lib/agents/resume";
import { resumeReviewSchema, userIdQuerySchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

/** Resume Reviewer: score a resume against a company / JD. */
export const POST = route(async (req: NextRequest) => {
  assertRateLimit(req, "resume");
  const user = await requireUser();
  const input = resumeReviewSchema.parse(await req.json());

  const result = await reviewResume({
    userId: user.id,
    targetCompany: input.targetCompany,
    jobDescription: input.jobDescription,
    resumeText: input.resumeText,
  });

  return NextResponse.json(result, { status: 201 });
});

/** Past reviews for the signed-in user. */
export const GET = route(async (req: NextRequest) => {
  const user = await requireUser();
  const { limit } = userIdQuerySchema.parse(Object.fromEntries(new URL(req.url).searchParams));
  return NextResponse.json({ reviews: await listReviews(user.id, limit) });
});
