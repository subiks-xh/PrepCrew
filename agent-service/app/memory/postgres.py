"""Structured half of the memory: PostgreSQL over asyncpg.

Prisma owns the DDL (backend/prisma). This module only ever issues DML against
those tables, so table and column names here are part of the contract between
the Node and Python services — see docs/adr/0003.
"""

from __future__ import annotations

import json
import secrets
import time
from datetime import datetime, timezone
from typing import Any

import asyncpg

from ..scoring import blend_mastery, confidence_for
from .types import InterviewFeedback, QuestionRecord, WeakArea

# cuid() is applied by Prisma on the Node side. Rows written from Python need an
# id of the same shape, or they sort differently in mixed listings.
_BASE36 = "0123456789abcdefghijklmnopqrstuvwxyz"


def new_id() -> str:
    """A cuid-shaped id: sortable-ish prefix, collision-resistant suffix."""
    millis = int(time.time() * 1000)
    stamp = ""
    while millis:
        stamp = _BASE36[millis % 36] + stamp
        millis //= 36
    tail = "".join(secrets.choice(_BASE36) for _ in range(12))
    return f"c{stamp or '0'}{tail}"


def _utcnow() -> datetime:
    """Naive UTC.

    Prisma maps DateTime to PostgreSQL `timestamp(3)` (no time zone) and writes
    naive UTC. asyncpg rejects a mix of offset-aware and naive values against
    those columns, so this service matches Prisma's convention rather than
    fighting it. Everything is UTC by definition.
    """
    return datetime.now(timezone.utc).replace(tzinfo=None)


