/**
 * Shapes the agents exchange with each other and with the API.
 * Living here (rather than inside a route file) is what lets all four agents
 * read and write the same structures.
 */

export type Difficulty = "easy" | "medium" | "hard";

export interface DrillQuestion {
  question: string;
  options: string[];
  correct: string;
  explanation: string;
  topic: string;
  subtopic: string;
  difficulty: Difficulty;
}

/** One graded answer, as produced by a completed drill. */
export interface GradedAnswer {
  question: string;
  topic: string;
  subtopic: string;
  userAnswer: string;
  correctAnswer: string;
  explanation: string;
  isCorrect: boolean;
}

export interface InterviewFeedbackPayload {
  overallScore: number;
  communication: number;
  technical: number;
  confidence: number;
  strengths: string[];
  improvements: string[];
  summary: string;
  recommendation: "hire" | "maybe" | "no";
}

export type InterviewType = "technical" | "hr" | "mixed";

export const INTERVIEW_TYPES: InterviewType[] = ["technical", "hr", "mixed"];

/** Topic the Drill Sergeant falls back to when a user has no history yet. */
export const DEFAULT_TOPIC = "Data Structures & Algorithms";

export interface WeakAreaView {
  topic: string;
  subtopic: string;
  weaknessScore: number;
  attemptCount: number;
  correctCount: number;
}
