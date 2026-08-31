"""Deterministic offline provider.

This is a stand-in for Groq, not a simulation of intelligence. It exists so the
whole stack — memory, dedup, jobs, API, UI — can be run and tested without a
network call or an API key, and so agent logic has a stable, inspectable output.

It is deliberately *input-driven*: every response is derived from the actual
context the agent sent (the topics that were missed, the candidate's last
answer, the résumé text). That matters, because a mock that returns constants
would let the handoff between agents pass its tests without any real data
flowing. This one cannot.

Every response is reported as mock by the health endpoint, and `LLM_MODE=mock`
is refused in production unless explicitly allowed.
"""

from __future__ import annotations

import hashlib
import json
import re
from typing import Any

from .base import Completion, Message


def _seed(text: str) -> int:
    return int.from_bytes(hashlib.blake2b(text.encode("utf-8"), digest_size=8).digest(), "big")


def _parse_context(messages: list[Message]) -> dict[str, Any]:
    """Agents send their context as a JSON block; the mock reads it back.

    Falls back to scanning the raw text so a hand-written prompt still works.
    """
    for message in reversed(messages):
        candidate = message.content.strip()
        start = candidate.find("{")
        end = candidate.rfind("}")
        if start != -1 and end > start:
            try:
                data = json.loads(candidate[start : end + 1])
                if isinstance(data, dict):
                    return data
            except json.JSONDecodeError:
                continue
    return {}


def _words(text: str, limit: int = 40) -> list[str]:
    return re.findall(r"[A-Za-z][A-Za-z'-]{2,}", text.lower())[:limit]


class MockProvider:
    """`LLMProvider` that produces deterministic, schema-valid output."""

    name = "mock"

    def __init__(self, *, model: str = "mock-deterministic") -> None:
        self._model = model
        self._calls = 0
        self.history: list[list[Message]] = []

    @property
    def is_mock(self) -> bool:
        return True

    @property
    def call_count(self) -> int:
        return self._calls

    def reset(self) -> None:
        self._calls = 0
        self.history.clear()

    async def complete(
        self,
        messages: list[Message],
        *,
        model: str | None = None,
        temperature: float = 0.4,
        max_tokens: int = 1024,
        json_mode: bool = False,
        tier: str = "primary",
    ) -> Completion:
        self._calls += 1
        self.history.append(messages)
        text = json.dumps(_generic(messages, self._calls), indent=2)
        return Completion(
            text=text,
            model=model or self._model,
            prompt_tokens=sum(len(m.content) for m in messages) // 4,
            completion_tokens=len(text) // 4,
        )

    async def complete_json(self, messages, schema, *, model=None, temperature=0.2, max_tokens=1536):
        """Dispatch on the requested schema so the output is structurally right.

        `LLMProvider.complete_json` would otherwise try to validate the generic
        blob against the agent's model and fail.
        """
        from .mock_handlers import build

        self._calls += 1
        self.history.append(messages)
        payload = build(schema, messages, call_index=self._calls)
        instance = schema.model_validate(payload)
        return instance


def _generic(messages: list[Message], call_index: int) -> dict[str, Any]:
    """Fallback shape for schemas the mock has no specific handler for."""
    context = _parse_context(messages)
    return {"echo": context, "callIndex": call_index}


# --------------------------------------------------------------------------
# Helpers shared with the handlers.


ACTION_VERBS = (
    "built",
    "designed",
    "implemented",
    "led",
    "optimised",
    "shipped",
    "migrated",
    "automated",
)

WEAK_SUBTOPIC_LIBRARY = {
    "dynamic programming": [
        "knapsack variants and space optimisation",
        "state definition for grid path problems",
        "memoisation versus tabulation trade-offs",
    ],
    "graphs": [
        "cycle detection in a directed graph",
        "shortest path with non-negative weights",
        "topological ordering of dependencies",
    ],
    "trees": [
        "balancing invariants of a self-balancing BST",
        "lowest common ancestor queries",
        "serialising and deserialising a tree",
    ],
    "arrays": [
        "two-pointer partitioning",
        "sliding window over a variable span",
        "prefix sums for range queries",
    ],
    "recursion": [
        "base cases for mutually recursive functions",
        "tail-call elimination and stack depth",
    ],
    "hashing": [
        "collision handling strategies",
        "designing a stable hash for composite keys",
    ],
    "complexity": [
        "amortised analysis of a dynamic array",
        "recurrence solving with the master theorem",
    ],
    "sql": [
        "window functions for running aggregates",
        "join elimination in a query plan",
    ],
    "operating systems": [
        "deadlock prevention versus avoidance",
        "page replacement under a working set",
    ],
    "networking": [
        "TCP congestion control behaviour",
        "TLS handshake round trips",
    ],
}


def subtopics_for(topic: str) -> list[str]:
    """Look up plausible subtopics, falling back to derived ones.

    The fallback matters: an unknown topic must still produce something
    drillable, so the pipeline never stalls on a topic the library has not seen.
    """
    key = topic.strip().lower()
    if key in WEAK_SUBTOPIC_LIBRARY:
        return list(WEAK_SUBTOPIC_LIBRARY[key])
    for known, subs in WEAK_SUBTOPIC_LIBRARY.items():
        if known in key or key in known:
            return list(subs)
    return [
        f"core invariants of {topic}",
        f"edge cases when {topic} is applied to empty input",
        f"choosing the right data structure for {topic}",
    ]
