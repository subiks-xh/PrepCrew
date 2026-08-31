"""The Diagnostician.

Turns a graded quiz into two to four *specific* weak subtopics, then writes them
to both halves of shared memory so every other agent can see them.

Two properties matter and are both tested:

* **Specific.** "Dynamic Programming" is a topic; "knapsack variants and space
  optimisation" is something you can drill. The schema rejects a subtopic that
  merely repeats its topic.
* **Grounded.** Each weakness carries evidence quoting what was actually
  answered, so the user can check the diagnosis rather than trust it.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

from ..llm.base import LLMProvider, Message
from ..logging import get_logger
from ..memory.store import MemoryStore
from ..memory.types import WeakArea
from .schemas import DiagnosedWeakArea, DiagnosisOutput

logger = get_logger(__name__)

SYSTEM_PROMPT = """\
You are the Diagnostician in PrepCrew, a multi-agent placement-preparation crew.
Other agents read what you write, so precision matters more than encouragement.

Your job: given the questions a candidate answered and which they got wrong,
identify 2 to 4 SPECIFIC weak subtopics.

Rules:
- A subtopic must be narrower than its topic. "Dynamic Programming" is a topic.
  "Knapsack variants and space optimisation" is a subtopic. Never return a
  subtopic that just restates the topic.
- Ground every weakness in the answers actually given. Quote what was answered.
- Prefer the subtopics that caused the most damage. Two well-evidenced gaps beat
  five speculative ones.
- Judge mastery from the evidence: 0.0 means nothing correct on it, 0.5 means
  partial, 1.0 means fully correct.
- Recommendations must be actionable today, not "study more".

Return JSON only, matching this shape:
{
  "summary": "string",
  "weak_areas": [
    {"topic": "string", "subtopic": "string", "mastery": 0.0-1.0,
     "evidence": "string", "recommendation": "string"}
  ],
  "strengths": ["string"]
}
"""


@dataclass(frozen=True, slots=True)
class QuizAnswer:
    """One graded answer, as produced by the backend's server-side grading."""

    prompt: str
    subtopic: str | None
    given: str | None
    expected: str
    correct: bool

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "QuizAnswer":
        return cls(
            prompt=str(data.get("prompt") or ""),
            subtopic=data.get("subtopic"),
            given=data.get("given"),
            expected=str(data.get("expected") or ""),
            correct=bool(data.get("correct")),
        )


@dataclass(frozen=True, slots=True)
class DiagnosisResult:
    diagnosis: DiagnosisOutput
    #: Weak areas after merging with history — what the dashboard shows.
    updated_areas: list[WeakArea]
    #: The user's weakest areas overall, after this update.
    top_weak_areas: list[WeakArea]


