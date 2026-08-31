/**
 * Dashboard aggregation. Pure over the store's records so the chart maths can
 * be unit tested without HTTP or a database.
 */

import { getStore } from "@/lib/store";
import type {
  ActivityRecord,
  InterviewSessionRecord,
  QuizSessionRecord,
  WeakAreaRecord,
} from "@/lib/store/types";
import { percentage, weakestFirst } from "@/lib/scoring";
import type { DashboardPayload } from "@/lib/dashboard.types";

export async function buildDashboard(userId: number): Promise<DashboardPayload> {
  const store = getStore();

  const [weak, quizzes, interviews, activity, reviews] = await Promise.all([
    store.listWeakAreas(userId),
    store.listQuizSessions(userId, 100),
    store.listInterviewSessions(userId, 50),
    store.listActivity(userId, 20),
    store.listResumeReviews(userId, 50),
  ]);

  return assemble({ weak, quizzes, interviews, activity, reviews });
}

/** Pure aggregation — exposed for tests. */
export function assemble(input: {
  weak: WeakAreaRecord[];
  quizzes: QuizSessionRecord[];
  interviews: InterviewSessionRecord[];
  activity: ActivityRecord[];
  reviews: Array<{ atsScore: number; createdAt: string }>;
}): DashboardPayload {
  const weak = weakestFirst(input.weak);

  const completedQuizzes = input.quizzes.filter((q) => q.completed);
  const avgQuizScore = mean(completedQuizzes.map((q) => q.score));

  const completedInterviews = input.interviews.filter((i) => i.completed);
  const avgInterviewScore = mean(completedInterviews.map((i) => i.overallScore));

  // Oldest → newest so the trend line reads left to right in time.
  const scoreTrend = [...completedQuizzes]
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    .slice(-15)
    .map((q, idx) => ({
      session: idx + 1,
      score: percentage(q.score),
      topic: q.topic,
      date: q.completedAt,
    }));

  const radarData = weak.slice(0, 6).map((w) => ({
    topic: truncate(w.subtopic, 20),
    fullTopic: w.subtopic,
    weakness: percentage(w.weaknessScore),
    attempts: w.attemptCount,
  }));

  return {
    stats: {
      totalQuizzes: input.quizzes.length,
      completedQuizzes: completedQuizzes.length,
      avgQuizScore: Math.round(avgQuizScore * 100),
      totalInterviews: input.interviews.length,
      completedInterviews: completedInterviews.length,
      avgInterviewScore: Math.round(avgInterviewScore * 10) / 10,
      weakAreasCount: weak.length,
      topWeakArea: weak[0]?.subtopic ?? "None yet",
      resumeReviews: input.reviews.length,
      bestAtsScore: input.reviews.length ? Math.max(...input.reviews.map((r) => r.atsScore)) : 0,
      streakDays: streakDays(input.activity.map((a) => a.createdAt), new Date()),
    },
    scoreTrend,
    radarData,
    topWeakAreas: weak.slice(0, 5),
    recentActivity: input.activity,
    recentInterviews: input.interviews.slice(0, 3).map((i) => ({
      id: i.id,
      targetCompany: i.targetCompany,
      interviewType: i.interviewType,
      overallScore: i.overallScore,
      completed: i.completed,
      createdAt: i.createdAt,
      completedAt: i.completedAt,
    })),
  };
}

function mean(values: number[]): number {
  if (!values.length) return 0;
  return values.reduce((sum, v) => sum + (v ?? 0), 0) / values.length;
}

function truncate(value: string, max: number): string {
  return value.length > max ? `${value.slice(0, max - 2)}..` : value;
}

/** Consecutive days (ending today or yesterday) with at least one activity. */
export function streakDays(timestamps: string[], now = new Date()): number {
  if (!timestamps.length) return 0;

  const days = new Set(
    timestamps.map((t) => {
      const d = new Date(t);
      return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
    })
  );

  const DAY = 86_400_000;
  let cursor = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  // A streak that ended yesterday still counts.
  if (!days.has(cursor)) cursor -= DAY;

  let streak = 0;
  while (days.has(cursor)) {
    streak += 1;
    cursor -= DAY;
  }
  return streak;
}
