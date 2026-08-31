"""The embedder. Determinism and geometry are what make de-duplication work."""

import numpy as np
import pytest

from app.embeddings import HashedNgramEmbedder, build_embedder, tokenise


@pytest.fixture
def embedder():
    return HashedNgramEmbedder(dim=256)


def test_same_text_gives_the_same_vector(embedder):
    a = embedder.embed_one("binary search on a sorted array")
    b = embedder.embed_one("binary search on a sorted array")
    assert np.allclose(a, b)


def test_vectors_are_unit_length(embedder):
    vectors = embedder.embed(["recursion", "dynamic programming knapsack", ""])
    norms = np.linalg.norm(vectors, axis=1)
    assert abs(norms[0] - 1.0) < 1e-5
    assert abs(norms[1] - 1.0) < 1e-5
    # Empty text has no direction; it must be a zero vector, not NaN.
    assert norms[2] == 0.0
    assert not np.isnan(vectors).any()


def test_related_questions_score_higher_than_unrelated(embedder):
    query = embedder.embed_one("how do you optimise knapsack dynamic programming")
    near = embedder.embed_one("knapsack dynamic programming space optimisation")
    far = embedder.embed_one("explain the TCP three way handshake")
    assert float(query @ near) > float(query @ far)


def test_paraphrase_of_the_same_question_is_caught(embedder):
    original = "Which invariant must hold for a binary search tree after an insert?"
    paraphrase = "Which invariant must hold for a binary search tree after inserting?"
    assert float(embedder.embed_one(original) @ embedder.embed_one(paraphrase)) > 0.62


def test_same_topic_different_question_is_not_a_duplicate(embedder):
    a = "Which invariant must hold for a binary search tree after an insert?"
    b = "What is the time complexity of deleting a node from a binary search tree?"
    # Sharing a topic must not read as "already asked".
    assert float(embedder.embed_one(a) @ embedder.embed_one(b)) < 0.62


def test_embedder_id_changes_with_dimension():
    assert HashedNgramEmbedder(dim=128).id != HashedNgramEmbedder(dim=256).id


def test_dim_below_minimum_is_rejected():
    with pytest.raises(ValueError):
        HashedNgramEmbedder(dim=8)


def test_build_embedder_rejects_unknown_provider():
    with pytest.raises(ValueError, match="EMBEDDING_PROVIDER"):
        build_embedder("sentence-transformers", 384)


def test_tokenise_is_lowercase_alphanumeric():
    assert tokenise("O(n log N)! Fast.") == ["o", "n", "log", "n", "fast"]
