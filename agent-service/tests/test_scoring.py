"""The weakness maths. Pure functions, so these need no infrastructure."""

import math

import pytest

from app.scoring import (
    PREVIOUS_WEIGHT,
    accuracy_of,
    blend_mastery,
    clamp01,
    confidence_for,
    difficulty_for_mastery,
    grade,
    normalise_answer,
    next_mastery,
)


def test_clamp01_keeps_infinities_at_the_ends():
    # Regression: an earlier version folded Infinity to 0, turning an upstream
    # divide-by-zero into "this user is perfect".
    assert clamp01(math.inf) == 1.0
    assert clamp01(-math.inf) == 0.0
    assert clamp01(math.nan) == 0.0
    assert clamp01(0.5) == 0.5


def test_accuracy_of_zero_total_is_zero_not_division_error():
    assert accuracy_of(0, 0) == 0.0


def test_cold_start_shrinks_towards_the_middle():
    # A two-question session must not produce an absolute 0 or 1.
    assert blend_mastery(None, 1.0) == 0.9
    assert blend_mastery(None, 0.0) == 0.1
    assert blend_mastery(None, 0.5) == 0.5


def test_ema_never_moves_more_than_the_new_weight():
    previous = 0.9
    after = blend_mastery(previous, 0.0)
    assert after == pytest.approx(previous * PREVIOUS_WEIGHT)
    # One terrible session moves the estimate by at most 40% of the gap.
    assert previous - after <= (previous - 0.0) * (1 - PREVIOUS_WEIGHT) + 1e-9


def test_ema_recovers_gradually():
    mastery = blend_mastery(None, 0.0)
    for _ in range(5):
        mastery = blend_mastery(mastery, 1.0)
    assert mastery > 0.8
    # ... but never reaches a perfect 1.0 from a standing start.
    assert mastery < 1.0


def test_next_mastery_matches_the_inverted_weakness_formula():
    # The original tracked weakness w with w' = 0.6w + 0.4(1-accuracy).
    # mastery = 1 - w must agree.
    prev_mastery, correct, total = 0.7, 1, 4
    accuracy = correct / total
    expected = 1 - ((1 - prev_mastery) * 0.6 + (1 - accuracy) * 0.4)
    assert abs(next_mastery(prev_mastery, correct, total) - expected) < 1e-9


def test_confidence_is_asymptotic():
    assert confidence_for(0) == 0.0
    assert confidence_for(1) < confidence_for(3) < confidence_for(30)
    assert confidence_for(10_000) < 1.0
    # The 1->3 jump matters more than the 30->32 jump.
    assert (confidence_for(3) - confidence_for(1)) > (confidence_for(32) - confidence_for(30))


def test_difficulty_thresholds():
    assert difficulty_for_mastery(0.1) == "easy"
    assert difficulty_for_mastery(0.45) == "medium"
    assert difficulty_for_mastery(0.9) == "hard"
    # No history starts at medium: an unknown user is not assumed to be weak.
    assert difficulty_for_mastery(None) == "medium"


# --- answer normalisation ---------------------------------------------------


def test_normalise_answer_accepts_every_option_form():
    for form in ("B", "b", "B.", "B) foo", "B - foo", "b. foo"):
        assert normalise_answer(form) == "B", form


def test_normalise_answer_falls_back_to_text():
    assert normalise_answer("  Dynamic   Programming ") == "dynamic programming"
    assert normalise_answer(None) == ""
    assert normalise_answer("   ") == ""


def test_grade_is_server_side_and_position_based():
    result = grade(["A", "B", "C"], ["A", "C", "C"])
    assert (result.correct, result.total) == (2, 3)
    assert abs(result.score - 2 / 3) < 1e-9


def test_grade_handles_missing_answers():
    result = grade(["A"], ["A", "B", "C"])
    assert result.correct == 1
    assert result.total == 3