class PostgresStore:
    """Relational memory. Owns trends, history and structured feedback."""

    def __init__(self, pool: asyncpg.Pool) -> None:
        self._pool = pool

    @classmethod
    async def connect(cls, dsn: str, *, min_size: int = 1, max_size: int = 10) -> "PostgresStore":
        pool = await asyncpg.create_pool(dsn, min_size=min_size, max_size=max_size)
        return cls(pool)

    async def close(self) -> None:
        await self._pool.close()

    # ------------------------------------------------------------- weak areas

    async def store_weak_area(self, user_id: str, weak_area: WeakArea) -> WeakArea:
        """Merge an observation into the weakness model with an EMA.

        `weak_area.mastery` is the *observed* mastery from this session, not a
        value to store verbatim. The stored value blends it with history so one
        bad session cannot erase progress and one lucky guess cannot hide a gap.
        """
        async with self._pool.acquire() as conn:
            existing = await conn.fetchrow(
                'SELECT mastery, confidence, samples FROM weak_areas '
                'WHERE "userId" = $1 AND topic = $2 AND subtopic = $3',
                user_id,
                weak_area.topic,
                weak_area.subtopic,
            )

            previous = float(existing["mastery"]) if existing else None
            samples = int(existing["samples"]) if existing else 0

            # weak_area.mastery is the observation for this session. Blending
            # it with history is what makes the model stable over time.
            blended = blend_mastery(previous, weak_area.mastery)
            new_samples = samples + max(1, weak_area.samples)
            confidence = confidence_for(new_samples)

            row = await conn.fetchrow(
                """
                INSERT INTO weak_areas
                    (id, "userId", topic, subtopic, mastery, confidence,
                     samples, "prevMastery", "lastSeen", "createdAt", "updatedAt")
                VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$9,$9)
                ON CONFLICT ("userId", topic, subtopic) DO UPDATE SET
                    mastery     = EXCLUDED.mastery,
                    confidence  = EXCLUDED.confidence,
                    samples     = EXCLUDED.samples,
                    "prevMastery" = weak_areas.mastery,
                    "lastSeen"  = EXCLUDED."lastSeen",
                    "updatedAt" = EXCLUDED."updatedAt"
                RETURNING mastery, confidence, samples, "prevMastery", "lastSeen"
                """,
                new_id(),
                user_id,
                weak_area.topic,
                weak_area.subtopic,
                blended,
                confidence,
                new_samples,
                float(existing["mastery"]) if existing else blended,
                _utcnow(),
            )

            return WeakArea(
                topic=weak_area.topic,
                subtopic=weak_area.subtopic,
                mastery=float(row["mastery"]),
                confidence=float(row["confidence"]),
                samples=int(row["samples"]),
                prev_mastery=float(row["prevMastery"]),
                last_seen=row["lastSeen"],
            )

    async def get_weak_areas(self, user_id: str, limit: int = 20) -> list[WeakArea]:
        rows = await self._pool.fetch(
            """
            SELECT topic, subtopic, mastery, confidence, samples, "prevMastery", "lastSeen"
            FROM weak_areas WHERE "userId" = $1
            ORDER BY mastery ASC, samples DESC
            LIMIT $2
            """,
            user_id,
            limit,
        )
        return [self._row_to_weak_area(row) for row in rows]

    async def get_weak_area(self, user_id: str, topic: str, subtopic: str) -> WeakArea | None:
        row = await self._pool.fetchrow(
            """
            SELECT topic, subtopic, mastery, confidence, samples, "prevMastery", "lastSeen"
            FROM weak_areas WHERE "userId" = $1 AND topic = $2 AND subtopic = $3
            """,
            user_id,
            topic,
            subtopic,
        )
        return self._row_to_weak_area(row) if row else None

    @staticmethod
    def _row_to_weak_area(row: asyncpg.Record) -> WeakArea:
        return WeakArea(
            topic=row["topic"],
            subtopic=row["subtopic"],
            mastery=float(row["mastery"]),
            confidence=float(row["confidence"]),
            samples=int(row["samples"]),
            prev_mastery=float(row["prevMastery"]),
            last_seen=row["lastSeen"],
        )

    # -------------------------------------------------------- question history

    async def store_question_history(self, user_id: str, question: QuestionRecord) -> str:
        question_id = question.question_id or new_id()
        await self._pool.execute(
            """
            INSERT INTO question_history
                (id, "userId", "sessionId", topic, subtopic, prompt, difficulty, "embedderId")
            VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
            ON CONFLICT (id) DO NOTHING
            """,
            question_id,
            user_id,
            question.session_id,
            question.topic,
            question.subtopic,
            question.prompt,
            question.difficulty,
            question.embedder_id,
        )
        return question_id

    async def get_recent_questions(
        self, user_id: str, *, topic: str | None = None, limit: int = 20
    ) -> list[QuestionRecord]:
        if topic:
            rows = await self._pool.fetch(
                """
                SELECT id, "sessionId", topic, subtopic, prompt, difficulty, "embedderId"
                FROM question_history
                WHERE "userId" = $1 AND topic = $2
                ORDER BY "createdAt" DESC LIMIT $3
                """,
                user_id,
                topic,
                limit,
            )
        else:
            rows = await self._pool.fetch(
                """
                SELECT id, "sessionId", topic, subtopic, prompt, difficulty, "embedderId"
                FROM question_history
                WHERE "userId" = $1
                ORDER BY "createdAt" DESC LIMIT $2
                """,
                user_id,
                limit,
            )
        return [
            QuestionRecord(
                prompt=row["prompt"],
                topic=row["topic"],
                subtopic=row["subtopic"],
                difficulty=int(row["difficulty"]),
                session_id=row["sessionId"],
                question_id=row["id"],
                embedder_id=row["embedderId"],
            )
            for row in rows
        ]

    async def all_questions(self, user_id: str) -> list[tuple[str, str]]:
        """Every (id, prompt) for a user — the rebuild source for the vector index."""
        rows = await self._pool.fetch(
            'SELECT id, prompt FROM question_history WHERE "userId" = $1 ORDER BY "createdAt"',
            user_id,
        )
        return [(row["id"], row["prompt"]) for row in rows]

    # -------------------------------------------------------------- accuracy

    async def get_recent_accuracy(self, user_id: str, *, window: int = 5) -> float | None:
        rows = await self._pool.fetch(
            """
            SELECT score FROM quiz_sessions
            WHERE "userId" = $1 AND status = 'completed' AND score IS NOT NULL
            ORDER BY "completedAt" DESC NULLS LAST LIMIT $2
            """,
            user_id,
            window,
        )
        if not rows:
            return None
        scores = [float(row["score"]) for row in rows]
        return sum(scores) / len(scores)

    # --------------------------------------------------- interview feedback

    async def store_interview_feedback(
        self,
        user_id: str,
        session_id: str,
        feedback: InterviewFeedback,
        *,
        target_company: str = "",
        interview_type: str = "technical",
    ) -> None:
        """Persist feedback, creating the session row if the caller did not.

        The backend normally creates the session up front. This upsert keeps the
        agent service correct on its own, and means feedback is never silently
        dropped because a row was missing.
        """
        now = _utcnow()
        async with self._pool.acquire() as conn:
            await conn.execute(
                """
                INSERT INTO interview_sessions
                    (id, "userId", "targetCompany", "interviewType", status,
                     exchanges, feedback, score, "startedAt", "completedAt")
                VALUES ($1,$2,$3,$4,'completed',0,$5::jsonb,$6,$7,$7)
                ON CONFLICT (id) DO UPDATE SET
                    feedback      = EXCLUDED.feedback,
                    score         = EXCLUDED.score,
                    status        = 'completed',
                    "completedAt" = COALESCE(interview_sessions."completedAt", EXCLUDED."completedAt")
                """,
                session_id,
                user_id,
                target_company,
                interview_type,
                json.dumps(feedback.to_dict()),
                feedback.score,
                now,
            )

    async def get_interview_feedback(self, user_id: str, limit: int = 10) -> list[dict[str, Any]]:
        rows = await self._pool.fetch(
            """
            SELECT id, "targetCompany", "interviewType", feedback, score, "startedAt"
            FROM interview_sessions
            WHERE "userId" = $1 AND feedback IS NOT NULL
            ORDER BY "completedAt" DESC NULLS LAST LIMIT $2
            """,
            user_id,
            limit,
        )
        out: list[dict[str, Any]] = []
        for row in rows:
            payload = row["feedback"]
            if isinstance(payload, str):
                payload = json.loads(payload)
            out.append(
                {
                    "sessionId": row["id"],
                    "targetCompany": row["targetCompany"],
                    "interviewType": row["interviewType"],
                    "score": float(row["score"]) if row["score"] is not None else None,
                    "startedAt": row["startedAt"].isoformat() if row["startedAt"] else None,
                    **(payload or {}),
                }
            )
        return out
