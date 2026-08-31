"""The Interviewer: follow-ups from real answers, and memory-driven probes."""

import pytest

from app.agents.interviewer import InterviewState
from app.memory.types import WeakArea

pytestmark = pytest.mark.asyncio

USER = "u_test"


def state(session_id="iv1"):
    return InterviewState(
        session_id=session_id,
        user_id=USER,
        target_company="Acme Corp",
        interview_type="technical",
    )


async def test_opens_with_a_broad_question(interviewer):
    result = await interviewer.start(user_id=USER, session_id="iv1", state=state())
    assert result.message
    assert result.probed_weak_area is False
    assert result.turn_index == 1


async def test_follow_up_references_the_actual_answer(interviewer):
    st = state()
    await interviewer.start(user_id=USER, session_id="iv1", state=st)
    answer = "I built a distributed task queue using Redis streams and idempotency keys"
    result = await interviewer.respond(user_id=USER, state=st, user_message=answer)
    # A scripted question list would not contain the candidate's own words.
    assert any(word in result.message.lower() for word in ("distributed", "task", "queue", "redis", "streams", "idempotency"))


async def test_does_not_probe_on_the_first_exchange(interviewer, store):
    await store.store_weak_area(USER, WeakArea(topic="Graphs", subtopic="cycle detection", mastery=0.1, confidence=0.5, samples=1))
    st = state()
    await interviewer.start(user_id=USER, session_id="iv1", state=st)
    result = await interviewer.respond(user_id=USER, state=st, user_message="I worked on graph algorithms")
    assert result.probed_weak_area is False


async def test_probes_a_stored_weak_area_and_says_so(interviewer, store):
    """The behaviour that only shared memory makes possible."""
    await store.store_weak_area(
        USER, WeakArea(topic="Graphs", subtopic="cycle detection in a directed graph", mastery=0.1, confidence=0.5, samples=1)
    )
    st = state()
    await interviewer.start(user_id=USER, session_id="iv1", state=st)

    probed = None
    for turn in range(1, 6):
        result = await interviewer.respond(user_id=USER, state=st, user_message=f"answer number {turn} with detail")
        if result.probed_weak_area:
            probed = result
            break

    assert probed is not None, "interviewer never probed a stored weak area"
    assert probed.probed_topic == "Graphs: cycle detection in a directed graph"
    assert "cycle detection" in probed.message.lower()


async def test_never_probes_when_memory_is_empty(interviewer):
    st = state()
    await interviewer.start(user_id=USER, session_id="iv1", state=st)
    for turn in range(1, 7):
        result = await interviewer.respond(user_id=USER, state=st, user_message=f"answer {turn} with some reasoning")
        assert result.probed_weak_area is False, "must not pretend to remember something it does not"


async def test_probe_is_occasional_not_every_turn(interviewer, store):
    await store.store_weak_area(USER, WeakArea(topic="Graphs", subtopic="cycle detection", mastery=0.1, confidence=0.5, samples=1))
    st = state()
    await interviewer.start(user_id=USER, session_id="iv1", state=st)
    probes = 0
    turns = 6
    for turn in range(turns):
        result = await interviewer.respond(user_id=USER, state=st, user_message=f"answer {turn} with detail")
        probes += int(result.probed_weak_area)
    assert 0 < probes < turns


async def test_feedback_is_structured_and_stored(interviewer, store):
    st = state()
    await interviewer.start(user_id=USER, session_id="iv1", state=st)
    for turn in range(3):
        await interviewer.respond(
            user_id=USER, state=st,
            user_message=f"I reduced p99 latency from 420ms to 90ms because I added a cache layer, complexity O(1)",
        )
    result = await interviewer.conclude(user_id=USER, state=st)

    assert 0.0 <= result.feedback.score <= 1.0
    assert result.feedback.strengths
    assert result.feedback.improvements
    assert result.feedback.recommendation

    rows = await store.get_interview_feedback(USER)
    assert rows, "feedback was not persisted"
    assert rows[0]["score"] == pytest.approx(result.feedback.score)


async def test_a_richer_answer_scores_higher_than_a_thin_one(interviewer, store):
    thin = state("iv_thin")
    await interviewer.start(user_id=USER, session_id="iv_thin", state=thin)
    for _ in range(3):
        await interviewer.respond(user_id=USER, state=thin, user_message="yeah it was fine")
    thin_result = await interviewer.conclude(user_id=USER, state=thin)

    rich = state("iv_rich")
    await interviewer.start(user_id=USER, session_id="iv_rich", state=rich)
    for _ in range(3):
        await interviewer.respond(
            user_id=USER, state=rich,
            user_message="I cut p99 latency from 420ms to 90ms by adding a write-through cache, "
                         "because profiling showed 70% of time in the database; the trade-off was staleness",
        )
    rich_result = await interviewer.conclude(user_id=USER, state=rich)

    assert rich_result.feedback.score > thin_result.feedback.score


async def test_exchanges_are_counted(interviewer):
    st = state()
    await interviewer.start(user_id=USER, session_id="iv1", state=st)
    for turn in range(4):
        result = await interviewer.respond(user_id=USER, state=st, user_message=f"answer {turn} with detail")
    assert result.turn_index == 5
    assert st.turn_index == 5
