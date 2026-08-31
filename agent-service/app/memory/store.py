"""The MemoryStore contract.

This is the shared memory that makes PrepCrew a crew rather than four unrelated
prompt templates. Every agent reads and writes through this interface and
nothing else: no agent imports faiss, no agent writes SQL. That is what allows
the vector backend to be swapped, re-versioned or rebuilt without touching a
single line of agent logic.

Two stores sit behind it:

* a **structured** store (PostgreSQL) for anything queried by relationship or
  over time — trends, history, feedback;
* a **semantic** store (FAISS) for similarity — "have I already asked something
  like this?"

Most methods write to both, which is why they live behind one interface rather
than being two separate dependencies.
"""

from __future__ import annotations

from typing import Protocol, runtime_checkable

from .types import InterviewFeedback, QuestionRecord, SimilarQuestion, WeakArea


@runtime_checkable
class MemoryStore(Protocol):
    # -- weakness model -----------------------------------------------------

    async def store_weak_area(self, user_id: str, weak_area: WeakArea) -> WeakArea:
        """Fold an observation into the user's weakness model.

        Implementations merge rather than overwrite: mastery is an exponentially
        weighted moving average, so a single bad session cannot erase months of
        progress and a single lucky guess cannot hide a real gap.
        """

    async def get_weak_areas(self, user_id: str, limit: int = 20) -> list[WeakArea]:
        """Weakest areas first."""

    async def get_weak_area(self, user_id: str, topic: str, subtopic: str) -> WeakArea | None:
        """Exact lookup, used to decide whether a drill actually moved the needle."""

    # -- question history / de-duplication ----------------------------------

    async def store_question_history(self, user_id: str, question: QuestionRecord) -> str:
        """Record an issued question. Returns its id."""

    async def get_similar_questions(
        self,
        user_id: str,
        text: str,
        *,
        limit: int = 5,
        min_similarity: float = 0.0,
    ) -> list[SimilarQuestion]:
        """Nearest previously-issued questions by meaning, most similar first."""

    def similarity(self, text_a: str, text_b: str) -> float:
        """Cosine similarity between two texts, in [-1, 1].

        Exists so an agent can de-duplicate a batch it is still building, before
        anything is stored. Searching the index would miss these: they are not
        in it yet.
        """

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
        """Persist a structured assessment and fold it into the weakness model."""

    async def get_interview_feedback(self, user_id: str, limit: int = 10) -> list[dict]:
        """Most recent feedback first, for the dashboard."""

    # -- read models the agents need ----------------------------------------

    async def get_recent_accuracy(self, user_id: str, *, window: int = 5) -> float | None:
        """Mean score over the last `window` completed sessions, or None.

        The Drill Sergeant uses this to set difficulty. Returning None means
        "no history yet", which callers must handle by starting easy rather
        than by assuming a default score.
        """

    async def get_recent_questions(
        self, user_id: str, *, topic: str | None = None, limit: int = 20
    ) -> list[QuestionRecord]:
        """Recent issued questions, newest first."""

    # -- lifecycle ----------------------------------------------------------

    async def close(self) -> None:
        """Release connections and flush the vector index."""
