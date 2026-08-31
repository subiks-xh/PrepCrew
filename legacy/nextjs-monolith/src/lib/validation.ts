/**
 * Request validation. One zod schema per endpoint, applied before any handler
 * body runs, so bad input never reaches the database or the LLM.
 */

import { z } from "zod";
import { COMPANIES, TOPICS } from "@/lib/utils";
import { INTERVIEW_TYPES } from "@/lib/agents/types";

const emailSchema = z
  .string()
  .trim()
  .min(3, "Email is too short")
  .max(254, "Email is too long")
  .regex(/^[^\s@]+@[^\s@]+\.[^\s@]+$/, "Enter a valid email address");

export const signupSchema = z.object({
  name: z.string().trim().min(2, "Name must be at least 2 characters").max(80),
  email: emailSchema,
  targetCompanies: z.array(z.string().trim().min(1).max(80)).max(10).default([]),
});

export const drillSchema = z.object({
  /** Optional: omit to let the Drill Sergeant auto-select the weakest area. */
  topic: z.string().trim().min(1).max(120).optional(),
  count: z.number().int().min(1).max(10).default(5),
});

export const drillSubmitSchema = z.object({
  sessionId: z.number().int().positive(),
  answers: z.array(z.string().max(2000)).min(1).max(50),
});

/**
 * Either re-diagnose a stored session (preferred — the answers are re-derived
 * server-side) or supply graded answers directly.
 */
export const diagnosticianSchema = z
  .object({
    sessionId: z.number().int().positive().optional(),
    answers: z
      .array(
        z.object({
          question: z.string().max(4000).default(""),
          topic: z.string().max(200).default(""),
          subtopic: z.string().max(200).default(""),
          userAnswer: z.string().max(2000).default(""),
          correctAnswer: z.string().max(2000).default(""),
          isCorrect: z.boolean(),
        })
      )
      .max(100)
      .optional(),
  })
  .refine((value) => value.sessionId !== undefined || (value.answers?.length ?? 0) > 0, {
    message: "Provide either a sessionId or a non-empty answers array",
  });

export const interviewStartSchema = z.object({
  targetCompany: z.string().trim().min(1).max(120),
  interviewType: z.enum(INTERVIEW_TYPES as [string, ...string[]]).default("mixed"),
});

export const interviewContinueSchema = z.object({
  sessionId: z.number().int().positive(),
  userMessage: z.string().trim().min(1, "Message cannot be empty").max(4000),
  endInterview: z.boolean().default(false),
});

export const resumeReviewSchema = z.object({
  targetCompany: z.string().trim().min(1).max(120),
  jobDescription: z.string().trim().max(20_000).default(""),
  resumeText: z.string().trim().min(80, "Resume text looks too short to review usefully").max(40_000),
});

/** `GET /api/dashboard` and friends no longer accept a client-supplied id. */
export const userIdQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export const knownTopicSchema = z.enum(TOPICS as unknown as [string, ...string[]]);
export const knownCompanySchema = z.enum(COMPANIES as unknown as [string, ...string[]]);

export type SignupInput = z.infer<typeof signupSchema>;
export type DrillInput = z.infer<typeof drillSchema>;
export type DrillSubmitInput = z.infer<typeof drillSubmitSchema>;
export type DiagnosticianInput = z.infer<typeof diagnosticianSchema>;
export type InterviewStartInput = z.infer<typeof interviewStartSchema>;
export type InterviewContinueInput = z.infer<typeof interviewContinueSchema>;
export type ResumeReviewInput = z.infer<typeof resumeReviewSchema>;
