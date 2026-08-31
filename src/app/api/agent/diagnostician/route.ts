import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { weakAreas, activityLog } from "@/db/schema";
import { eq, and } from "drizzle-orm";
import { getOpenAIClient, MODEL } from "@/lib/openai";

interface QuizAnswer {
  question: string;
  topic: string;
  subtopic: string;
  userAnswer: string;
  correctAnswer: string;
  isCorrect: boolean;
}

export async function POST(req: NextRequest) {
  const { userId, answers }: { userId: number; answers: QuizAnswer[] } = await req.json();

  if (!userId || !answers?.length) {
    return NextResponse.json({ error: "userId and answers required" }, { status: 400 });
  }

  // Group answers by subtopic and update weakness scores
  const subtopicMap: Record<string, { correct: number; total: number; topic: string }> = {};

  for (const ans of answers) {
    const key = ans.subtopic;
    if (!subtopicMap[key]) {
      subtopicMap[key] = { correct: 0, total: 0, topic: ans.topic };
    }
    subtopicMap[key].total++;
    if (ans.isCorrect) subtopicMap[key].correct++;
  }

  const updatedAreas: Array<{ subtopic: string; topic: string; weaknessScore: number }> = [];

  for (const [subtopic, stats] of Object.entries(subtopicMap)) {
    const existing = await db
      .select()
      .from(weakAreas)
      .where(and(eq(weakAreas.userId, userId), eq(weakAreas.subtopic, subtopic)))
      .limit(1);

    const accuracy = stats.correct / stats.total;

    if (existing.length > 0) {
      const prev = existing[0];
      const newAttemptCount = (prev.attemptCount ?? 0) + stats.total;
      const newCorrectCount = (prev.correctCount ?? 0) + stats.correct;
      // Exponential moving average for weakness: higher = weaker
      const newWeakness = Math.min(
        1,
        Math.max(0, (prev.weaknessScore ?? 0.5) * 0.6 + (1 - accuracy) * 0.4)
      );

      await db
        .update(weakAreas)
        .set({
          attemptCount: newAttemptCount,
          correctCount: newCorrectCount,
          weaknessScore: newWeakness,
          lastUpdated: new Date(),
        })
        .where(eq(weakAreas.id, prev.id));

      updatedAreas.push({ subtopic, topic: stats.topic, weaknessScore: newWeakness });
    } else {
      const initWeakness = 1 - accuracy;
      await db.insert(weakAreas).values({
        userId,
        topic: stats.topic,
        subtopic,
        attemptCount: stats.total,
        correctCount: stats.correct,
        weaknessScore: initWeakness,
        lastUpdated: new Date(),
      });
      updatedAreas.push({ subtopic, topic: stats.topic, weaknessScore: initWeakness });
    }
  }

  // Get all weak areas for this user to build context
  const allWeak = await db
    .select()
    .from(weakAreas)
    .where(eq(weakAreas.userId, userId))
    .orderBy(weakAreas.weaknessScore);

  // Run LLM analysis
  const openai = getOpenAIClient();
  const weakSummary = allWeak
    .slice(-10)
    .map((w) => `${w.subtopic} (topic: ${w.topic}, weakness: ${((w.weaknessScore ?? 0) * 100).toFixed(0)}%)`)
    .join("\n");

  const completion = await openai.chat.completions.create({
    model: MODEL,
    messages: [
      {
        role: "system",
        content: `You are the Diagnostician agent in PrepCrew — a placement prep system. 
Your job: analyze a student's quiz performance and give a sharp, actionable diagnosis.
Be specific, empathetic but honest. Use bullet points. Max 200 words.
Format your response with:
1. KEY WEAKNESSES (top 2-3 areas needing immediate attention)
2. WHAT'S IMPROVING (positive reinforcement)  
3. RECOMMENDED FOCUS (1 specific next action)`,
      },
      {
        role: "user",
        content: `Student just completed a quiz. Here are their weak areas (from weakest to strongest):
${weakSummary}

Recent quiz session: ${answers.filter((a) => !a.isCorrect).length} wrong out of ${answers.length} questions.
Wrong topics: ${[...new Set(answers.filter((a) => !a.isCorrect).map((a) => a.subtopic))].join(", ") || "None — great session!"}

Give your diagnostic report.`,
      },
    ],
    temperature: 0.7,
    max_tokens: 350,
  });

  const diagnosis = completion.choices[0]?.message?.content ?? "";

  // Log activity
  await db.insert(activityLog).values({
    userId,
    activityType: "diagnostician_analysis",
    description: `Diagnostician analyzed ${answers.length} quiz answers`,
    metadata: { weakAreasCount: allWeak.length, sessionScore: answers.filter((a) => a.isCorrect).length / answers.length },
  });

  return NextResponse.json({
    diagnosis,
    updatedAreas,
    topWeakAreas: allWeak
      .sort((a, b) => (b.weaknessScore ?? 0) - (a.weaknessScore ?? 0))
      .slice(0, 5)
      .map((w) => ({
        topic: w.topic,
        subtopic: w.subtopic,
        weaknessScore: w.weaknessScore,
        attemptCount: w.attemptCount,
        correctCount: w.correctCount,
      })),
  });
}
