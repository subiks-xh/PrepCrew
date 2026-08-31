"""Semantic half of the memory: FAISS.

Nothing outside this module imports faiss. Agents ask the MemoryStore for
"similar questions" and never learn that a vector index exists, which is what
lets the index be re-versioned, moved to a managed vector database, or rebuilt
from scratch without touching agent code.

Index versioning
----------------
Each user's index lives in `{data_dir}/{user_id}/` as `index.faiss` + `meta.json`.
The manifest records the embedder id that produced the vectors. On load, if the
configured embedder differs from the manifest, the index is not trusted: it is
rebuilt from the `question_history` table, which stores every prompt as text
precisely so this is always possible. A vector is a derived artefact; the row is
the source of truth.

Writes go to a temporary file and are renamed into place, so a crash mid-write
cannot leave a half-written index that later loads as corrupt.
"""

from __future__ import annotations

import asyncio
import json
import os
import tempfile
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Awaitable, Callable, Iterable

import faiss
import numpy as np

from ..embeddings import Embedder

INDEX_VERSION = 1

#: Cosine similarity at or above which a freshly generated question counts as a
#: duplicate of one already asked. Tuned for the hashed-n-gram embedder: high
#: enough that paraphrases of the same question are caught, low enough that two
#: questions merely sharing a topic ("recursion") are not.
DEFAULT_SIMILARITY_FLOOR = 0.62


@dataclass(slots=True)
class IndexManifest:
    version: int
    embedder_id: str
    dim: int
    ids: list[str] = field(default_factory=list)
    created_at: str = ""
    rebuilt_from: str | None = None

    def to_json(self) -> str:
        return json.dumps(
            {
                "version": self.version,
                "embedderId": self.embedder_id,
                "dim": self.dim,
                "ids": self.ids,
                "createdAt": self.created_at,
                "rebuiltFrom": self.rebuilt_from,
            },
            indent=2,
        )

    @classmethod
    def from_json(cls, raw: str) -> "IndexManifest":
        data = json.loads(raw)
        return cls(
            version=int(data.get("version", 0)),
            embedder_id=str(data.get("embedderId", "")),
            dim=int(data.get("dim", 0)),
            ids=[str(x) for x in data.get("ids", [])],
            created_at=str(data.get("createdAt", "")),
            rebuilt_from=data.get("rebuiltFrom"),
        )


@dataclass(frozen=True, slots=True)
class SimilarityHit:
    question_id: str
    similarity: float


