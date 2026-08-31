import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { weakAreas, quizSessions, activityLog } from "@/db/schema";
import { eq, desc } from "drizzle-orm";
import { getOpenAIClient, MODEL } from "@/lib/openai";

export interface DrillQuestion {
  question: string;
  options: string[];
  correct: string;
  explanation: string;
  topic: string;
  subtopic: string;
  difficulty: "easy" | "medium" | "hard";
}

export async function POST(req: NextRequest) {
  const { userId, topic, count = 5 } = await req.json();

  if (!userId) {
    return NextResponse.json({ error: "userId required" }, { status: 400 });
  }

  const openai = getOpenAIClient();

  let targetTopic = topic;
  let targetSubtopic = "";
  let difficultyHint = "medium";

  // If no topic specified, pick the weakest area automatically
  if (!targetTopic) {
    const topWeak = await db
      .select()
      .from(weakAreas)
      .where(eq(weakAreas.userId, userId))
      .orderBy(desc(weakAreas.weaknessScore))
      .limit(1);

    if (topWeak.length > 0) {
      targetTopic = topWeak[0].topic;
      targetSubtopic = topWeak[0].subtopic;
      const weakness = topWeak[0].weaknessScore ?? 0.5;
      // Adjust difficulty based on weakness score
      difficultyHint = weakness > 0.7 ? "easy" : weakness > 0.4 ? "medium" : "hard";
    } else {
      targetTopic = "Data Structures & Algorithms";
    }
  }

  const completion = await openai.chat.completions.create({
    model: MODEL,
    messages: [
      {
        role: "system",
        content: `You are the Drill Sergeant agent in PrepCrew. Generate targeted practice questions for placement prep.
Return a valid JSON array of exactly ${count} questions. Each question must have:
{
  "question": "...",
  "options": ["A. ...", "B. ...", "C. ...", "D. ..."],
  "correct": "A. ...",
  "explanation": "Brief explanation of why this is correct",
  "topic": "...",
  "subtopic": "specific subtopic",
  "difficulty": "easy"|"medium"|"hard"
}
Make questions practical, placement-style (MCQ format). Focus on what companies actually ask.`,
      },
      {
        role: "user",
        content: `Generate ${count} ${difficultyHint}-level questions on: ${targetTopic}${targetSubtopic ? ` → specifically ${targetSubtopic}` : ""}
Focus on placement exam patterns (Cognizant, Zoho, TCS, Infosys style).
Return ONLY the JSON array, no markdown.`,
      },
    ],
    temperature: 0.8,
    max_tokens: 2000,
    response_format: { type: "json_object" },
  });

  let questions: DrillQuestion[] = [];
  try {
    const raw = completion.choices[0]?.message?.content ?? "{}";
    const parsed = JSON.parse(raw);
    // Handle both {questions: [...]} and direct array
    questions = Array.isArray(parsed) ? parsed : parsed.questions ?? parsed.items ?? [];
  } catch {
    return NextResponse.json({ error: "Failed to parse questions from AI" }, { status: 500 });
  }

  // Save session to DB
  const [session] = await db
    .insert(quizSessions)
    .values({
      userId,
      topic: targetTopic,
      questions,
      completed: false,
    })
    .returning();

  // Log activity
  await db.insert(activityLog).values({
    userId,
    activityType: "drill_generated",
    description: `Drill Sergeant generated ${count} questions on ${targetTopic}`,
    metadata: { topic: targetTopic, subtopic: targetSubtopic, difficulty: difficultyHint },
  });

  return NextResponse.json({
    sessionId: session.id,
    topic: targetTopic,
    subtopic: targetSubtopic,
    difficulty: difficultyHint,
    questions,
    message: `Drill Sergeant is targeting your weak area: ${targetSubtopic || targetTopic}. ${
      difficultyHint === "easy"
        ? "Starting with easier questions to build confidence."
        : difficultyHint === "hard"
        ? "You've improved — pushing you with harder questions now."
        : "Medium difficulty — good challenge level."
    }`,
  });
}
