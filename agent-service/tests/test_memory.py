"""Shared memory: the differentiator. Real Postgres, real FAISS."""

import pytest

from app.embeddings import HashedNgramEmbedder
from app.memory.hybrid import HybridMemoryStore
from app.memory.postgres import PostgresStore
from app.memory.semantic import INDEX_VERSION
from app.memory.types import InterviewFeedback, QuestionRecord, WeakArea

pytestmark = pytest.mark.asyncio


async def test_store_weak_area_applies_an_ema_not_an_overwrite(store):
    USER = "u_test"
    await store.store_weak_area(
        USER, WeakArea(topic="Graphs", subtopic="cycle detection", mastery=0.9, confidence=0.5, samples=1)
    )
    first = await store.get_weak_area(USER, "Graphs", "cycle detection")
    assert first.mastery == pytest.approx(0.82, abs=1e-6)  # cold start: 0.1 + 0.8*0.9

    # One terrible session must not erase the progress above.
    second = await store.store_weak_area(
        USER, WeakArea(topic="Graphs", subtopic="cycle detection", mastery=0.0, confidence=0.5, samples=1)
    )
    # 0.6 of the previous estimate survives a zero-mastery session.
    assert second.mastery == pytest.approx(0.82 * 0.6, abs=1e-6)
    assert second.mastery > 0.4
    assert second.trend == "regressing"
    assert second.prev_mastery == pytest.approx(first.mastery, abs=1e-6)


async def test_improvement_is_visible_as_a_positive_trend(store):
    USER = "u_test"
    await store.store_weak_area(USER, WeakArea(topic="Trees", subtopic="LCA", mastery=0.0, confidence=0.2, samples=1))
    before = await store.get_weak_area(USER, "Trees", "LCA")
    after = await store.store_weak_area(USER, WeakArea(topic="Trees", subtopic="LCA", mastery=1.0, confidence=0.4, samples=1))
    assert after.mastery > before.mastery
    assert after.trend == "improving"


async def test_get_weak_areas_is_ordered_weakest_first(store):
    USER = "u_test"
    for subtopic, mastery in (("strong area", 1.0), ("weak area", 0.0), ("middle", 0.5)):
        await store.store_weak_area(USER, WeakArea(topic="T", subtopic=subtopic, mastery=mastery, confidence=0.5, samples=1))
    areas = await store.get_weak_areas(USER)
    assert [a.subtopic for a in areas] == ["weak area", "middle", "strong area"]


async def test_question_history_writes_to_both_stores(store):
    USER = "u_test"
    qid = await store.store_question_history(
        USER, QuestionRecord(prompt="Explain the CAP theorem trade-off", topic="Distributed Systems")
    )
    assert qid

    rows = await store.get_recent_questions(USER)
    assert len(rows) == 1
    assert rows[0].prompt == "Explain the CAP theorem trade-off"
    assert rows[0].embedder_id == store.embedder_id

    stats = await store.index_stats(USER)
    assert stats["vectors"] == 1
    assert stats["dim"] == 256


async def test_get_similar_questions_ranks_by_meaning(store):
    USER = "u_test"
    await store.store_question_history(USER, QuestionRecord(prompt="What is the time complexity of quicksort in the worst case?", topic="Sorting"))
    await store.store_question_history(USER, QuestionRecord(prompt="Describe the TCP three-way handshake in detail", topic="Networking"))

    hits = await store.get_similar_questions(USER, "Worst case running time of quicksort?", limit=2, min_similarity=0.2)
    assert hits, "expected at least one match"
    assert "quicksort" in hits[0].prompt.lower()
    assert hits[0].similarity >= hits[-1].similarity


async def test_similarity_compares_two_unstored_texts(store):
    high = store.similarity("knapsack space optimisation", "space optimisation for knapsack")
    low = store.similarity("knapsack space optimisation", "explain SQL window functions")
    assert high > low
    assert high > 0.6


async def test_interview_feedback_folds_into_the_weakness_model(store):
    USER = "u_test"
    await store.store_interview_feedback(
        USER,
        "session-x",
        InterviewFeedback(score=0.4, strengths=["clear"], improvements=["depth"], weak_areas_probed=["Graphs: shortest path"], recommendation="Practise more"),
    )
    # The interview exposed a gap, so the drill agent must now be able to see it.
    areas = await store.get_weak_areas(USER)
    assert any(a.topic == "Graphs" and a.subtopic == "shortest path" for a in areas)


async def test_recent_accuracy_is_none_without_history(store):
    # Callers must distinguish "no data" from "scored zero".
    assert await store.get_recent_accuracy("u_test") is None


# ----------------------------------------------------------------- index versioning


async def test_index_rebuilds_when_the_embedder_changes(store, database_url, tmp_path):
    """The migration path: change the embedding model, the index follows."""
    USER = "u_test"
    await store.store_question_history(USER, QuestionRecord(prompt="Explain memoisation versus tabulation", topic="DP"))
    await store.store_question_history(USER, QuestionRecord(prompt="Describe Dijkstra's algorithm", topic="Graphs"))
    assert (await store.index_stats(USER))["vectors"] == 2

    # A different dimension means a different embedder id, which is exactly what
    # happens when someone switches embedding model.
    structured = await PostgresStore.connect(database_url, min_size=1, max_size=2)
    rebuilt = HybridMemoryStore.build(
        structured=structured,
        embedder=HashedNgramEmbedder(dim=512),
        data_dir=tmp_path / "faiss",
    )
    try:
        stats = await rebuilt.index_stats(USER)
        # Rebuilt from the relational rows, not silently served from a stale file.
        assert stats["vectors"] == 2
        assert stats["embedderId"].endswith("d512")
        assert stats["rebuilds"] == 1

        hits = await rebuilt.get_similar_questions(USER, "memoisation or tabulation?", limit=1, min_similarity=0.2)
        assert hits and "memoisation" in hits[0].prompt.lower()
    finally:
        await rebuilt.close()


async def test_explicit_rebuild_recreates_every_vector(store):
    USER = "u_test"
    for prompt in ("first question about graphs", "second question about trees", "third about hashing"):
        await store.store_question_history(USER, QuestionRecord(prompt=prompt, topic="T"))
    count = await store.rebuild_index(USER)
    assert count == 3
    assert (await store.index_stats(USER))["vectors"] == 3


async def test_manifest_records_version_and_embedder(store, tmp_path):
    import json

    USER = "u_test"
    await store.store_question_history(USER, QuestionRecord(prompt="a question about sorting", topic="Sorting"))
    manifest = json.loads((tmp_path / "faiss" / USER / "meta.json").read_text())
    assert manifest["version"] == INDEX_VERSION
    assert manifest["embedderId"] == store.embedder_id
    assert len(manifest["ids"]) == 1
