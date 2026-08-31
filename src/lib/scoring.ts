/**
 * Pure scoring maths shared by the Diagnostician agent and both store
 * implementations. Kept free of I/O so it can be unit tested directly.
 */

export interface AttemptBucket {
  topic: string;
  subtopic: string;
  correct: number;
  total: number;
}

/** 0 = strong, 1 = very weak. */
export type WeaknessScore = number;

/** Weight given to the previous weakness estimate when folding in new attempts. */
export const PREVIOUS_WEIGHT = 0.6;

export function clamp01(value: number): number {
  // NaN means "no data" → treat as neutral-zero. +/-Infinity are real values
  // that should clamp to the ends of the range, not collapse to zero.
  if (Number.isNaN(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

export function accuracyOf(correct: number, total: number): number {
  if (total <= 0) return 0;
  return clamp01(correct / total);
}

/**
 * Fold a new batch of attempts into an existing weakness estimate.
 *
 * An exponential moving average means one bad session does not erase months of
 * progress, and one lucky guess does not hide a real gap. When there is no
 * history the estimate is simply `1 - accuracy`, shrunk towards the middle so a
 * single two-question session never produces an absolute 0 or 1.
 */
export function nextWeaknessScore(
  previous: WeaknessScore | null | undefined,
  correct: number,
  total: number
): WeaknessScore {
  const accuracy = accuracyOf(correct, total);

  if (previous === null || previous === undefined) {
    const naive = 1 - accuracy;
    return clamp01(0.5 + (naive - 0.5) * 0.8);
  }

  return clamp01(clamp01(previous) * PREVIOUS_WEIGHT + (1 - accuracy) * (1 - PREVIOUS_WEIGHT));
}

/** Grade a set of answers against their expected answers. */
export function grade(answers: Array<string | undefined>, expected: string[]): {
  correct: number;
  total: number;
  score: number;
} {
  const total = expected.length;
  let correct = 0;
  for (let i = 0; i < total; i++) {
    if (normaliseAnswer(answers[i]) === normaliseAnswer(expected[i])) correct++;
  }
  return { correct, total, score: total === 0 ? 0 : correct / total };
}

/**
 * Compare answers by their option letter when both carry one ("B. foo" vs
 * "B"), otherwise by trimmed text. Models do not always echo the option
 * verbatim, and a strict `===` silently marks correct answers wrong.
 */
export function normaliseAnswer(value: string | undefined | null): string {
  const text = (value ?? "").trim();
  if (!text) return "";

  // "B. foo" -> "B"
  const labelled = text.match(/^([A-H])[.)\s:-]/i);
  if (labelled) return labelled[1].toUpperCase();

  // A bare letter is an option choice too: "b" -> "B"
  if (/^[A-H]$/.test(text)) return text.toUpperCase();

  return text.toLowerCase().replace(/\s+/g, " ");
}

/**
 * Choose the difficulty of the next drill from the current weakness estimate:
 * very weak → easy reps to rebuild confidence, improving → harder questions.
 */
export function difficultyForWeakness(weakness: WeaknessScore | null | undefined): "easy" | "medium" | "hard" {
  const w = weakness ?? 0.5;
  if (w > 0.7) return "easy";
  if (w > 0.4) return "medium";
  return "hard";
}

/** Sort weak areas from weakest to strongest (highest weakness first). */
export function weakestFirst<T extends { weaknessScore: number | null }>(rows: T[]): T[] {
  return [...rows].sort((a, b) => (b.weaknessScore ?? 0) - (a.weaknessScore ?? 0));
}

export function percentage(value: number | null | undefined, digits = 0): number {
  const n = (value ?? 0) * 100;
  const factor = 10 ** digits;
  return Math.round(n * factor) / factor;
}
