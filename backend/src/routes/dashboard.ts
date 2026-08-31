import { Router } from "express";
import { asyncHandler } from "../lib/asyncHandler.js";
import { store } from "../db/store.js";
import { requireAuth } from "../lib/httpErrors.js";

export const dashboardRouter = Router();

const DAY_MS = 86_400_000;

function percentage(value: number | null | undefined, digits = 1): number {
  const factor = 10 ** digits;
  return Math.round((value ?? 0) * 100 * factor) / factor;
}

function streakDays(dates: Date[]): number {
  if (!dates.length) return 0;
  const days = [...new Set(dates.map((d) => new Date(d).toISOString().slice(0, 10)))].sort().reverse();
  const today = new Date().toISOString().slice(0, 10);
  if (days[0] !== today && days[0] !== new Date(Date.now() - DAY_MS).toISOString().slice(0, 10)) return 0;
  let streak = 1;
  for (let i = 1; i < days.length; i++) {
    const previous = new Date(days[i - 1]!).getTime();
    const current = new Date(days[i]!).getTime();
    if (previous - current !== DAY_MS) break;
    streak++;
  }
  return streak;
}

dashboardRouter.get(
  "/",
  asyncHandler(async (req, res) => {
    const { userId } = requireAuth(req);

    const [
      quizCounts,
      avgQuiz,
      interviewCounts,
      avgInterview,
      weakAreas,
      sessions,
      resumeCount,
      bestAts,
      interviews,
    ] = await Promise.all([
      store.countQuizSessions(userId),
      store.averageQuizScore(userId),
      store.countInterviews(userId),
      store.averageInterviewScore(userId),
      store.weakAreas(userId, 6),
      store.completedSessions(userId, 15),
      store.countResumeReviews(userId),
      store.bestAtsScore(userId),
      store.recentInterviews(userId, 5),
    ]);

    const weakest = weakAreas[0] as { topic?: string; subtopic?: string } | undefined;

    res.json({
      stats: {
        totalQuizzes: quizCounts.total,
        completedQuizzes: quizCounts.completed,
        avgQuizScore: percentage(avgQuiz),
        totalInterviews: interviewCounts.total,
        completedInterviews: interviewCounts.completed,
        avgInterviewScore: percentage(avgInterview),
        weakAreasCount: weakAreas.length,
        topWeakArea: weakest ? `${weakest.topic}: ${weakest.subtopic}` : null,
        resumeReviews: resumeCount,
        bestAtsScore: percentage(bestAts),
        streakDays: streakDays(sessions.map((s) => s.completedAt as Date).filter(Boolean)),
      },
      // Oldest first so a line chart reads left to right.
      scoreTrend: [...sessions]
        .reverse()
        .map((session) => ({
          date: (session.completedAt as Date)?.toISOString() ?? null,
          score: percentage(session.score as number),
          topic: session.topic,
        })),
      radarData: weakAreas.map((area) => ({
        label: `${String(area.topic)}: ${String(area.subtopic)}`.slice(0, 20),
        fullTopic: `${String(area.topic)}: ${String(area.subtopic)}`,
        mastery: percentage(area.mastery as number),
      })),
      topWeakAreas: weakAreas,
      recentActivity: sessions.slice(0, 8).map((session) => ({
        id: session.id,
        type: "quiz" as const,
        topic: session.topic,
        score: percentage(session.score as number),
        at: (session.completedAt as Date)?.toISOString() ?? null,
      })),
      recentInterviews: interviews.map((interview) => ({
        id: interview.id,
        targetCompany: interview.targetCompany,
        interviewType: interview.interviewType,
        status: interview.status,
        score: interview.score === null ? null : percentage(interview.score as number),
        at: (interview.startedAt as Date)?.toISOString() ?? null,
      })),
    });
  })
);
