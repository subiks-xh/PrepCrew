/**
 * Wire shape of `GET /api/dashboard`.
 *
 * Lives in its own type-only module so client components can import the shape
 * without pulling the Postgres driver into the browser bundle.
 */

import type {
  ActivityRecord,
  InterviewSessionRecord,
  WeakAreaRecord,
} from "@/lib/store/types";

export interface DashboardStats {
  totalQuizzes: number;
  completedQuizzes: number;
  avgQuizScore: number;
  totalInterviews: number;
  completedInterviews: number;
  avgInterviewScore: number;
  weakAreasCount: number;
  topWeakArea: string;
  resumeReviews: number;
  bestAtsScore: number;
  streakDays: number;
}

export interface DashboardPayload {
  stats: DashboardStats;
  scoreTrend: Array<{ session: number; score: number; topic: string; date: string | null }>;
  radarData: Array<{ topic: string; fullTopic: string; weakness: number; attempts: number }>;
  topWeakAreas: WeakAreaRecord[];
  recentActivity: ActivityRecord[];
  recentInterviews: Array<
    Pick<
      InterviewSessionRecord,
      "id" | "targetCompany" | "interviewType" | "overallScore" | "completed" | "createdAt" | "completedAt"
    >
  >;
}
