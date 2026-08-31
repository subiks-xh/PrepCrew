# 0002 — Embedding provider: a local deterministic embedder behind MemoryStore

**Status:** accepted · **Date:** 2026-08-31

## Context

Shared memory needs vectors. Two things depend on them: the Drill Sergeant's
de-duplication ("have I already asked something like this?") and the index
rebuild path when the model changes.

The stated inference provider is Groq, and **Groq has no embeddings endpoint**.
It is a chat-completions service; there is no `/embeddings` route to call. So the
spec's "Groq primary" does not cover the vector layer, and a decision is required
that the spec does not make.

The alternatives are a hosted embeddings API (adds a second vendor, a second
key, and a network dependency on the hot path of every drill) or a local model
like `all-MiniLM-L6-v2` (better semantics, but a ~90 MB download, a heavy
dependency, and a cold-start penalty).

## Decision

Ship a **local, deterministic hashed-n-gram embedder** at dimension 256, behind
the same `MemoryStore` interface as everything else. Unigrams carry the topic,
bigrams carry phrase structure, and the hashing trick uses signed buckets so
collisions partially cancel instead of always adding. Output is L2-normalised,
so an inner-product index gives cosine similarity directly.

The embedder id (`hashed-ngram-v1-d256`) is recorded on every stored vector and
in every index manifest.

## Consequences

**Gains.** The stack runs offline with no model download and no second API key.
Embedding is pure CPU arithmetic, so it adds no latency to a drill. De-duplication
works on the property that actually matters here — lexical overlap between two
questions on the same subtopic — and the test suite pins both directions: a
paraphrase scores above the duplicate threshold, two questions sharing only a
topic score below it.

**Costs.** It is not a semantic model. It will not relate "recursion" to "call
stack depth". For *de-duplication of our own generated questions*, which is the
actual requirement, that is acceptable; for open-ended retrieval it would not be.

**Migration path.** Because the embedder id is recorded per vector, switching
models is a config change: point `EMBEDDING_PROVIDER` at an OpenAI-compatible
endpoint (`OpenAICompatEmbedder` is already implemented), and every index whose
manifest disagrees is rebuilt from `question_history` on next load. Nothing is
stored only as a vector, so the rebuild cannot lose data.

## Alternatives considered

- **Hosted embeddings API.** Better semantics, but a second vendor on the hot
  path and a failure mode that blocks drills. Not worth it for de-duplication.
- **`sentence-transformers` locally.** The strongest offline option, and the
  right upgrade if retrieval quality ever matters. Rejected for now on download
  size and cold-start cost, not on capability.
- **No vectors, string similarity only.** Cheapest, and would have passed a
  naive test — but it misses reworded questions, which is the exact case
  de-duplication exists to catch.
