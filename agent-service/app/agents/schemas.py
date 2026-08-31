"""Validated output contracts for each agent.

Every one of these is what `complete_json` validates a model response against.
An agent therefore cannot act on a field the model did not actually produce, and
a malformed response is a 502 with a clear message rather than a KeyError three
layers down.
"""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field, field_validator


# ------------------------------------------------------------- diagnostician --


class DiagnosedWeakArea(BaseModel):
    """One specific weakness.

    The subtopic is the whole point: "Dynamic Programming" is a topic anyone can
    name, "knapsack variants and space optimisation" is something you can drill.
    """

    topic: str = Field(min_length=1, max_length=120)
    subtopic: str = Field(min_length=3, max_length=160)
    #: 0 = no mastery, 1 = full mastery, judged from the answers actually given.
    mastery: float = Field(ge=0.0, le=1.0)
    #: Why this is a gap, grounded in a specific answer.
    evidence: str = Field(min_length=10, max_length=600)
    #: What to study next, specific enough to act on today.
    recommendation: str = Field(min_length=10, max_length=600)

    @field_validator("subtopic")
    @classmethod
    def _subtopic_is_not_just_the_topic(cls, value: str, info) -> str:
        topic = (info.data.get("topic") or "").strip().lower()
        if value.strip().lower() == topic:
            raise ValueError(
                "subtopic must be narrower than the topic — 'Dynamic Programming' "
                "is not a subtopic of 'Dynamic Programming'"
            )
        return value.strip()


class DiagnosisOutput(BaseModel):
    summary: str = Field(min_length=1, max_length=1200)
    #: Empty is valid: a clean session has nothing to report.
    weak_areas: list[DiagnosedWeakArea] = Field(default_factory=list, max_length=6)
    #: Topics the candidate handled well, so the dashboard is not all red.
    strengths: list[str] = Field(default_factory=list, max_length=6)

    @field_validator("weak_areas")
    @classmethod
    def _dedupe(cls, value: list[DiagnosedWeakArea]) -> list[DiagnosedWeakArea]:
        seen: set[tuple[str, str]] = set()
        unique: list[DiagnosedWeakArea] = []
        for area in value:
            key = (area.topic.strip().lower(), area.subtopic.strip().lower())
            if key not in seen:
                seen.add(key)
                unique.append(area)
        return unique


# ------------------------------------------------------------ drill sergeant --


class GeneratedQuestion(BaseModel):
    prompt: str = Field(min_length=15, max_length=900)
    options: list[str] = Field(min_length=2, max_length=6)
    #: Index into options. Never the option text — indexes survive reordering.
    correct_index: int = Field(ge=0)
    explanation: str = Field(min_length=10, max_length=900)
    difficulty: Literal["easy", "medium", "hard"] = "medium"

    @field_validator("correct_index")
    @classmethod
    def _in_range(cls, value: int, info) -> int:
        options = info.data.get("options") or []
        if options and value >= len(options):
            raise ValueError(f"correct_index {value} is out of range for {len(options)} options")
        return value


class DrillOutput(BaseModel):
    topic: str = Field(min_length=1, max_length=120)
    subtopic: str = Field(min_length=1, max_length=160)
    difficulty: Literal["easy", "medium", "hard"] = "medium"
    questions: list[GeneratedQuestion] = Field(min_length=1, max_length=10)
    #: Shown to the user; explains why this area was chosen.
    message: str = Field(min_length=1, max_length=600)

    @field_validator("questions")
    @classmethod
    def _normalise(cls, value: list[GeneratedQuestion]) -> list[GeneratedQuestion]:
        for question in value:
            if len(set(o.strip().lower() for o in question.options)) != len(question.options):
                raise ValueError("a question has duplicate options")
        return value


# ----------------------------------------------------------------- interviewer --


class InterviewTurn(BaseModel):
    """One interviewer utterance.

    `probe` is set when the question was chosen because shared memory flagged a
    weak area — surfaced in the UI so the user can see the crew is connected.
    """

    message: str = Field(min_length=1, max_length=1200)
    probed_weak_area: bool = False
    #: Which stored weak area was probed, when one was.
    probed_topic: str | None = None


class InterviewFeedbackOutput(BaseModel):
    score: float = Field(ge=0.0, le=1.0)
    strengths: list[str] = Field(min_length=1, max_length=6)
    improvements: list[str] = Field(min_length=1, max_length=6)
    #: Weak areas the interview actually exercised.
    weak_areas_probed: list[str] = Field(default_factory=list, max_length=6)
    recommendation: str = Field(min_length=10, max_length=900)


# ----------------------------------------------------------- resume reviewer --


class ResumeComment(BaseModel):
    """One suggested edit. `quote` must be text that appears in the résumé, so
    the UI can highlight the exact span rather than pointing vaguely at it."""

    section: Literal[
        "summary", "experience", "projects", "skills", "education", "formatting", "overall"
    ]
    quote: str = Field(min_length=1, max_length=400)
    issue: str = Field(min_length=5, max_length=400)
    suggestion: str = Field(min_length=5, max_length=600)
    severity: Literal["info", "minor", "major"] = "minor"


class ResumeReviewOutput(BaseModel):
    #: Qualitative review only. The numeric ATS score comes from the rubric tool,
    #: never from the model — see app/agents/tools.py.
    overall_assessment: str = Field(min_length=20, max_length=1500)
    comments: list[ResumeComment] = Field(min_length=1, max_length=12)
    strengths: list[str] = Field(default_factory=list, max_length=6)
