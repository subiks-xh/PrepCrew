"""The Drill Sergeant. De-duplication is the thing under test."""

import pytest

from app.agents.drill_sergeant import DrillExhausted
from app.memory.types import QuestionRecord, WeakArea

pytestmark = pytest.mark.asyncio

USER = "u_test"


async def _seed_weak_area(store, topic="Graphs", subtopic="cycle detection", mastery=0.1):
    await store.store_weak_area(
        USER, WeakArea(topic=topic, subtopic=subtopic, mastery=mastery, confidence=0.5, samples=1)
    )


async def test_targets_the_weakest_area_from_memory(drill, store):
    await _seed_weak_area(store, mastery=0.9)
    await _seed_weak_area(store, subtopic="topological sort", mastery=0.05)

    result = await drill.generate(user_id=USER, count=3)
    assert result.auto_selected is True
    assert result.subtopic == "topological sort"


async def test_honours_an_explicit_topic(drill, store):
    await _seed_weak_area(store)
    result = await drill.generate(user_id=USER, topic="Graphs", count=2)
    assert result.auto_selected is False
    assert result.topic == "Graphs"


async def test_difficulty_follows_measured_performance(drill, store):
    # Very low mastery -> easy reps, not a hard question they will fail.
    await _seed_weak_area(store, mastery=0.05)
    assert (await drill.generate(user_id=USER, count=1)).difficulty == "easy"


async def test_does_not_repeat_a_question_from_history(drill, store):
    await _seed_weak_area(store)
    await store.store_question_history(
        USER, QuestionRecord(prompt="Which invariant must hold for cycle detection to stay correct after an insert?", topic="Graphs", subtopic="cycle detection")
    )
    result = await drill.generate(user_id=USER, count=3)
    for question in result.questions:
        assert question.prompt != "Which invariant must hold for cycle detection to stay correct after an insert?"


async def test_rejects_a_near_duplicate_rather_than_an_exact_one(drill, store):
    """Vector similarity, not string equality: a reworded question is still a repeat."""
    await _seed_weak_area(store)
    original = "Which invariant must hold for cycle detection to stay correct after an insert?"
    await store.store_question_history(
        USER, QuestionRecord(prompt=original, topic="Graphs", subtopic="cycle detection")
    )
    paraphrase = "Which invariant must hold for cycle detection to stay correct after inserting?"
    similarity = store.similarity(original, paraphrase)
    assert similarity >= 0.62, f"test premise broken: similarity was {similarity:.3f}"

    result = await drill.generate(user_id=USER, count=3)
    assert result.duplicates_rejected >= 1


async def test_no_duplicate_within_a_single_batch(drill, store):
    await _seed_weak_area(store)
    result = await drill.generate(user_id=USER, count=3)
    prompts = [q.prompt for q in result.questions]
    assert len(set(prompts)) == len(prompts)


async def test_records_what_it_issued(drill, store):
    await _seed_weak_area(store)
    result = await drill.generate(user_id=USER, count=2)
    history = await store.get_recent_questions(USER)
    assert len(history) == 2
    assert {q.prompt for q in history} == {q.prompt for q in result.questions}


async def test_second_drill_differs_from_the_first(drill, store):
    await _seed_weak_area(store)
    first = await drill.generate(user_id=USER, count=3)
    second = await drill.generate(user_id=USER, count=3)
    first_prompts = {q.prompt for q in first.questions}
    assert not (first_prompts & {q.prompt for q in second.questions})


async def test_raises_when_there_is_nothing_to_target(drill):
    with pytest.raises(DrillExhausted, match="No weak areas"):
        await drill.generate(user_id=USER, count=2)


async def test_raises_rather_than_looping_when_everything_collides(drill, store):
    await _seed_weak_area(store)
    # Saturate the history until the generator cannot produce anything new. It
    # must raise rather than loop or hand back a repeat.
    with pytest.raises(DrillExhausted):
        for _ in range(40):
            await drill.generate(user_id=USER, count=1)


async def test_questions_are_validated(drill, store):
    await _seed_weak_area(store)
    result = await drill.generate(user_id=USER, count=3)
    for question in result.questions:
        assert 2 <= len(question.options) <= 6
        assert 0 <= question.correct_index < len(question.options)
        assert len(set(question.options)) == len(question.options)
        assert question.explanation