class Diagnostician:
    """Agent 1 of 4."""

    def __init__(self, *, llm: LLMProvider, memory: MemoryStore) -> None:
        self._llm = llm
        self._memory = memory

    async def diagnose(
        self,
        *,
        user_id: str,
        answers: list[QuizAnswer],
        topic: str = "General",
        session_id: str | None = None,
        score: float | None = None,
    ) -> DiagnosisResult:
        if not answers:
            raise ValueError("diagnose() requires at least one answer")

        # Mastery is arithmetic, not a model opinion. The same answers must
        # always produce the same number, or the trend chart means nothing.
        observed = self._per_subtopic_mastery(answers, topic)
        updated: list[WeakArea] = []
        for subtopic, (correct, total) in observed.items():
            stored = await self._memory.store_weak_area(
                user_id,
                WeakArea(
                    topic=topic,
                    subtopic=subtopic,
                    mastery=correct / total if total else 0.0,
                    confidence=0.25,
                    samples=1,
                ),
            )
            updated.append(stored)

        missed = [a for a in answers if not a.correct]

        if missed:
            output = await self._ask_llm(answers=answers, topic=topic, score=score)
            # The model writes the explanation; the arithmetic owns the number.
            output = self._attach_computed_mastery(output, observed)
        else:
            # A clean session must not manufacture weaknesses. Recording the
            # improvement above is the useful work here.
            strengths = sorted({a.subtopic for a in answers if a.subtopic and a.correct})
            output = DiagnosisOutput(
                summary=(
                    f"Clean session on {topic} — every answer correct. "
                    "Your mastery estimates for these subtopics have been raised."
                ),
                weak_areas=[],
                strengths=strengths[:6],
            )

        top = await self._memory.get_weak_areas(user_id, limit=10)

        logger.info(
            "diagnostician.completed",
            user_id=user_id,
            session_id=session_id,
            identified=len(output.weak_areas),
            updated=[
                {"subtopic": a.subtopic, "mastery": round(a.mastery, 3), "trend": a.trend}
                for a in updated
            ],
        )

        return DiagnosisResult(diagnosis=output, updated_areas=updated, top_weak_areas=top)

    @staticmethod
    def _per_subtopic_mastery(
        answers: list[QuizAnswer], topic: str
    ) -> dict[str, tuple[int, int]]:
        """Correct/total per subtopic, in the order the answers arrived."""
        buckets: dict[str, tuple[int, int]] = {}
        for answer in answers:
            subtopic = (answer.subtopic or f"general {topic}").strip()
            if not subtopic:
                continue
            correct, total = buckets.get(subtopic, (0, 0))
            buckets[subtopic] = (correct + int(answer.correct), total + 1)
        return buckets

    @staticmethod
    def _attach_computed_mastery(
        output: DiagnosisOutput, observed: dict[str, tuple[int, int]]
    ) -> DiagnosisOutput:
        """Replace model-guessed mastery with the measured value.

        A model asked to rate mastery returns a plausible-looking number that
        will not agree with the score shown elsewhere in the product. This keeps
        one source of truth.
        """
        areas = []
        for area in output.weak_areas:
            correct, total = observed.get(area.subtopic.strip(), (0, 0))
            measured = (correct / total) if total else area.mastery
            areas.append(area.model_copy(update={"mastery": max(0.0, min(1.0, measured))}))
        return output.model_copy(update={"weak_areas": areas})

    async def _ask_llm(
        self, *, answers: list[QuizAnswer], topic: str, score: float | None
    ) -> DiagnosisOutput:
        correct = sum(1 for a in answers if a.correct)
        context = {
            "topic": topic,
            "score": score if score is not None else (correct / len(answers) if answers else 0.0),
            "correct": correct,
            "total": len(answers),
            "answers": [
                {
                    "prompt": a.prompt,
                    "subtopic": a.subtopic,
                    "given": a.given,
                    "expected": a.expected,
                    "correct": a.correct,
                }
                for a in answers
            ],
        }

        import json

        return await self._llm.complete_json(
            [
                Message(role="system", content=SYSTEM_PROMPT),
                Message(role="user", content=json.dumps(context, indent=2)),
            ],
            DiagnosisOutput,
            temperature=0.2,
        )

    async def rediagnose_from_history(
        self, *, user_id: str, topic: str, session_id: str | None = None
    ) -> DiagnosisResult:
        """Re-derive a diagnosis from stored questions when no new answers exist.

        Used when a user asks "what am I still bad at?" without sitting a quiz.
        Reads the same memory the graded path writes, so the answer is
        consistent with what the Drill Sergeant will do next.
        """
        areas = await self._memory.get_weak_areas(user_id, limit=4)
        if not areas:
            raise ValueError("No history to diagnose from yet")

        weak = [
            DiagnosedWeakArea(
                topic=area.topic,
                subtopic=area.subtopic,
                mastery=area.mastery,
                evidence=(
                    f"Across {area.samples} recorded attempts this subtopic sits at "
                    f"{area.mastery:.0%} mastery"
                    + (
                        f", down from {area.prev_mastery:.0%}"
                        if area.trend == "regressing"
                        else ""
                    )
                    + "."
                ),
                recommendation=(
                    f"Drill {area.subtopic} until three consecutive attempts are correct "
                    f"before moving to harder problems in {area.topic}."
                ),
            )
            for area in areas
        ]

        output = DiagnosisOutput(
            summary=(
                f"Based on your stored history, {len(weak)} area(s) are still holding you back. "
                "These come from your recorded attempts, not a new quiz."
            ),
            weak_areas=weak,
            strengths=[],
        )
        top = await self._memory.get_weak_areas(user_id, limit=10)
        return DiagnosisResult(diagnosis=output, updated_areas=areas, top_weak_areas=top)