class FaissStore:
    """Per-user cosine-similarity index over question text.

    Embeddings are L2-normalised, so an inner-product index gives cosine
    similarity directly and scores land in [-1, 1] with 1 meaning identical
    direction.
    """

    def __init__(
        self,
        *,
        embedder: Embedder,
        data_dir: Path,
        rebuild_source: Callable[[str], Awaitable[Iterable[tuple[str, str]]]] | None = None,
    ) -> None:
        self._embedder = embedder
        self._data_dir = Path(data_dir)
        self._rebuild_source = rebuild_source
        self._indexes: dict[str, faiss.Index] = {}
        self._manifests: dict[str, IndexManifest] = {}
        self._locks: dict[str, asyncio.Lock] = {}
        self._global_lock = asyncio.Lock()
        self.rebuild_count = 0

    @property
    def embedder_id(self) -> str:
        return self._embedder.id

    async def _lock_for(self, user_id: str) -> asyncio.Lock:
        async with self._global_lock:
            if user_id not in self._locks:
                self._locks[user_id] = asyncio.Lock()
            return self._locks[user_id]

    # ------------------------------------------------------------- persistence

    def _dir_for(self, user_id: str) -> Path:
        return self._data_dir / user_id

    def _new_index(self) -> faiss.Index:
        return faiss.IndexFlatIP(self._embedder.dim)

    def _load_manifest(self, user_id: str) -> IndexManifest | None:
        path = self._dir_for(user_id) / "meta.json"
        if not path.exists():
            return None
        try:
            return IndexManifest.from_json(path.read_text())
        except (json.JSONDecodeError, ValueError, OSError):
            # A manifest we cannot parse is worse than no manifest: it would
            # make the index look valid while describing the wrong embedder.
            return None

    async def ensure_loaded(self, user_id: str) -> int:
        """Load (or rebuild) this user's index without adding anything.

        Called before a write so a rebuild reads the database as it stood
        *before* the new row, instead of loading that row twice.
        """
        lock = await self._lock_for(user_id)
        async with lock:
            index = await self._ensure(user_id)
            return int(index.ntotal)

    async def _ensure(self, user_id: str) -> faiss.Index:
        if user_id in self._indexes:
            return self._indexes[user_id]

        index_dir = self._dir_for(user_id)
        index_path = index_dir / "index.faiss"
        manifest = self._load_manifest(user_id)

        needs_rebuild = (
            manifest is None
            or manifest.version != INDEX_VERSION
            or manifest.embedder_id != self._embedder.id
            or manifest.dim != self._embedder.dim
            or not index_path.exists()
        )

        if not needs_rebuild:
            assert manifest is not None
            index = faiss.read_index(str(index_path))
            if index.ntotal != len(manifest.ids):
                # Vectors and ids disagree, so positional lookups would return
                # the wrong question. Treat as stale and rebuild.
                needs_rebuild = True
            else:
                self._indexes[user_id] = index
                self._manifests[user_id] = manifest
                return index

        index = self._new_index()
        rebuilt_manifest = IndexManifest(
            version=INDEX_VERSION,
            embedder_id=self._embedder.id,
            dim=self._embedder.dim,
            ids=[],
            created_at=datetime.now(timezone.utc).isoformat(),
            rebuilt_from=self._embedder.id if manifest is not None else None,
        )

        if self._rebuild_source is not None:
            rows = list(await self._rebuild_source(user_id))
            if rows:
                prompts = [prompt for _, prompt in rows]
                vectors = self._embedder.embed(prompts)
                index.add(vectors)
                rebuilt_manifest.ids = [qid for qid, _ in rows]
                self.rebuild_count += 1

        self._indexes[user_id] = index
        self._manifests[user_id] = rebuilt_manifest
        return index

    async def _persist(self, user_id: str) -> None:
        index = self._indexes[user_id]
        manifest = self._manifests[user_id]
        index_dir = self._dir_for(user_id)
        index_dir.mkdir(parents=True, exist_ok=True)

        # Write to a temp file in the same directory, then rename. rename(2) is
        # atomic within a filesystem, so readers see either the old index or the
        # new one, never a partial file.
        fd, tmp_index = tempfile.mkstemp(dir=str(index_dir), suffix=".faiss.tmp")
        os.close(fd)
        try:
            faiss.write_index(index, tmp_index)
            os.replace(tmp_index, str(index_dir / "index.faiss"))
        except BaseException:
            if os.path.exists(tmp_index):
                os.remove(tmp_index)
            raise

        fd, tmp_meta = tempfile.mkstemp(dir=str(index_dir), suffix=".json.tmp")
        with os.fdopen(fd, "w") as handle:
            handle.write(manifest.to_json())
        os.replace(tmp_meta, str(index_dir / "meta.json"))

    # ------------------------------------------------------------------ writes

    async def add(self, user_id: str, question_id: str, text: str) -> None:
        lock = await self._lock_for(user_id)
        async with lock:
            index = await self._ensure(user_id)
            vector = self._embedder.embed([text])
            index.add(vector)
            self._manifests[user_id].ids.append(question_id)
            await self._persist(user_id)

    async def add_many(self, user_id: str, items: list[tuple[str, str]]) -> int:
        """Bulk add. Returns the number of vectors added."""
        if not items:
            return 0
        lock = await self._lock_for(user_id)
        async with lock:
            index = await self._ensure(user_id)
            vectors = self._embedder.embed([text for _, text in items])
            index.add(vectors)
            self._manifests[user_id].ids.extend(qid for qid, _ in items)
            await self._persist(user_id)
            return len(items)

    # ------------------------------------------------------------------- reads

    async def search(
        self, user_id: str, text: str, *, limit: int = 5, min_similarity: float = 0.0
    ) -> list[SimilarityHit]:
        lock = await self._lock_for(user_id)
        async with lock:
            index = await self._ensure(user_id)
            manifest = self._manifests[user_id]
            if index.ntotal == 0:
                return []

            query = self._embedder.embed([text])
            k = min(limit, index.ntotal)
            scores, positions = index.search(query, k)

            hits: list[SimilarityHit] = []
            for score, position in zip(scores[0], positions[0]):
                # FAISS returns -1 for unfilled slots when k > ntotal.
                if position < 0 or position >= len(manifest.ids):
                    continue
                similarity = float(score)
                if similarity < min_similarity:
                    continue
                hits.append(SimilarityHit(question_id=manifest.ids[position], similarity=similarity))
            return hits

    async def size(self, user_id: str) -> int:
        lock = await self._lock_for(user_id)
        async with lock:
            index = await self._ensure(user_id)
            return int(index.ntotal)

    async def rebuild(self, user_id: str) -> int:
        """Discard the index and rebuild from the relational source of truth.

        This is the migration path when the embedding model changes: bump
        EMBEDDING_PROVIDER or the embedder id and the next load rebuilds. It is
        exposed explicitly too, so an operator can force it.
        """
        lock = await self._lock_for(user_id)
        async with lock:
            self._indexes.pop(user_id, None)
            self._manifests.pop(user_id, None)
            index_dir = self._dir_for(user_id)
            for name in ("index.faiss", "meta.json"):
                path = index_dir / name
                if path.exists():
                    path.unlink()

            if self._rebuild_source is None:
                return 0
            rows = list(await self._rebuild_source(user_id))
            index = self._new_index()
            manifest = IndexManifest(
                version=INDEX_VERSION,
                embedder_id=self._embedder.id,
                dim=self._embedder.dim,
                ids=[],
                created_at=datetime.now(timezone.utc).isoformat(),
                rebuilt_from=f"forced:{self._embedder.id}",
            )
            if rows:
                index.add(self._embedder.embed([prompt for _, prompt in rows]))
                manifest.ids = [qid for qid, _ in rows]
                self.rebuild_count += 1
            self._indexes[user_id] = index
            self._manifests[user_id] = manifest
            await self._persist(user_id)
            return len(manifest.ids)

    async def flush(self, user_id: str) -> None:
        lock = await self._lock_for(user_id)
        async with lock:
            if user_id in self._indexes:
                await self._persist(user_id)

    async def close(self) -> None:
        for user_id in list(self._indexes):
            await self.flush(user_id)
