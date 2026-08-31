/**
 * Resume Reviewer.
 *
 * Scores a resume against a target company (and a job description when one is
 * supplied) and returns a structured, ATS-oriented critique.
 */

import { chatJson } from "@/lib/llm";
import { AppError } from "@/lib/errors";
import { getStore } from "@/lib/store";
import type { ResumeFeedback, ResumeReviewRecord } from "@/lib/store/types";
import { asStringArray, toBoundedNumber } from "@/lib/json";
import { weakestFirst } from "@/lib/scoring";

/** Roughly what a real student resume looks like; guards against abuse. */
export const MIN_RESUME_CHARS = 80;
export const MAX_RESUME_CHARS = 40_000;

const SYSTEM_PROMPT = `You are the Resume Reviewer agent in PrepCrew, an expert in ATS screening and Indian campus placement.
You review a student resume against a target company and job description, and you are specific and actionable.

Return a JSON object with exactly these keys:
{
  "atsScore": number 0-100,
  "impactScore": number 0-100,
  "clarityScore": number 0-100,
  "keywordsFound": [string],
  "keywordsMissing": [string],
  "strengths": [string],
  "improvements": [{"section": string, "issue": string, "suggestion": string}],
  "rewriteSuggestions": [{"original": string, "improved": string, "reason": string}],
  "summary": string,
  "passATS": boolean
}

Rules:
- Quote the candidate's own wording in "original" — never invent bullet points that are not there.
- "improved" must be a rewritten version that starts with an action verb and includes a number where possible.
- Keep lists to at most 6 items. Be direct about what is weak.`;

export interface ReviewResumeResult {
  reviewId: number;
  atsScore: number;
  feedback: ResumeFeedback;
}

export async function reviewResume(input: {
  userId: number;
  targetCompany: string;
  jobDescription?: string;
  resumeText: string;
}): Promise<ReviewResumeResult> {
  const store = getStore();
  const resumeText = input.resumeText.trim();

  if (resumeText.length < MIN_RESUME_CHARS) {
    throw AppError.badRequest("Resume text looks too short to review usefully.");
  }
  if (resumeText.length > MAX_RESUME_CHARS) {
    throw AppError.badRequest(`Resume text is too long (max ${MAX_RESUME_CHARS} characters).`);
  }

  // Bring in the student's weak areas so the reviewer can flag resumes that
  // oversell exactly the topics the Diagnostician knows are shaky.
  const weakAreas = weakestFirst(await store.listWeakAreas(input.userId)).slice(0, 3);

  const raw = await chatJson<Record<string, unknown>>({
    temperature: 0.4,
    maxTokens: 1800,
    messages: [
      { role: "system", content: SYSTEM_PROMPT },
      {
        role: "user",
        content: buildPrompt({
          targetCompany: input.targetCompany,
          jobDescription: input.jobDescription?.trim(),
          resumeText,
          weakAreas: weakAreas.map((w) => w.subtopic),
        }),
      },
    ],
  });

  const feedback = normaliseResumeFeedback(raw);

  const review = await store.createResumeReview({
    userId: input.userId,
    targetCompany: input.targetCompany,
    jobDescription: input.jobDescription?.trim() ?? "",
    resumeText,
    atsScore: feedback.atsScore,
    feedback: feedback as unknown as ResumeReviewRecord["feedback"],
  });

  await store.logActivity({
    userId: input.userId,
    activityType: "resume_reviewed",
    description: `Resume reviewed for ${input.targetCompany} (ATS ${feedback.atsScore}/100)`,
    metadata: { atsScore: feedback.atsScore, targetCompany: input.targetCompany },
  });

  return { reviewId: review.id, atsScore: feedback.atsScore, feedback };
}

function buildPrompt(input: {
  targetCompany: string;
  jobDescription?: string;
  resumeText: string;
  weakAreas: string[];
}): string {
  const jd = input.jobDescription
    ? `Job description:\n"""${input.jobDescription}"""`
    : `No job description was supplied. Judge against the standard ${input.targetCompany} campus-hiring bar for a software engineering graduate.`;

  const weak = input.weakAreas.length
    ? `\n\nFor context, this student's tracked weak areas are: ${input.weakAreas.join(", ")}. If the resume claims deep expertise in one of these, flag it as a likely interview risk in "improvements".`
    : "";

  return `${jd}

Resume:
"""${input.resumeText}"""

Review this resume for a ${input.targetCompany} placement.${weak}`;
}

/** Coerce model output into the exact shape the UI renders. */
export function normaliseResumeFeedback(raw: Record<string, unknown>): ResumeFeedback {
  const atsScore = Math.round(toBoundedNumber(raw.atsScore, 0, 100, 0));

  const improvements = Array.isArray(raw.improvements)
    ? raw.improvements
        .filter((i): i is Record<string, unknown> => typeof i === "object" && i !== null)
        .map((i) => ({
          section: String(i.section ?? "General"),
          issue: String(i.issue ?? ""),
          suggestion: String(i.suggestion ?? ""),
        }))
        .filter((i) => i.issue || i.suggestion)
        .slice(0, 10)
    : [];

  const rewriteSuggestions = Array.isArray(raw.rewriteSuggestions)
    ? raw.rewriteSuggestions
        .filter((r): r is Record<string, unknown> => typeof r === "object" && r !== null)
        .map((r) => ({
          original: String(r.original ?? ""),
          improved: String(r.improved ?? ""),
          reason: String(r.reason ?? ""),
        }))
        .filter((r) => r.improved)
        .slice(0, 10)
    : [];

  const passATS = typeof raw.passATS === "boolean" ? raw.passATS : atsScore >= 70;

  return {
    atsScore,
    impactScore: Math.round(toBoundedNumber(raw.impactScore, 0, 100, 0)),
    clarityScore: Math.round(toBoundedNumber(raw.clarityScore, 0, 100, 0)),
    keywordsFound: asStringArray(raw.keywordsFound, 25),
    keywordsMissing: asStringArray(raw.keywordsMissing, 25),
    strengths: asStringArray(raw.strengths, 8),
    improvements,
    rewriteSuggestions,
    summary: typeof raw.summary === "string" ? raw.summary.trim() : "",
    passATS,
  };
}

export async function listReviews(userId: number, limit = 20) {
  return getStore().listResumeReviews(userId, limit);
}
