export interface User {
  id: string;
  email: string;
  name: string;
  targetCompanies: string[];
}

export interface WeakArea {
  id: string;
  topic: string;
  subtopic: string;
  mastery: number;
  confidence: number;
  samples: number;
  prevMastery: number;
  lastSeen: string;
}

export interface DrillQuestion {
  id: string;
  prompt: string;
  options: string[];
}

export interface DrillResult {
  sessionId: string;
  topic: string;
  subtopic: string;
  difficulty: string;
  autoSelected: boolean;
  message: string;
  questions: DrillQuestion[];
}

export interface QuizGrade {
  sessionId: string;
  score: number;
  correct: number;
  total: number;
  results: Array<{
    questionId: string;
    given: string;
    correctIndex: number;
    isCorrect: boolean;
    explanation: string | null;
  }>;
}

export interface DiagnosisResult {
  diagnosis: {
    summary: string;
    weakAreas: Array<{
      topic: string;
      subtopic: string;
      mastery: number;
      evidence: string;
      recommendation: string;
    }>;
    strengths: string[];
  };
  updatedAreas: WeakArea[];
  topWeakAreas: WeakArea[];
}

export interface InterviewTurn {
  sessionId: string;
  message: string;
  probedWeakArea?: boolean;
  probedTopic?: string | null;
  feedback?: InterviewFeedback | null;
  completed?: boolean;
  exchanges?: number;
}

export interface InterviewFeedback {
  score: number;
  strengths: string[];
  improvements: string[];
  weakAreasProbed: string[];
  recommendation: string;
}

export interface ResumeComment {
  section: string;
  quote: string;
  issue: string;
  suggestion: string;
  severity: "info" | "minor" | "major";
}

export interface ResumeResult {
  reviewId: string;
  atsScore: number;
  rubric: {
    totalScore: number;
    components: Record<string, { score: number; weight: number }>;
    keywordMatches: number;
    keywordTotal: number;
    missingKeywords: string[];
  };
  review: {
    overallAssessment: string;
    strengths: string[];
    comments: ResumeComment[];
  };
}

export interface Dashboard {
  stats: Record<string, number | string | null>;
  scoreTrend: Array<{ date: string | null; score: number; topic: string }>;
  radarData: Array<{ label: string; fullTopic: string; mastery: number }>;
  topWeakAreas: WeakArea[];
  recentActivity: Array<{ id: string; type: string; topic: string; score: number; at: string | null }>;
  recentInterviews: Array<{
    id: string;
    targetCompany: string;
    interviewType: string;
    status: string;
    score: number | null;
    at: string | null;
  }>;
}
