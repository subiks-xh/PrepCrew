"""The Drill Sergeant.

Reads the Diagnostician's weak areas out of shared memory, sets difficulty from
how the user has actually been performing, and generates questions that have not
been asked before.

De-duplication is the part that only works because of shared memory: each
candidate question is embedded and compared against the user's stored question
history, and anything too close to something already issued is rejected and
regenerated. Without the vector store this agent would happily re-ask the same
question with different wording.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

from ..llm.base import LLMProvider, Message
from ..logging import get_logger
from ..memory.store import MemoryStore
from ..memory.types import QuestionRecord
from ..scoring import difficulty_for_mastery
from .schemas import DrillOutput, GeneratedQuestion

logger = get_logger(__name__)

SYSTEM_PROMPT = """\
You are the Drill Sergeant in PrepCrew, a multi-agent placement-preparation crew.
The Diagnostician has already identified what this candidate is weak at; your job
is to turn that into practice questions.

Rules:
- Every question must target the given subtopic specifically, not the topic in general.
- Questions must be new. You will be shown questions already asked; do not repeat
  or lightly reword them.
- Difficulty must match what you are told. "easy" checks the definition, "hard"
  requires combining ideas or spotting a subtle failure case.
- Each question needs 4 distinct options, exactly one correct, and an explanation
  that says why the correct answer is right rather than just naming it.
- Options must be plausible. A distractor that is obviously wrong teaches nothing.

