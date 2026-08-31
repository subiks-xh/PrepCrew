"""Shared fixtures.

These tests run against real infrastructure: a real PostgreSQL database and real
FAISS indexes on disk. Only the LLM is replaced, and it is replaced with the
same deterministic provider the app ships — not a bespoke fake — so the code
under test is the code that runs in production.
"""

from __future__ import annotations

import asyncio
import os
import pathlib
import shutil
import sys

import asyncpg
import pytest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))

ADMIN_DSN = os.environ.get("TEST_ADMIN_DSN", "postgresql://postgres:@127.0.0.1:5432/postgres")
TEST_DB = os.environ.get("TEST_DATABASE_NAME", "prepcrew_test")
MIGRATION = (
    pathlib.Path(__file__).resolve().parents[2]
    / "backend"
    / "prisma"
    / "migrations"
    / "20260831000000_init"
    / "migration.sql"
)

from app.agents.diagnostician import Diagnostician  # noqa: E402
from app.agents.drill_sergeant import DrillSergeant  # noqa: E402
from app.agents.interviewer import Interviewer  # noqa: E402
from app.agents.resume_reviewer import ResumeReviewer  # noqa: E402
from app.embeddings import HashedNgramEmbedder  # noqa: E402
from app.llm.mock import MockProvider  # noqa: E402
from app.memory.hybrid import HybridMemoryStore  # noqa: E402
from app.memory.postgres import PostgresStore  # noqa: E402


@pytest.fixture(scope="session")
def event_loop():
    loop = asyncio.new_event_loop()
    yield loop
    loop.close()


@pytest.fixture(scope="session")
def database_url() -> str:
    return f"postgresql://postgres:@127.0.0.1:5432/{TEST_DB}"


@pytest.fixture(scope="session", autouse=True)
def _provision_database(database_url: str) -> None:
    """Create the test database and apply the committed Prisma migration.

    Applying the real migration file means a schema that drifts from
    schema.prisma fails here rather than in production.
    """

    async def run() -> None:
        admin = await asyncpg.connect(ADMIN_DSN)
        await admin.execute(f'DROP DATABASE IF EXISTS "{TEST_DB}"')
        await admin.execute(f'CREATE DATABASE "{TEST_DB}"')
        await admin.close()

        conn = await asyncpg.connect(database_url)
        await conn.execute(MIGRATION.read_text())
        await conn.close()

    asyncio.run(run())


@pytest.fixture
async def store(database_url: str, tmp_path):
    """A HybridMemoryStore over the real database and a throwaway index dir."""
    structured = await PostgresStore.connect(database_url, min_size=1, max_size=4)
    async with structured._pool.acquire() as conn:
        for table in (
            "quiz_answers",
            "quiz_questions",
            "quiz_sessions",
            "interview_exchanges",
            "interview_sessions",
            "resume_reviews",
            "question_history",
            "weak_areas",
            "refresh_tokens",
            "agent_jobs",
            "users",
        ):
            await conn.execute(f'DELETE FROM "{table}"')
        await conn.execute(
            "INSERT INTO users (id, email, name, \"passwordHash\", \"updatedAt\") "
            "VALUES ('u_test', 'test@prepcrew.dev', 'Test', 'x', now())"
        )

    memory = HybridMemoryStore.build(
        structured=structured,
        embedder=HashedNgramEmbedder(dim=256),
        data_dir=tmp_path / "faiss",
    )
    yield memory
    await memory.close()


@pytest.fixture
def llm() -> MockProvider:
    return MockProvider()


@pytest.fixture
def diagnostician(llm, store) -> Diagnostician:
    return Diagnostician(llm=llm, memory=store)


@pytest.fixture
def drill(llm, store) -> DrillSergeant:
    return DrillSergeant(llm=llm, memory=store, dedup_threshold=0.62)


@pytest.fixture
def interviewer(llm, store) -> Interviewer:
    return Interviewer(llm=llm, memory=store, probe_every=3, max_exchanges=8)


@pytest.fixture
def resume_reviewer(llm) -> ResumeReviewer:
    return ResumeReviewer(llm=llm)


USER = "u_test"


@pytest.fixture(autouse=True)
def _clean_index_dir():
    yield
    shutil.rmtree("/tmp/faiss-data-tests", ignore_errors=True)
