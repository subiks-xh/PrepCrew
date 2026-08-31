import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { weakAreas, quizSessions, interviewSessions, activityLog } from "@/db/schema";
import { eq, desc } from "drizzle-orm";

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const userId = searchParams.get("userId");

  if (!userId) {
    return NextResponse.json({ error: "userId required" }, { status: 400 });
  }

  const uid = parseInt(userId);

  const [weak, quizzes, interviews, activity] = await Promise.all([
    db.select().from(weakAreas).where(eq(weakAreas.userId, uid)).orderBy(desc(weakAreas.weaknessScore)),
    db.select().from(quizSessions).where(eq(quizSessions.userId, uid)).orderBy(desc(quizSessions.createdAt)),
    db.select().from(interviewSessions).where(eq(interviewSessions.userId, uid)).orderBy(desc(interviewSessions.createdAt)),
    db.select().from(activityLog).where(eq(activityLog.userId, uid)).orderBy(desc(activityLog.createdAt)).limit(20),
  ]);

  const completedQuizzes = quizzes.filter((q) => q.completed);
  const avgQuizScore = completedQuizzes.length
    ? completedQuizzes.reduce((sum, q) => sum + (q.score ?? 0), 0) / completedQuizzes.length
    : 0;

  const completedInterviews = interviews.filter((i) => i.completed);
  const avgInterviewScore = completedInterviews.length
    ? completedInterviews.reduce((sum, i) => sum + (i.overallScore ?? 0), 0) / completedInterviews.length
    : 0;

  // Build quiz score trend (last 10 sessions)
  const scoreTrend = completedQuizzes.slice(0, 10).reverse().map((q, idx) => ({
    session: idx + 1,
    score: Math.round((q.score ?? 0) * 100),
    topic: q.topic,
    date: q.completedAt,
  }));

  // Weak area radar data (top 6)
  const radarData = weak.slice(0, 6).map((w) => ({
    topic: w.subtopic.length > 20 ? w.subtopic.substring(0, 18) + ".." : w.subtopic,
    fullTopic: w.subtopic,
    weakness: Math.round((w.weaknessScore ?? 0) * 100),
    attempts: w.attemptCount,
  }));

  return NextResponse.json({
    stats: {
      totalQuizzes: quizzes.length,
      completedQuizzes: completedQuizzes.length,
      avgQuizScore: Math.round(avgQuizScore * 100),
      totalInterviews: interviews.length,
      completedInterviews: completedInterviews.length,
      avgInterviewScore: Math.round(avgInterviewScore * 10) / 10,
      weakAreasCount: weak.length,
      topWeakArea: weak[0]?.subtopic ?? "None yet",
    },
    scoreTrend,
    radarData,
    topWeakAreas: weak.slice(0, 5),
    recentActivity: activity,
    recentInterviews: interviews.slice(0, 3),
  });
}
