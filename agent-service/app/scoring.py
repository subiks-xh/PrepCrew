"""Pure scoring maths, free of I/O so it can be unit tested directly.

Ported from the previous implementation, which tracked a *weakness* score where
0 meant strong. This codebase stores *mastery* (0 means no mastery) because it
reads better in a dashboard. The maths is the same curve, inverted — see the
derivations in the docstrings — so behaviour is unchanged.

Kept as free functions rather than methods so the exact same maths can be run
against a list in a unit test as against a row in production.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Literal

#: Weight the previous estimate carries when a new observation arrives.
#: 0.6 means one bad session moves the estimate by at most 40% of the gap.
PREVIOUS_WEIGHT = 0.6

Difficulty = Literal["easy", "medium", "hard"]


def clamp01(value: float) -> float:
    """Clamp to [0, 1].

    NaN means "no data" and collapses to neutral-zero. Infinities are real
    values that should clamp to the ends of the range — an earlier version of
    this helper folded them to zero, which silently turned a divide-by-zero
    upstream into "this user is perfect".
    """
    if value != value:  # NaN
        return 0.0
    return max(0.0, min(1.0, value))


def accuracy_of(correct: int, total: int) -> float:
    if total <= 0:
        return 0.0
    return clamp01(correct / total)


def blend_mastery(previous: float | None, observed: float) -> float:
    """Fold one observed mastery value into the running estimate.

    Cold start shrinks towards the middle so a two-question session never
    yields an absolute 0 or 1:

        mastery = 0.1 + 0.8 * observed

    Subsequent updates are an exponential moving average. In the original
    weakness formulation this was `w' = 0.6w + 0.4(1 - accuracy)`; substituting
    m = 1 - w gives exactly:

        mastery' = 0.6 * mastery + 0.4 * observed
    """
    observed = clamp01(observed)
    if previous is None:
        return clamp01(0.1 + 0.8 * observed)
    return clamp01(clamp01(previous) * PREVIOUS_WEIGHT + observed * (1 - PREVIOUS_WEIGHT))


def next_mastery(previous: float | None, correct: int, total: int) -> float:
    """As blend_mastery, but from a raw correct/total count."""
    return blend_mastery(previous, accuracy_of(correct, total))


def confidence_for(samples: int) -> float:
    """How much evidence backs an estimate, in [0, 1).

    Asymptotic rather than linear: the difference between 1 and 3 observations
    matters far more than between 30 and 32.
    """
    if samples <= 0:
        return 0.0
    return samples / (samples + 3.0)


def difficulty_for_mastery(mastery: float | None) -> Difficulty:
    """Pick the next drill's difficulty.

    Very weak gets easy reps to rebuild confidence; strong gets harder
    questions so time is not wasted on solved problems.
    """
    m = 0.5 if mastery is None else mastery
    if m < 0.3:
        return "easy"
    if m < 0.6:
        return "medium"
    return "hard"


def difficulty_to_int(difficulty: Difficulty) -> int:
    return {"easy": 1, "medium": 2, "hard": 3}[difficulty]


def int_to_difficulty(level: int) -> Difficulty:
    if level <= 1:
        return "easy"
    if level == 2:
        return "medium"
    return "hard"


def normalise_answer(value: str | None) -> str:
    """Compare answers by option letter when both carry one, else by text.

    Models and users both answer in inconsistent forms — "B", "B.", "B. foo",
    "b) foo" all mean option B. A strict equality check marks correct answers
    wrong, which corrupts the weakness model.
    """
    text = (value or "").strip()
    if not text:
        return ""

    # "B. foo" / "B) foo" / "B - foo" -> "B"
    if len(text) >= 2 and text[0].isalpha() and text[1] in ".):- \t":
        letter = text[0].upper()
        if "A" <= letter <= "H":
            return letter

    # A bare letter is an option choice too.
    if len(text) == 1 and text.isalpha() and "a" <= text.lower() <= "h":
        return text.upper()

    return " ".join(text.lower().split())


@dataclass(frozen=True, slots=True)
class GradeResult:
    correct: int
    total: int
    score: float


def grade(answers: list[str | None], expected: list[str]) -> GradeResult:
    """Grade server-side. The client never reports its own score."""
    total = len(expected)
    correct = 0
    for index in range(total):
        given = answers[index] if index < len(answers) else None
        if normalise_answer(given) == normalise_answer(expected[index]):
            correct += 1
    return GradeResult(correct=correct, total=total, score=0.0 if total == 0 else correct / total)


def weakest_first(areas: list) -> list:
    """Sort by mastery ascending, so the weakest lead."""
    return sorted(areas, key=lambda a: (a.mastery, -a.samples))
