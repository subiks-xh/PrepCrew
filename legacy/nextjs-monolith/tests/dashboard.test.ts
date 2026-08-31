import { describe, expect, it } from "vitest";
import { assemble, streakDays } from "@/lib/dashboard";
import type { ActivityRecord, InterviewSessionRecord, QuizSessionRecord, WeakAreaRecord } from "@/lib/store/types";

const quiz = (over: Partial<QuizSessionRecord> = {}): QuizSessionRecord => ({
  id: 1,
  userId: 1,
  topic: "Dynamic Programming",
  questions: [],
  answers: [],
  score: 0,
  completed: true,
  createdAt: "2026-08-01T10:00:00.000Z",
  completedAt: "2026-08-01T10:05:00.000Z",
  ...over,
});

const weak = (subtopic: string, weaknessScore: number): WeakAreaRecord => ({
  id: 1,
  userId: 1,
  topic: "T",
  subtopic,
  attemptCount: 4,
  correctCount: 1,
  weaknessScore,
  lastUpdated: "2026-08-01T10:00:00.000Z",
});

const interview = (over: Partial<InterviewSessionRecord> = {}): InterviewSessionRecord => ({
  id: 1,
  userId: 1,
  targetCompany: "Zoho",
  interviewType: "technical",
  messages: [],
  feedback: null,
  overallScore: 0,
  completed: true,
  createdAt: "2026-08-02T10:00:00.000Z",
  completedAt: "2026-08-02T10:30:00.000Z",
  ...over,
});

const activity = (createdAt: string): ActivityRecord => ({
  id: 1,
  userId: 1,
  activityType: "drill_completed",
  description: "d",
  metadata: {},
  createdAt,
});

describe("assemble", () => {
  it("computes headline stats from completed sessions only", () => {
    const out = assemble({
      weak: [weak("Knapsack", 0.9), weak("Joins", 0.2)],
      quizzes: [quiz({ score: 0.8 }), quiz({ score: 0.4, createdAt: "2026-08-02T10:00:00.000Z" }), quiz({ score: 1, completed: false })],
      interviews: [interview({ overallScore: 7 }), interview({ overallScore: 9, completed: false })],
      activity: [],
      reviews: [{ atsScore: 60, createdAt: "2026-08-01T10:00:00.000Z" }, { atsScore: 82, createdAt: "2026-08-03T10:00:00.000Z" }],
    });

    expect(out.stats).toMatchObject({
      totalQuizzes: 3,
      completedQuizzes: 2,
      avgQuizScore: 60, // (0.8 + 0.4) / 2
      totalInterviews: 2,
      completedInterviews: 1,
      avgInterviewScore: 7,
      weakAreasCount: 2,
      topWeakArea: "Knapsack",
      resumeReviews: 2,
      bestAtsScore: 82,
    });
  });

  it("orders the score trend oldest to newest and caps it at 15 points", () => {
    const quizzes = Array.from({ length: 20 }, (_, i) =>
      quiz({
        id: i + 1,
        score: i / 100,
        createdAt: new Date(Date.UTC(2026, 7, i + 1)).toISOString(),
        completedAt: new Date(Date.UTC(2026, 7, i + 1)).toISOString(),
      })
    );

    const { scoreTrend } = assemble({ weak: [], quizzes, interviews: [], activity: [], reviews: [] });
    expect(scoreTrend).toHaveLength(15);
    expect(scoreTrend[0]!.session).toBe(1);
    expect(scoreTrend[0]!.score).toBe(5); // the 6th quiz (i=5) is the oldest kept
    expect(scoreTrend.at(-1)!.score).toBe(19);
  });

  it("lists the six weakest subtopics for the radar, truncated for display", () => {
    const areas = Array.from({ length: 8 }, (_, i) => weak(`Subtopic number ${i}`, 0.9 - i * 0.01));
    const { radarData } = assemble({ weak: areas, quizzes: [], interviews: [], activity: [], reviews: [] });

    expect(radarData).toHaveLength(6);
    expect(radarData[0]!.fullTopic).toBe("Subtopic number 0");
    expect(radarData[0]!.topic.length).toBeLessThanOrEqual(20);
    expect(radarData[0]!.weakness).toBe(90);
  });

  it("returns empty-but-valid structures for a brand-new student", () => {
    const out = assemble({ weak: [], quizzes: [], interviews: [], activity: [], reviews: [] });
    expect(out.stats.avgQuizScore).toBe(0);
    expect(out.stats.avgInterviewScore).toBe(0);
    expect(out.stats.topWeakArea).toBe("None yet");
    expect(out.scoreTrend).toEqual([]);
    expect(out.radarData).toEqual([]);
  });

  it("exposes only the interview fields the UI needs", () => {
    const out = assemble({
      weak: [],
      quizzes: [],
      interviews: [interview()],
      activity: [],
      reviews: [],
    });
    expect(Object.keys(out.recentInterviews[0]!).sort()).toEqual(
      ["completed", "completedAt", "createdAt", "id", "interviewType", "overallScore", "targetCompany"].sort()
    );
  });
});

describe("streakDays", () => {
  const today = new Date("2026-08-31T12:00:00Z");
  const iso = (daysAgo: number) => new Date(today.getTime() - daysAgo * 86_400_000).toISOString();

  it("counts consecutive days including today", () => {
    expect(streakDays([iso(0), iso(1), iso(2)], today)).toBe(3);
  });

  it("still counts a streak that ended yesterday", () => {
    expect(streakDays([iso(1), iso(2)], today)).toBe(2);
  });

  it("breaks on a gap", () => {
    expect(streakDays([iso(0), iso(2), iso(3)], today)).toBe(1);
  });

  it("is zero when the streak lapsed or there is no activity", () => {
    expect(streakDays([iso(5)], today)).toBe(0);
    expect(streakDays([], today)).toBe(0);
  });

  it("counts a day once even with many events", () => {
    expect(streakDays([iso(0), iso(0), iso(0), iso(1)], today)).toBe(2);
  });
});
