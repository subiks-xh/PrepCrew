/**
 * Drill Sergeant.
 *
 * Picks what to drill (the user's weakest area unless told otherwise), asks
 * Groq for fresh questions at a difficulty matched to how weak that area is,
 * then normalises and persists the session.
 */

import { chatJson } from "@/lib/llm";
import { AppError } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { difficultyForWeakness, grade, normaliseAnswer, weakestFirst } from "@/lib/scoring";
import { getStore } from "@/lib/store";
import type { QuizSessionRecord, WeakAreaRecord } from "@/lib/store/types";
import { DEFAULT_TOPIC, type Difficulty, type DrillQuestion, type GradedAnswer } from "./types";

const DIFFICULTIES: Difficulty[] = ["easy", "medium", "hard"];
const MAX_QUESTIONS = 10;

export interface DrillTarget {
  topic: string;
  subtopic: string;
  difficulty: Difficulty;
  autoSelected: boolean;
  weaknessScore: number | null;
}

/** Decide what to drill. Explicit topic wins; otherwise target the weakest area. */
export async function resolveDrillTarget(
  userId: number,
  requestedTopic?: string
): Promise<DrillTarget> {
  const explicit = requestedTopic?.trim();
  if (explicit) {
    return {
      topic: explicit,
      subtopic: "",
      difficulty: "medium",
      autoSelected: false,
      weaknessScore: null,
    };
  }

  const areas = await getStore().listWeakAreas(userId);
  const worst = weakestFirst(areas)[0];

  if (!worst) {
    return {
      topic: DEFAULT_TOPIC,
      subtopic: "",
      difficulty: "medium",
      autoSelected: true,
      weaknessScore: null,
    };
  }

  return {
    topic: worst.topic,
    subtopic: worst.subtopic,
    difficulty: difficultyForWeakness(worst.weaknessScore),
    autoSelected: true,
    weaknessScore: worst.weaknessScore,
  };
}

const SYSTEM_PROMPT = `You are the Drill Sergeant agent in PrepCrew, a campus-placement preparation system.
You generate targeted multiple-choice practice questions for Indian campus placement exams
(Cognizant GenC Next, Zoho, TCS, Infosys, Virtusa, Accenture style).

Return a JSON object of the form {"questions": [ ... ]} where each element is:
{
  "question": "the question text",
  "options": ["A. ...", "B. ...", "C. ...", "D. ..."],
  "correct": "the exact option string that is correct, copied from options",
  "explanation": "one or two sentences on why it is correct",
  "topic": "the broad topic",
  "subtopic": "the specific subtopic being tested",
  "difficulty": "easy" | "medium" | "hard"
}

Rules:
- Exactly 4 options per question, each prefixed "A. ", "B. ", "C. ", "D. ".
- "correct" must be a verbatim copy of one of the options.
- Questions must be solvable from first principles, unambiguous, with exactly one correct option.
- No duplicate questions and no two questions with the same wording.
- Output JSON only.`;

export interface GenerateDrillResult {
  sessionId: number;
  target: DrillTarget;
  questions: DrillQuestion[];
  message: string;
}

export async function generateDrill(input: {
  userId: number;
  topic?: string;
  count?: number;
}): Promise<GenerateDrillResult> {
  const store = getStore();
  const count = Math.min(MAX_QUESTIONS, Math.max(1, input.count ?? 5));
  const target = await resolveDrillTarget(input.userId, input.topic);

  const payload = await chatJson<{ questions?: unknown }>({
    tier: "fast",
    temperature: 0.8,
    maxTokens: 2400,
    messages: [
      { role: "system", content: SYSTEM_PROMPT },
      {
        role: "user",
        content:
          `Generate exactly ${count} ${target.difficulty}-difficulty questions on ` +
          `${target.topic}${target.subtopic ? `, specifically about "${target.subtopic}"` : ""}.` +
          `\nFocus on what placement exams actually ask. Return the JSON object now.`,
      },
    ],
  });

  const questions = normaliseQuestions(payload, target, count);
  if (questions.length === 0) {
    throw AppError.upstream("The AI generated no usable questions. Please try again.");
  }

  const session = await store.createQuizSession({
    userId: input.userId,
    topic: target.topic,
    questions,
  });

  await store.logActivity({
    userId: input.userId,
    activityType: "drill_generated",
    description: `Drill Sergeant generated ${questions.length} ${target.difficulty} questions on ${target.topic}`,
    metadata: {
      topic: target.topic,
      subtopic: target.subtopic,
      difficulty: target.difficulty,
      autoSelected: target.autoSelected,
    },
  });

  logger.info("drill_generated", {
    userId: input.userId,
    topic: target.topic,
    subtopic: target.subtopic,
    count: questions.length,
  });

  return {
    sessionId: session.id,
    target,
    questions,
    message: buildMessage(target),
  };
}

