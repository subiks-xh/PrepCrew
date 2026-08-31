"""Value types shared by the memory layer and the agents."""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime
from typing import Any, Literal


@dataclass(frozen=True, slots=True)
class WeakArea:
    """A specific, narrow weakness — 'Dynamic Programming: knapsack variants',
    never just 'Dynamic Programming'. The whole point of the Diagnostician is
    that it is specific enough to drill against."""

    topic: str
    subtopic: str
    mastery: float
    confidence: float
    samples: int
    prev_mastery: float = 0.0
    last_seen: datetime | None = None

    @property
    def delta(self) -> float:
        """Change since the previous observation. Negative means regression."""
        return self.mastery - self.prev_mastery

    @property
    def trend(self) -> Literal["improving", "regressing", "steady"]:
        if self.delta > 0.03:
            return "improving"
        if self.delta < -0.03:
            return "regressing"
        return "steady"

    def to_dict(self) -> dict[str, Any]:
        return {
            "topic": self.topic,
            "subtopic": self.subtopic,
            "mastery": round(self.mastery, 4),
            "confidence": round(self.confidence, 4),
            "samples": self.samples,
            "prevMastery": round(self.prev_mastery, 4),
            "delta": round(self.delta, 4),
            "trend": self.trend,
            "lastSeen": self.last_seen.isoformat() if self.last_seen else None,
        }


@dataclass(frozen=True, slots=True)
class QuestionRecord:
    """A question that has been issued to a user. Stored as text so the vector
    index can always be rebuilt."""

    prompt: str
    topic: str
    subtopic: str | None = None
    difficulty: int = 1
    session_id: str | None = None
    question_id: str | None = None
    #: Which embedding model produced this row's vector. Recorded so a rebuild
    #: only re-embeds rows that actually need it.
    embedder_id: str = ""


@dataclass(frozen=True, slots=True)
class SimilarQuestion:
    """A hit from the semantic store."""

    question_id: str
    prompt: str
    similarity: float
    topic: str


@dataclass(frozen=True, slots=True)
class InterviewFeedback:
    """Structured end-of-interview assessment."""

    score: float
    strengths: list[str] = field(default_factory=list)
    improvements: list[str] = field(default_factory=list)
    weak_areas_probed: list[str] = field(default_factory=list)
    recommendation: str = ""

    def to_dict(self) -> dict[str, Any]:
        return {
            "score": round(self.score, 4),
            "strengths": list(self.strengths),
            "improvements": list(self.improvements),
            "weakAreasProbed": list(self.weak_areas_probed),
            "recommendation": self.recommendation,
        }
