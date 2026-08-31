"""Application container.

Everything is constructed here once and injected into the routes. Nothing does
module-level I/O, which is what lets a test build the same object graph against
a throwaway database and a deterministic provider.
"""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path

from .config import Settings
from .embeddings import Embedder, build_embedder
from .llm.base import LLMProvider
from .llm.factory import build_provider
from .logging import get_logger
from .memory.hybrid import HybridMemoryStore
from .memory.postgres import PostgresStore
from .agents.diagnostician import Diagnostician
from .agents.drill_sergeant import DrillSergeant
from .agents.interviewer import Interviewer
from .agents.resume_reviewer import ResumeReviewer

logger = get_logger(__name__)


@dataclass
class Services:
    settings: Settings
    llm: LLMProvider
    embedder: Embedder
    memory: HybridMemoryStore
    diagnostician: Diagnostician
    drill_sergeant: DrillSergeant
    interviewer: Interviewer
    resume_reviewer: ResumeReviewer

    async def close(self) -> None:
        await self.memory.close()


async def build_services(settings: Settings) -> Services:
    """Wire the whole agent service. Raises if it cannot be configured."""
    if not settings.database_url:
        raise RuntimeError("DATABASE_URL is required to start the agent service")

    llm = build_provider(settings)
    embedder = build_embedder(settings.embedding_provider, settings.embedding_dim)

    structured = await PostgresStore.connect(settings.database_url)
    memory = HybridMemoryStore.build(
        structured=structured,
        embedder=embedder,
        data_dir=Path(settings.faiss_data_dir),
    )

    logger.info(
        "services.ready",
        llm=llm.name,
        embedder=embedder.id,
        dim=embedder.dim,
        faiss_dir=str(settings.faiss_data_dir),
    )

    return Services(
        settings=settings,
        llm=llm,
        embedder=embedder,
        memory=memory,
        diagnostician=Diagnostician(llm=llm, memory=memory),
        drill_sergeant=DrillSergeant(
            llm=llm,
            memory=memory,
            dedup_threshold=settings.dedup_similarity_threshold,
        ),
        interviewer=Interviewer(
            llm=llm,
            memory=memory,
            probe_every=settings.interview_probe_every,
            max_exchanges=settings.max_interview_exchanges,
        ),
        resume_reviewer=ResumeReviewer(llm=llm),
    )