function buildMessage(target: DrillTarget): string {
  const focus = target.subtopic || target.topic;
  const rationale =
    target.difficulty === "easy"
      ? "Starting with easier questions to rebuild the fundamentals."
      : target.difficulty === "hard"
        ? "You have improved here, so these are harder than usual."
        : "Medium difficulty — a proper challenge.";
  return `Drill Sergeant is targeting ${target.autoSelected ? "your weakest area" : "your chosen topic"}: ${focus}. ${rationale}`;
}

/**
 * Coerce arbitrary model output into well-formed questions, dropping anything
 * unusable rather than shipping a broken question to the user.
 */
export function normaliseQuestions(
  payload: unknown,
  target: DrillTarget,
  expected: number
): DrillQuestion[] {
  const raw = Array.isArray(payload)
    ? payload
    : ((payload as { questions?: unknown })?.questions ??
      (payload as { items?: unknown })?.items ??
      []);

  if (!Array.isArray(raw)) return [];

  const out: DrillQuestion[] = [];
  for (const item of raw) {
    const q = toQuestion(item, target);
    if (q) out.push(q);
    if (out.length >= expected) break;
  }
  return out;
}

function toQuestion(item: unknown, target: DrillTarget): DrillQuestion | null {
  if (typeof item !== "object" || item === null) return null;
  const raw = item as Record<string, unknown>;

  const question = asText(raw.question);
  if (!question) return null;

  const options = Array.isArray(raw.options)
    ? raw.options.map(asText).filter((o): o is string => Boolean(o)).slice(0, 6)
    : [];
  if (options.length < 2) return null;

  const correct = resolveCorrectOption(asText(raw.correct), options);
  if (!correct) return null;

  const difficulty = DIFFICULTIES.includes(raw.difficulty as Difficulty)
    ? (raw.difficulty as Difficulty)
    : target.difficulty;

  return {
    question,
    options,
    correct,
    explanation: asText(raw.explanation) ?? "No explanation was provided.",
    topic: asText(raw.topic) ?? target.topic,
    subtopic: asText(raw.subtopic) ?? target.subtopic ?? target.topic,
    difficulty,
  };
}

/** Match the model's "correct" value to a real option, by letter or by text. */
export function resolveCorrectOption(correct: string | null, options: string[]): string | null {
  if (!correct) return null;

  const exact = options.find((o) => o === correct);
  if (exact) return exact;

  const trimmed = correct.trim().toLowerCase();
  const loose = options.find((o) => o.trim().toLowerCase() === trimmed);
  if (loose) return loose;

  const letter = correct.trim().match(/^([A-H])(?:[.)\s:-]|$)/i)?.[1]?.toUpperCase();
  if (letter) {
    const byLetter = options.find((o) => o.trim().toUpperCase().startsWith(`${letter}.`));
    if (byLetter) return byLetter;
    const byIndex = options[letter.charCodeAt(0) - 65];
    if (byIndex) return byIndex;
  }

  return null;
}

function asText(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

export type { WeakAreaRecord };

/**
 * Grade a stored session against the answers the student gave.
 *
 * Grading happens server-side from the persisted questions, so a client cannot
 * improve its score by editing the payload.
 */
export function gradeSession(
  session: Pick<QuizSessionRecord, "questions" | "answers">,
  answers?: string[]
): {
  score: number;
  correct: number;
  total: number;
  results: GradedAnswer[];
  answers: string[];
} {
  const given = answers ?? session.answers ?? [];
  const questions = session.questions ?? [];
  const { correct, total, score } = grade(given, questions.map((q) => q.correct));

  const results: GradedAnswer[] = questions.map((q, i) => {
    const userAnswer = given[i]?.trim() || "Not answered";
    return {
      question: q.question,
      topic: q.topic,
      subtopic: q.subtopic,
      userAnswer,
      correctAnswer: q.correct,
      explanation: q.explanation,
      isCorrect: normaliseAnswer(userAnswer) === normaliseAnswer(q.correct),
    };
  });

  return { score, correct, total, results, answers: given };
}
