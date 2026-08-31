/**
 * Persistence contract.
 *
 * Route handlers and agents depend on this interface only, never on Drizzle or
 * the filesystem directly. That keeps the domain logic testable and lets the
 * app run against Postgres in production or a local JSON file in development.
 */

import type { DrillQuestion } from "@/lib/agents/types";

export interface UserRecord {
  id: number;
  name: string;
  email: string;
  targetCompanies: string[];
  createdAt: string;
}

export interface QuizSessionRecord {
  id: number;
  userId: number;
  topic: string;
  questions: DrillQuestion[];
  answers: string[];
  score: number;
  completed: boolean;
  createdAt: string;
  completedAt: string | null;
}

export interface WeakAreaRecord {
  id: number;
  userId: number;
  topic: string;
  subtopic: string;
  attemptCount: number;
  correctCount: number;
  weaknessScore: number;
  lastUpdated: string;
}

export interface InterviewMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface InterviewFeedback {
  overallScore: number;
  communication: number;
  technical: number;
  confidence: number;
  strengths: string[];
  improvements: string[];
  summary: string;
  recommendation: "hire" | "maybe" | "no";
  [key: string]: unknown;
}

export interface InterviewSessionRecord {
  id: number;
  userId: number;
  targetCompany: string;
  interviewType: string;
  messages: InterviewMessage[];
  feedback: InterviewFeedback | null;
  overallScore: number;
  completed: boolean;
  createdAt: string;
  completedAt: string | null;
}

export interface ResumeFeedback {
  atsScore: number;
  impactScore: number;
  clarityScore: number;
  keywordsFound: string[];
  keywordsMissing: string[];
  strengths: string[];
  improvements: Array<{ section: string; issue: string; suggestion: string }>;
  rewriteSuggestions: Array<{ original: string; improved: string; reason: string }>;
  summary: string;
  passATS: boolean;
  [key: string]: unknown;
}

export interface ResumeReviewRecord {
  id: number;
  userId: number;
  targetCompany: string;
  jobDescription: string;
  resumeText: string;
  atsScore: number;
  feedback: ResumeFeedback | null;
  createdAt: string;
}

export interface ActivityRecord {
  id: number;
  userId: number;
  activityType: string;
  description: string;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface AttemptInput {
  topic: string;
  subtopic: string;
  correct: number;
  total: number;
}

export interface DataStore {
  /** `"postgres"` or `"file"` — surfaced by `/api/health`. */
  readonly kind: "postgres" | "file";

  /** Cheap connectivity check. Must never throw. */
  ping(): Promise<boolean>;

  findUserByEmail(email: string): Promise<UserRecord | null>;
  getUser(id: number): Promise<UserRecord | null>;
  upsertUser(input: {
    name: string;
    email: string;
    targetCompanies: string[];
  }): Promise<UserRecord>;

  createQuizSession(input: {
    userId: number;
    topic: string;
    questions: DrillQuestion[];
  }): Promise<QuizSessionRecord>;
  getQuizSession(id: number): Promise<QuizSessionRecord | null>;
  completeQuizSession(input: {
    id: number;
    answers: string[];
    score: number;
  }): Promise<QuizSessionRecord>;
  listQuizSessions(userId: number, limit?: number): Promise<QuizSessionRecord[]>;

  /** Weakest first. */
  listWeakAreas(userId: number): Promise<WeakAreaRecord[]>;
  /**
   * Fold a batch of graded attempts into the user's weak-area profile and
   * return the affected rows.
   */
  recordAttempts(userId: number, attempts: AttemptInput[]): Promise<WeakAreaRecord[]>;

  createInterviewSession(input: {
    userId: number;
    targetCompany: string;
    interviewType: string;
    messages: InterviewMessage[];
  }): Promise<InterviewSessionRecord>;
  getInterviewSession(id: number): Promise<InterviewSessionRecord | null>;
  updateInterviewSession(
    id: number,
    patch: Partial<
      Pick<
        InterviewSessionRecord,
        "messages" | "feedback" | "overallScore" | "completed" | "completedAt"
      >
    >
  ): Promise<InterviewSessionRecord>;
  listInterviewSessions(userId: number, limit?: number): Promise<InterviewSessionRecord[]>;

  createResumeReview(input: {
    userId: number;
    targetCompany: string;
    jobDescription: string;
    resumeText: string;
    atsScore: number;
    feedback: ResumeFeedback | null;
  }): Promise<ResumeReviewRecord>;
  listResumeReviews(userId: number, limit?: number): Promise<ResumeReviewRecord[]>;

  logActivity(input: {
    userId: number;
    activityType: string;
    description: string;
    metadata?: Record<string, unknown>;
  }): Promise<void>;
  listActivity(userId: number, limit?: number): Promise<ActivityRecord[]>;
}
