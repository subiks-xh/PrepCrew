import { NextRequest, NextResponse } from "next/server";
import { route } from "@/lib/errors";
import { requireUser } from "@/lib/auth";
import { assertRateLimit } from "@/lib/ratelimit";
import { generateDrill } from "@/lib/agents/drill";
import { drillSchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

/**
 * Drill Sergeant: generate a targeted practice session.
 * Omit `topic` and the agent picks the user's weakest area from shared memory.
 */
export const POST = route(async (req: NextRequest) => {
  assertRateLimit(req, "drill");
  const user = await requireUser();
  const input = drillSchema.parse(await req.json());

  const result = await generateDrill({ userId: user.id, topic: input.topic, count: input.count });

  return NextResponse.json(
    {
      sessionId: result.sessionId,
      topic: result.target.topic,
      subtopic: result.target.subtopic,
      difficulty: result.target.difficulty,
      autoSelected: result.target.autoSelected,
      questions: result.questions,
      message: result.message,
    },
    { status: 201 }
  );
});
