/**
 * Server-side grading.
 *
 * Ported from the previous implementation. Answers are compared by option letter
 * when both sides carry one, because a strict string compare marks correct
 * answers wrong the moment a client sends "B. foo" instead of "B" — and that
 * silently corrupts the weakness model downstream.
 */

export function normaliseAnswer(value: string | null | undefined): string {
  const text = (value ?? "").trim();
  if (!text) return "";

  const labelled = text.match(/^([A-H])[.)\s:-]/i);
  if (labelled?.[1]) return labelled[1].toUpperCase();

  if (/^[A-H]$/i.test(text)) return text.toUpperCase();

  return text.toLowerCase().replace(/\s+/g, " ");
}

export interface GradeResult {
  correct: number;
  total: number;
  score: number;
}

export function grade(answers: Array<string | undefined>, expected: string[]): GradeResult {
  const total = expected.length;
  let correct = 0;
  for (let index = 0; index < total; index++) {
    if (normaliseAnswer(answers[index]) === normaliseAnswer(expected[index])) correct++;
  }
  return { correct, total, score: total === 0 ? 0 : correct / total };
}