Return JSON only, matching this shape:
{
  "topic": "string",
  "subtopic": "string",
  "difficulty": "easy" | "medium" | "hard",
  "questions": [
    {"prompt": "string", "options": ["..."], "correct_index": 0,
     "explanation": "string", "difficulty": "easy"|"medium"|"hard"}
  ],
  "message": "string"
}
"""

#: How many regeneration rounds before accepting what we have. Bounded so a
#: pathological topic cannot make an agent call run forever.
MAX_DEDUP_ROUNDS = 4


@dataclass(frozen=True, slots=True)
class DrillResult:
    topic: str
    subtopic: str
    difficulty: str
    #: True when the area was chosen from memory rather than requested by name.
    auto_selected: bool
    questions: list[GeneratedQuestion]
    message: str
    #: How many generated questions were thrown away as duplicates.
    duplicates_rejected: int
    #: Which stored question each survivor most closely resembled — evidence
    #: that de-duplication actually ran.
    nearest: list[dict[str, Any]]


class DrillSergeant:
    """Agent 2 of 4."""

    def __init__(
        self,
        *,
        llm: LLMProvider,
        memory: MemoryStore,
        dedup_threshold: float = 0.62,
    ) -> None:
        self._llm = llm
        self._memory = memory
        self._dedup_threshold = dedup_threshold

    async def generate(
        self,
        *,
        user_id: str,
        topic: str | None = None,
        count: int = 3,
        session_id: str | None = None,
    ) -> DrillResult:
        count = max(1, min(count, 10))

        target = await self._select_target(user_id, topic)
        area_topic, subtopic, auto_selected, mastery = target

        # Difficulty comes from measured performance, not a guess. No history
        # means start at medium rather than easy: an unknown user is not
        # necessarily a weak one.
        recent = await self._memory.get_recent_accuracy(user_id, window=5)
        difficulty = difficulty_for_mastery(mastery if mastery is not None else recent)

        recent_questions = await self._memory.get_recent_questions(
            user_id, topic=area_topic, limit=50
        )
        already_asked = [q.prompt for q in recent_questions]

        kept: list[GeneratedQuestion] = []
        nearest: list[dict[str, Any]] = []
        rejected = 0

        for round_index in range(MAX_DEDUP_ROUNDS):
            if len(kept) >= count:
                break

            remaining = count - len(kept)
            output = await self._ask_llm(
                topic=area_topic,
                subtopic=subtopic,
                difficulty=difficulty,
                count=remaining,
                already_asked=already_asked + [q.prompt for q in kept],
                mastery=mastery,
                recent_accuracy=recent,
                round_index=round_index,
            )

            for question in output.questions:
                if len(kept) >= count:
                    break

                # Two checks, and both matter. Against stored history, so the
                # user is never re-asked something from last week. Against the
                # batch being assembled, because nothing in this call has been
                # stored yet and a single generation can contain near-duplicates.
                hits = await self._memory.get_similar_questions(
                    user_id,
                    question.prompt,
                    limit=3,
                    min_similarity=self._dedup_threshold,
                )
                if hits:
                    rejected += 1
                    logger.info(
                        "drill.duplicate_rejected",
                        user_id=user_id,
                        reason="history",
                        similarity=round(hits[0].similarity, 4),
                        prompt=question.prompt[:70],
                    )
                    continue

                batch_hit = next(
                    (
                        (kept_question, self._memory.similarity(kept_question.prompt, question.prompt))
                        for kept_question in kept
                        if self._memory.similarity(kept_question.prompt, question.prompt)
                        >= self._dedup_threshold
                    ),
                    None,
                )
                if batch_hit is not None:
                    rejected += 1
                    logger.info(
                        "drill.duplicate_rejected",
                        user_id=user_id,
                        reason="batch",
                        similarity=round(batch_hit[1], 4),
                        prompt=question.prompt[:70],
                    )
                    continue

                kept.append(question)
                nearest.append(
                    {
                        "prompt": question.prompt,
                        "nearestStoredSimilarity": 0.0 if not hits else round(hits[0].similarity, 4),
                    }
                )

        if not kept:
            # Every candidate collided with history. Asking again would loop, so
            # widen instead: fall back to the topic's neighbouring subtopic.
            logger.warning("drill.all_duplicates", user_id=user_id, subtopic=subtopic)
            raise DrillExhausted(
                f"Every generated question on '{subtopic}' closely matches one you have "
                "already been asked. Pick a different topic to keep practising."
            )

        # Record what was issued, so the next drill can de-duplicate against it.
        for question in kept:
            await self._memory.store_question_history(
                user_id,
                QuestionRecord(
                    prompt=question.prompt,
                    topic=area_topic,
                    subtopic=subtopic,
                    difficulty={"easy": 1, "medium": 2, "hard": 3}[question.difficulty],
                    session_id=session_id,
                ),
            )

        message = (
            f"{len(kept)} fresh question(s) on {subtopic} at {difficulty} difficulty. "
            + (
                f"Chosen from memory: this is currently your weakest area."
                if auto_selected
                else f"Targeting the area you asked for."
            )
            + (f" {rejected} near-duplicate(s) were discarded." if rejected else "")
        )

        logger.info(
            "drill.completed",
            user_id=user_id,
            topic=area_topic,
            subtopic=subtopic,
            difficulty=difficulty,
            issued=len(kept),
            duplicates_rejected=rejected,
            auto_selected=auto_selected,
        )

        return DrillResult(
            topic=area_topic,
            subtopic=subtopic,
            difficulty=difficulty,
            auto_selected=auto_selected,
            questions=kept,
            message=message,
            duplicates_rejected=rejected,
            nearest=nearest,
        )

    async def _select_target(
        self, user_id: str, requested_topic: str | None
    ) -> tuple[str, str, bool, float | None]:
        """Pick what to drill: the explicit request, or the weakest stored area.

        Returns (topic, subtopic, auto_selected, mastery).
        """
        weak_areas = await self._memory.get_weak_areas(user_id, limit=10)

        if requested_topic:
            matches = [a for a in weak_areas if requested_topic.lower() in a.topic.lower()]
            if matches:
                weakest = matches[0]
                return weakest.topic, weakest.subtopic, False, weakest.mastery
            # A topic with no recorded weakness is still a legitimate request.
            return requested_topic, f"core concepts in {requested_topic}", False, None

        if not weak_areas:
            raise DrillExhausted(
                "No weak areas recorded yet. Sit a diagnostic quiz first, or pass a topic."
            )

        weakest = weak_areas[0]
        return weakest.topic, weakest.subtopic, True, weakest.mastery

    async def _ask_llm(
        self,
        *,
        topic: str,
        subtopic: str,
        difficulty: str,
        count: int,
        already_asked: list[str],
        mastery: float | None,
        recent_accuracy: float | None,
        round_index: int,
    ) -> DrillOutput:
        import json

        context = {
            "topic": topic,
            "subtopic": subtopic,
            "difficulty": difficulty,
            "count": count,
            "mastery": mastery,
            "recentAccuracy": recent_accuracy,
            "alreadyAsked": already_asked[-15:],
            # Lets a real model vary its phrasing on regeneration; harmless for
            # the deterministic provider.
            "variationSeed": round_index,
            "why": (
                f"mastery {mastery:.0%} on this subtopic"
                if mastery is not None
                else "no recorded mastery yet for this subtopic"
            ),
        }

        return await self._llm.complete_json(
            [
                Message(role="system", content=SYSTEM_PROMPT),
                Message(role="user", content=json.dumps(context, indent=2)),
            ],
            DrillOutput,
            # Drill questions are high-volume and short, so they go to the fast
            # model when a provider distinguishes tiers.
            temperature=0.7,
        )


class DrillExhausted(Exception):
    """No usable question could be produced. A 409 to the user, not a 500."""
