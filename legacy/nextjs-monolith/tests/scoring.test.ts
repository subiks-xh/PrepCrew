import { describe, expect, it } from "vitest";
import {
  accuracyOf,
  clamp01,
  difficultyForWeakness,
  grade,
  nextWeaknessScore,
  normaliseAnswer,
  percentage,
  weakestFirst,
  PREVIOUS_WEIGHT,
} from "@/lib/scoring";

describe("nextWeaknessScore", () => {
  it("shrinks a first-ever estimate towards the middle so one short session is not absolute", () => {
    // 0/2 correct would naively be 1.0; the shrink keeps it below certainty.
    const allWrong = nextWeaknessScore(null, 0, 2);
    expect(allWrong).toBeLessThan(1);
    expect(allWrong).toBeGreaterThan(0.8);

    const allRight = nextWeaknessScore(null, 2, 2);
    expect(allRight).toBeGreaterThan(0);
    expect(allRight).toBeLessThan(0.2);
  });

  it("folds new attempts in as an exponential moving average", () => {
    const previous = 0.8;
    const next = nextWeaknessScore(previous, 2, 2); // perfect session
    expect(next).toBeCloseTo(previous * PREVIOUS_WEIGHT + 0 * (1 - PREVIOUS_WEIGHT), 10);
    expect(next).toBeLessThan(previous);
  });

  it("never lets one bad session erase real progress", () => {
    let score: number | null = null;
    // Ten strong sessions.
    for (let i = 0; i < 10; i++) score = nextWeaknessScore(score, 5, 5);
    const strong = score!;
    expect(strong).toBeLessThan(0.15);

    // One terrible session.
    const after = nextWeaknessScore(strong, 0, 5);
    expect(after).toBeLessThan(0.5);
  });

  it("stays inside 0..1 for degenerate input", () => {
    expect(nextWeaknessScore(null, 0, 0)).toBeGreaterThanOrEqual(0);
    expect(nextWeaknessScore(1, 0, 0)).toBeLessThanOrEqual(1);
    expect(nextWeaknessScore(Number.NaN, 1, 2)).toBeGreaterThanOrEqual(0);
  });
});

describe("grade + normaliseAnswer", () => {
  const expected = ["A. Recursion", "B. O(n log n)", "C. 42"];

  it("matches by option letter even when the text differs", () => {
    const { correct, total, score } = grade(["A", "B. O(n log n)", "C"], expected);
    expect({ correct, total }).toEqual({ correct: 3, total: 3 });
    expect(score).toBe(1);
  });

  it("is case and whitespace insensitive when falling back to text", () => {
    const { correct } = grade(["  a.   recursion ", "wrong", "nope"], expected);
    expect(correct).toBe(1);
  });

  it("counts unanswered questions as wrong", () => {
    const { correct, score } = grade([undefined, ""], ["A. x", "B. y"]);
    expect(correct).toBe(0);
    expect(score).toBe(0);
  });

  it("returns a zero score for an empty quiz rather than NaN", () => {
    expect(grade([], []).score).toBe(0);
  });

  it("normaliseAnswer lowercases free text", () => {
    expect(normaliseAnswer("  Dynamic   Programming ")).toBe("dynamic programming");
    expect(normaliseAnswer(null)).toBe("");
  });
});

describe("difficultyForWeakness", () => {
  it("eases off when the student is very weak and pushes when they improve", () => {
    expect(difficultyForWeakness(0.9)).toBe("easy");
    expect(difficultyForWeakness(0.5)).toBe("medium");
    expect(difficultyForWeakness(0.2)).toBe("hard");
    expect(difficultyForWeakness(null)).toBe("medium");
  });
});

describe("weakestFirst", () => {
  it("sorts descending by weakness and does not mutate the input", () => {
    const rows = [
      { subtopic: "a", weaknessScore: 0.2 },
      { subtopic: "b", weaknessScore: 0.9 },
      { subtopic: "c", weaknessScore: null },
    ];
    const sorted = weakestFirst(rows);
    expect(sorted.map((r) => r.subtopic)).toEqual(["b", "a", "c"]);
    expect(rows.map((r) => r.subtopic)).toEqual(["a", "b", "c"]);
  });
});

describe("small helpers", () => {
  it("accuracyOf guards division by zero", () => {
    expect(accuracyOf(0, 0)).toBe(0);
    expect(accuracyOf(3, 4)).toBe(0.75);
  });

  it("clamp01 handles non-finite input", () => {
    expect(clamp01(Number.POSITIVE_INFINITY)).toBe(1);
    expect(clamp01(Number.NaN)).toBe(0);
  });

  it("percentage rounds to the requested precision", () => {
    expect(percentage(0.6666)).toBe(67);
    expect(percentage(0.6666, 1)).toBe(66.7);
    expect(percentage(null)).toBe(0);
  });
});
