/**
 * Diagnostician.
 *
 * Owns the crew's shared memory. Every graded drill is folded into the user's
 * weak-area profile here, and the narrative report is generated from the
 * *whole* profile — not just the session that just finished — so the advice
 * gets sharper the longer the student uses the product.
 */

import { chat } from "@/lib/llm";
import { getStore } from "@/lib/store";
import type { WeakAreaRecord } from "@/lib/store/types";
import { accuracyOf, percentage, weakestFirst } from "@/lib/scoring";
import type { GradedAnswer, WeakAreaView } from "./types";

/** How many of the weakest areas to show the model as context. */
const CONTEXT_AREAS = 10;
/** How many weakest areas to return to the UI. */
const TOP_AREAS = 5;

export interface DiagnosisResult {
  diagnosis: string;
  updatedAreas: WeakAreaView[];
  topWeakAreas: WeakAreaView[];
  session: {
    total: number;
    correct: number;
    score: number;
    missedSubtopics: string[];
  };
}

const SYSTEM_PROMPT = `You are the Diagnostician agent in PrepCrew, a campus-placement preparation system.
You analyse a student's quiz performance and give a sharp, actionable diagnosis.

Be specific, honest and encouraging. Never invent topics that are not in the data.
Keep it under 200 words and structure your reply with exactly these three markdown headings:

### Key Weaknesses
Two or three areas needing immediate attention, each with one concrete line on why it costs marks.

### What Is Improving
One or two genuinely positive observations from the data.

### Recommended Focus
One single, specific next action. Do not list more than one.`;

export async function diagnose(input: {
  userId: number;
  answers: GradedAnswer[];
}): Promise<DiagnosisResult> {
  const store = getStore();
  const { userId, answers } = input;

  // 1. Fold this session into the persistent weak-area profile.
  const buckets = groupBySubtopic(answers);
  const updated = await store.recordAttempts(userId, buckets);

  // 2. Re-read the full profile so the report reflects all history.
  const profile = await store.listWeakAreas(userId);
  const weakest = weakestFirst(profile);

  const correct = answers.filter((a) => a.isCorrect).length;
  const missedSubtopics = [...new Set(answers.filter((a) => !a.isCorrect).map((a) => a.subtopic))]
    .filter(Boolean);

  // 3. Narrative report.
  const diagnosis = await chat({
    temperature: 0.7,
    maxTokens: 500,
    messages: [
      { role: "system", content: SYSTEM_PROMPT },
      {
        role: "user",
        content: buildUserPrompt({
          answers,
          weakest: weakest.slice(0, CONTEXT_AREAS),
          correct,
          missedSubtopics,
        }),
      },
    ],
  });

  await store.logActivity({
    userId,
    activityType: "diagnostician_analysis",
    description: `Diagnostician analysed ${answers.length} answers`,
    metadata: {
      trackedAreas: profile.length,
      sessionScore: accuracyOf(correct, answers.length),
      missedSubtopics,
    },
  });

  return {
    diagnosis: diagnosis.trim(),
    updatedAreas: toViews(updated),
    topWeakAreas: toViews(weakest.slice(0, TOP_AREAS)),
    session: {
      total: answers.length,
      correct,
      score: accuracyOf(correct, answers.length),
      missedSubtopics,
    },
  };
}

/** Bucket graded answers by subtopic (case-insensitive) into attempt counts. */
export function groupBySubtopic(answers: GradedAnswer[]): Array<{
  topic: string;
  subtopic: string;
  correct: number;
  total: number;
}> {
  const map = new Map<string, { topic: string; subtopic: string; correct: number; total: number }>();

  for (const answer of answers) {
    const subtopic = answer.subtopic?.trim() || answer.topic?.trim() || "General";
    const key = subtopic.toLowerCase();
    const bucket = map.get(key) ?? { topic: answer.topic?.trim() || subtopic, subtopic, correct: 0, total: 0 };
    bucket.total += 1;
    if (answer.isCorrect) bucket.correct += 1;
    map.set(key, bucket);
  }

  return [...map.values()];
}

function buildUserPrompt(input: {
  answers: GradedAnswer[];
  weakest: WeakAreaRecord[];
  correct: number;
  missedSubtopics: string[];
}): string {
  const { answers, weakest, correct, missedSubtopics } = input;

  const profileLines = weakest.length
    ? weakest
        .map(
          (w) =>
            `- ${w.subtopic} (topic: ${w.topic}) — weakness ${percentage(w.weaknessScore)}%, ` +
            `${w.correctCount}/${w.attemptCount} correct over time`
        )
        .join("\n")
    : "- No history yet; this is the student's first session.";

  return `Session just completed: ${correct}/${answers.length} correct (${percentage(
    accuracyOf(correct, answers.length)
  )}%).

Subtopics missed this session: ${missedSubtopics.length ? missedSubtopics.join(", ") : "none — clean session"}

Persistent weak-area profile, weakest first:
${profileLines}

Write the diagnostic report.`;
}

function toViews(rows: WeakAreaRecord[]): WeakAreaView[] {
  return rows.map((r) => ({
    topic: r.topic,
    subtopic: r.subtopic,
    weaknessScore: r.weaknessScore,
    attemptCount: r.attemptCount,
    correctCount: r.correctCount,
  }));
}
