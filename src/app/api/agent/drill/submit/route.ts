import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { quizSessions } from "@/db/schema";
import { eq } from "drizzle-orm";

export async function POST(req: NextRequest) {
  const { sessionId, answers } = await req.json();

  if (!sessionId || !answers) {
    return NextResponse.json({ error: "sessionId and answers required" }, { status: 400 });
  }

  const sessions = await db.select().from(quizSessions).where(eq(quizSessions.id, sessionId)).limit(1);
  if (!sessions.length) {
    return NextResponse.json({ error: "Session not found" }, { status: 404 });
  }

  const session = sessions[0];
  const questions = session.questions as Array<{
    question: string;
    options: string[];
    correct: string;
    explanation: string;
    topic: string;
    subtopic: string;
  }>;

  let correct = 0;
  const results = questions.map((q, i) => {
    const isCorrect = answers[i] === q.correct;
    if (isCorrect) correct++;
    return {
      question: q.question,
      topic: q.topic,
      subtopic: q.subtopic,
      userAnswer: answers[i] ?? "Not answered",
      correctAnswer: q.correct,
      explanation: q.explanation,
      isCorrect,
    };
  });

  const score = correct / questions.length;

  await db
    .update(quizSessions)
    .set({ answers, score, completed: true, completedAt: new Date() })
    .where(eq(quizSessions.id, sessionId));

  return NextResponse.json({ score, correct, total: questions.length, results });
}
