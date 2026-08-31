"""Embedding providers.

Every vector PrepCrew stores is produced through this module. Agent code never
touches an embedder directly — it goes through the MemoryStore, which owns the
embedder and therefore knows which model produced which vector.

Default provider is a local, deterministic hashed-n-gram embedder. It needs no
network access and no model weights, which keeps the whole stack runnable
offline. It is genuinely useful for question de-duplication: two questions that
share vocabulary land near each other. It is not a substitute for a trained
sentence model when that becomes available, which is why the embedder id is
recorded on every vector — see app/memory/faiss_store.py for the rebuild path.
"""

from __future__ import annotations

import hashlib
import re
from abc import ABC, abstractmethod

import numpy as np

_TOKEN = re.compile(r"[a-z0-9]+")


def tokenise(text: str) -> list[str]:
    """Lowercase alphanumeric tokens. Cheap, stable, language-agnostic enough."""
    return _TOKEN.findall(text.lower())


def _hash_to_index_and_sign(token: str, dim: int) -> tuple[int, int]:
    """Map a token to a bucket and a sign, deterministically.

    The sign is what makes this a *hashing* trick rather than a bag of words:
    collisions partially cancel instead of always adding, which keeps the
    geometry meaningful at low dimension.
    """
    digest = hashlib.blake2b(token.encode("utf-8"), digest_size=16).digest()
    index = int.from_bytes(digest[:4], "big") % dim
    sign = 1 if digest[4] & 1 else -1
    return index, sign


class Embedder(ABC):
    """Anything that turns text into a fixed-length unit vector."""

    #: Recorded on every stored vector. Changing it invalidates existing indexes.
    id: str
    dim: int

    @abstractmethod
    def embed(self, texts: list[str]) -> np.ndarray:
        """Return a (len(texts), dim) float32 array of unit vectors."""

    def embed_one(self, text: str) -> np.ndarray:
        return self.embed([text])[0]


class HashedNgramEmbedder(Embedder):
    """Deterministic hashed unigram+bigram embedder.

    Unigrams carry topic ("recursion", "knapsack"); bigrams carry the phrase
    structure that distinguishes "binary search tree" from "search binary
    tree". Output is L2-normalised so a dot product is cosine similarity.
    """

    def __init__(self, dim: int = 256, bigram_weight: float = 0.6) -> None:
        if dim < 16:
            raise ValueError("dim must be at least 16")
        self.dim = dim
        self.bigram_weight = bigram_weight
        self.id = f"hashed-ngram-v1-d{dim}"

    def _features(self, text: str) -> list[tuple[str, float]]:
        tokens = tokenise(text)
        features: list[tuple[str, float]] = [(t, 1.0) for t in tokens]
        for left, right in zip(tokens, tokens[1:]):
            features.append((f"{left}_{right}", self.bigram_weight))
        return features

    def embed(self, texts: list[str]) -> np.ndarray:
        out = np.zeros((len(texts), self.dim), dtype=np.float32)
        for row, text in enumerate(texts):
            for feature, weight in self._features(text):
                index, sign = _hash_to_index_and_sign(feature, self.dim)
                out[row, index] += sign * weight
            norm = float(np.linalg.norm(out[row]))
            if norm > 0:
                out[row] /= norm
        return out


class OpenAICompatEmbedder(Embedder):
    """Any OpenAI-compatible /embeddings endpoint (local or hosted).

    Present so the local embedder can be swapped for a trained model by config
    alone. Because PrepCrew's own API does not provide embeddings, pointing this
    at a self-hosted endpoint is the intended upgrade path.
    """

    def __init__(self, *, base_url: str, api_key: str, model: str, dim: int) -> None:
        import httpx  # local import: only needed for this provider

        self._httpx = httpx
        self._base_url = base_url.rstrip("/")
        self._api_key = api_key
        self._model = model
        self.dim = dim
        self.id = f"openai-compat:{model}:d{dim}"

    def embed(self, texts: list[str]) -> np.ndarray:
        response = self._httpx.post(
            f"{self._base_url}/embeddings",
            headers={"Authorization": f"Bearer {self._api_key}"},
            json={"model": self._model, "input": texts},
            timeout=60.0,
        )
        response.raise_for_status()
        payload = response.json()
        rows = [item["embedding"] for item in payload["data"]]
        matrix = np.asarray(rows, dtype=np.float32)
        if matrix.shape[1] != self.dim:
            raise ValueError(
                f"embeddings model returned dim {matrix.shape[1]}, expected {self.dim}"
            )
        norms = np.linalg.norm(matrix, axis=1, keepdims=True)
        norms[norms == 0] = 1.0
        return matrix / norms


def build_embedder(provider: str, dim: int) -> Embedder:
    """Factory used by the app wiring. Unknown providers fail loudly."""
    if provider in ("local", "hashed-ngram", ""):
        return HashedNgramEmbedder(dim=dim)
    raise ValueError(
        f"Unknown EMBEDDING_PROVIDER={provider!r}. "
        "Supported: 'local'. Set up an OpenAICompatEmbedder in build_embedder "
        "to use a trained model."
    )
