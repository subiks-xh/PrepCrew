"""The MemoryStore the agents actually receive: structured + semantic.

This is the only object agents are given. It writes to PostgreSQL and FAISS
together so the two can never drift apart in a way the agents have to know
about: a question is always recorded as text *and* as a vector, and the vector
is always rebuildable from the text.
"""

from __future__ import annotations

from dataclasses import replace

from ..embeddings import Embedder
from ..logging import get_logger
from .postgres import PostgresStore
from .semantic import DEFAULT_SIMILARITY_FLOOR, FaissStore
from .types import InterviewFeedback, QuestionRecord, SimilarQuestion, WeakArea

logger = get_logger(__name__)


class HybridMemoryStore:
    """Satisfies the MemoryStore protocol using both backends."""

    def __init__(
        self,
        *,
        structured: PostgresStore,
        semantic: FaissStore,
        embedder: Embedder,
    ) -> None:
        self._structured = structured
        self._semantic = semantic
        self._embedder = embedder

    @classmethod
    def build(cls, *, structured: PostgresStore, embedder: Embedder, data_dir) -> "HybridMemoryStore":
        """Wire the semantic store to Postgres as its rebuild source.

        The closure is the whole versioning strategy: when the embedder changes,
        the semantic store finds a stale manifest and re-embeds every row it can
        read back out of `question_history`.
        """
        semantic = FaissStore(
            embedder=embedder,
            data_dir=data_dir,
            rebuild_source=structured.all_questions,
        )
        return cls(structured=structured, semantic=semantic, embedder=embedder)

    @property
    def embedder_id(self) -> str:
        return self._embedder.id

    # -- weakness model -----------------------------------------------------

    async def store_weak_area(self, user_id: str, weak_area: WeakArea) -> WeakArea:
        stored = await self._structured.store_weak_area(user_id, weak_area)
        logger.info(
            "weak_area.stored",
            user_id=user_id,
            topic=stored.topic,
            subtopic=stored.subtopic,
            mastery=round(stored.mastery, 4),
            prev_mastery=round(stored.prev_mastery, 4),
            trend=stored.trend,
        )
        return stored

    async def get_weak_areas(self, user_id: str, limit: int = 20) -> list[WeakArea]:
        return await self._structured.get_weak_areas(user_id, limit=limit)

    async def get_weak_area(self, user_id: str, topic: str, subtopic: str) -> WeakArea | None:
        return await self._structured.get_weak_area(user_id, topic, subtopic)

    # -- question history ---------------------------------------------------

    async def store_question_history(self, user_id: str, question: QuestionRecord) -> str:
        # Stamp the embedder id here rather than at the call site: the store
        # owns the embedder, so the store is the only thing that knows which
        # model produced the vector.
        stamped = replace(question, embedder_id=self._embedder.id)

        # Load first. A cold start rebuilds the index from question_history, and
        # doing that after the insert would load this very row twice.
        await self._semantic.ensure_loaded(user_id)
        question_id = await self._structured.store_question_history(user_id, stamped)

        await self._semantic.add(
            user_id,
            question_id=question_id,
            text=question.prompt,
        )
        logger.debug(
            "question.stored",
            user_id=user_id,
            question_id=question_id,
            topic=question.topic,
        )
        return question_id

    async def get_similar_questions(
        self,
        user_id: str,
        text: str,
        *,
        limit: int = 5,
        min_similarity: float = DEFAULT_SIMILARITY_FLOOR,
    ) -> list[SimilarQuestion]:
        hits = await self._semantic.search(
            user_id, text, limit=limit, min_similarity=min_similarity
        )
        if not hits:
            return []

        # Resolve the vector hits back to rows. The index holds ids only; the
        # prompt text lives in Postgres, which keeps the index small and means a
        # rebuild never has to touch stored prompts.
        recent = await self._structured.get_recent_questions(user_id, limit=2000)
        by_id = {q.question_id: q for q in recent if q.question_id}

        out: list[SimilarQuestion] = []
        for hit in hits:
            record = by_id.get(hit.question_id)
            out.append(
                SimilarQuestion(
                    question_id=hit.question_id,
                    prompt=record.prompt if record else "",
                    similarity=hit.similarity,
                    topic=record.topic if record else "",
                )
            )
        return out

    def similarity(self, text_a: str, text_b: str) -> float:
        import numpy as np

        vectors = self._embedder.embed([text_a, text_b])
        return float(np.dot(vectors[0], vectors[1]))

    # -- interview feedback -------------------------------------------------

    async def store_interview_feedback(
        self,
        user_id: str,
        session_id: str,
        feedback: InterviewFeedback,
        *,
        target_company: str = "",
        interview_type: str = "technical",
    ) -> None:
        await self._structured.store_interview_feedback(
            user_id,
            session_id,
            feedback,
            target_company=target_company,
            interview_type=interview_type,
        )

        # Fold the interview's verdict into the weakness model too, so an
        # interview that exposed a gap influences the next drill. Interview
        # evidence is weaker than a graded quiz, hence the confidence haircut
        # applied by treating it as a partial sample.
        for area in feedback.weak_areas_probed:
            topic, _, subtopic = area.partition(":")
            if not subtopic:
                topic, subtopic = "Interview", topic
            await self._structured.store_weak_area(
                user_id,
                WeakArea(
                    topic=topic.strip(),
                    subtopic=subtopic.strip(),
                    mastery=max(0.0, 1.0 - feedback.score),
                    confidence=0.2,
                    samples=1,
                ),
            )

        logger.info(
            "interview.feedback.stored",
            user_id=user_id,
            session_id=session_id,
            score=round(feedback.score, 4),
            probed=len(feedback.weak_areas_probed),
        )

    async def get_interview_feedback(self, user_id: str, limit: int = 10) -> list[dict]:
        return await self._structured.get_interview_feedback(user_id, limit=limit)

    # -- read models --------------------------------------------------------

    async def get_recent_accuracy(self, user_id: str, *, window: int = 5) -> float | None:
        return await self._structured.get_recent_accuracy(user_id, window=window)

    async def get_recent_questions(
        self, user_id: str, *, topic: str | None = None, limit: int = 20
    ) -> list[QuestionRecord]:
        return await self._structured.get_recent_questions(user_id, topic=topic, limit=limit)

    # -- maintenance --------------------------------------------------------

    async def rebuild_index(self, user_id: str) -> int:
        count = await self._semantic.rebuild(user_id)
        logger.info("faiss.rebuilt", user_id=user_id, vectors=count, embedder=self._embedder.id)
        return count

    async def index_stats(self, user_id: str) -> dict:
        return {
            "vectors": await self._semantic.size(user_id),
            "embedderId": self._embedder.id,
            "dim": self._embedder.dim,
            "rebuilds": self._semantic.rebuild_count,
        }

    async def close(self) -> None:
        await self._semantic.close()
        await self._structured.close()
