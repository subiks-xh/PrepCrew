"""The Diagnostician, with the LLM replaced by the shipped deterministic provider."""

import pytest
from pydantic import ValidationError

from app.agents.diagnostician import QuizAnswer
from app.agents.schemas import DiagnosedWeakArea, DiagnosisOutput

pytestmark = pytest.mark.asyncio

USER = "u_test"


def answers():
    return [
        QuizAnswer(prompt="Max value with weight cap?", subtopic="knapsack variants", given="greedy", expected="DP over capacity", correct=False),
        QuizAnswer(prompt="Space optimise 0/1 knapsack?", subtopic="knapsack variants", given="2D", expected="1D reverse", correct=False),
        QuizAnswer(prompt="Coin change?", subtopic="unbounded knapsack", given="recursion", expected="tabulation", correct=False),
        QuizAnswer(prompt="LCS?", subtopic="sequence alignment", given="2D table", expected="2D table", correct=True),
    ]


async def test_produces_specific_subtopics_not_topics(diagnostician):
    result = await diagnostician.diagnose(user_id=USER, answers=answers(), topic="Dynamic Programming")
    assert result.diagnosis.weak_areas
    for area in result.diagnosis.weak_areas:
        assert area.subtopic.lower() != area.topic.lower()
        assert len(area.subtopic) > len("DP")


async def test_every_weakness_carries_evidence(diagnostician):
    result = await diagnostician.diagnose(user_id=USER, answers=answers(), topic="Dynamic Programming")
    for area in result.diagnosis.weak_areas:
        assert len(area.evidence) >= 10
        assert len(area.recommendation) >= 10


async def test_only_missed_subtopics_are_reported(diagnostician):
    result = await diagnostician.diagnose(user_id=USER, answers=answers(), topic="Dynamic Programming")
    reported = {a.subtopic.lower() for a in result.diagnosis.weak_areas}
    assert "sequence alignment" not in reported, "the candidate got that one right"


async def test_writes_through_to_shared_memory(diagnostician, store):
    result = await diagnostician.diagnose(user_id=USER, answers=answers(), topic="Dynamic Programming")
    assert result.updated_areas
    stored = await store.get_weak_areas(USER)
    assert len(stored) == len(result.updated_areas)


async def test_mastery_reflects_the_actual_answers(diagnostician):
    result = await diagnostician.diagnose(user_id=USER, answers=answers(), topic="Dynamic Programming")
    for area in result.diagnosis.weak_areas:
        assert 0.0 <= area.mastery <= 0.5, "everything reported was answered incorrectly"


async def test_tracks_improvement_across_sessions(diagnostician, store):
    await diagnostician.diagnose(user_id=USER, answers=answers(), topic="Dynamic Programming")
    before = await store.get_weak_areas(USER)

    # The candidate now gets the same subtopics right.
    fixed = [
        QuizAnswer(prompt="Max value with weight cap?", subtopic="knapsack variants", given="DP", expected="DP over capacity", correct=True),
        QuizAnswer(prompt="Coin change?", subtopic="unbounded knapsack", given="tabulation", expected="tabulation", correct=True),
    ]
    result = await diagnostician.diagnose(user_id=USER, answers=fixed, topic="Dynamic Programming")

    assert any(a.trend == "improving" for a in result.updated_areas)
    after = await store.get_weak_areas(USER)
    assert min(a.mastery for a in after) > min(a.mastery for a in before)


async def test_tracks_regression_across_sessions(diagnostician, store):
    good = [QuizAnswer(prompt="LCS?", subtopic="sequence alignment", given="2D", expected="2D", correct=True)]
    await diagnostician.diagnose(user_id=USER, answers=good, topic="DP")
    await diagnostician.diagnose(user_id=USER, answers=good, topic="DP")

    bad = [QuizAnswer(prompt="LCS?", subtopic="sequence alignment", given="guess", expected="2D", correct=False)]
    result = await diagnostician.diagnose(user_id=USER, answers=bad, topic="DP")
    assert any(a.trend == "regressing" for a in result.updated_areas)


async def test_refuses_to_run_with_no_answers(diagnostician):
    with pytest.raises(ValueError, match="at least one answer"):
        await diagnostician.diagnose(user_id=USER, answers=[], topic="DP")


async def test_rediagnose_reads_history_not_a_new_quiz(diagnostician):
    await diagnostician.diagnose(user_id=USER, answers=answers(), topic="Dynamic Programming")
    result = await diagnostician.rediagnose_from_history(user_id=USER, topic="Dynamic Programming")
    assert result.diagnosis.weak_areas
    assert "recorded attempts" in result.diagnosis.weak_areas[0].evidence


# --------------------------------------------------------------- schema guards --


def test_schema_rejects_a_subtopic_that_restates_the_topic():
    with pytest.raises(ValidationError, match="narrower than the topic"):
        DiagnosedWeakArea(
            topic="Dynamic Programming",
            subtopic="dynamic programming",
            mastery=0.2,
            evidence="answered greedily where a DP over capacity was required",
            recommendation="practise capacity-based state design",
        )


def test_schema_dedupes_repeated_weak_areas():
    payload = dict(
        summary="Two gaps found in the session, both around knapsack state design.",
        weak_areas=[
            {"topic": "DP", "subtopic": "knapsack variants", "mastery": 0.1,
             "evidence": "answered greedily on both knapsack questions", "recommendation": "drill capacity state design"},
            {"topic": "DP", "subtopic": "Knapsack Variants", "mastery": 0.2,
             "evidence": "same subtopic reported twice by the model", "recommendation": "drill capacity state design"},
        ],
        strengths=[],
    )
    output = DiagnosisOutput.model_validate(payload)
    assert len(output.weak_areas) == 1


def test_schema_caps_the_number_of_weak_areas():
    with pytest.raises(ValidationError):
        DiagnosisOutput.model_validate(
            {
                "summary": "many gaps",
                "weak_areas": [
                    {"topic": "T", "subtopic": f"subtopic number {i} here", "mastery": 0.1,
                     "evidence": "evidence for this gap is long enough", "recommendation": "do the thing"}
                    for i in range(10)
                ],
            }
        )


def test_schema_rejects_out_of_range_mastery():
    with pytest.raises(ValidationError):
        DiagnosedWeakArea(
            topic="T", subtopic="a real subtopic", mastery=1.5,
            evidence="evidence", recommendation="recommendation",
        )
