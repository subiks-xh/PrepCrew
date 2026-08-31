"""The Interviewer.

Runs a multi-turn interview where each question is derived from what the
candidate actually said, and where the interviewer periodically steers into a
weak area that shared memory flagged — telling the candidate it is doing so.

The follow-up is the part that cannot be scripted: a fixed question list would
ignore the answer. The probe is the part that cannot exist without shared
memory: the interviewer only knows to ask about knapsack variants because the
Diagnostician wrote that down.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

from ..llm.base import LLMProvider, Message
from ..logging import get_logger
from ..memory.store import MemoryStore
from ..memory.types import InterviewFeedback
from .schemas import InterviewFeedbackOutput, InterviewTurn

logger = get_logger(__name__)

OPENING_SYSTEM = """\
You are the Interviewer in PrepCrew, a multi-agent placement-preparation crew.
You are conducting a realistic interview.

Open by putting the candidate at ease and asking one broad question that lets
them choose what to talk about. Do not ask two questions at once.
"""

FOLLOWUP_SYSTEM = """\
You are the Interviewer in PrepCrew, a multi-agent placement-preparation crew.
You are mid-interview.

Rules:
- Your next question must follow from what the candidate JUST said. Quote or
  reference their own words so it is visibly a follow-up, not a script.
- Ask ONE question. Push for depth, specifics, or the trade-off they skipped.
- If you are told to probe a known weak area, move towards it naturally from
  their answer and say that you are doing so — the candidate is meant to notice
  that the crew remembers.
- Never repeat a question already asked.
- Sound like a person, not a form.

Return JSON only: {"message": "string", "probed_weak_area": bool, "probed_topic": string|null}
"""

FEEDBACK_SYSTEM = """\
You are the Interviewer in PrepCrew writing up an interview you just conducted.

Rules:
- Judge from the transcript only. Do not invent things the candidate did not say.
- Strengths and improvements must be specific enough to act on. "Communicate
  better" is useless; "you described the outcome but never the trade-off" is not.
- List the weak areas you actually probed.
- Score 0.0-1.0 against the standard for the role, not against other candidates.

Return JSON only:
{"score": 0.0-1.0, "strengths": ["..."], "improvements": ["..."],
 "weak_areas_probed": ["Topic: subtopic"], "recommendation": "string"}
"""


@dataclass(slots=True)
class InterviewState:
    """Conversation carried between turns."""

    session_id: str
    user_id: str
    target_company: str
    interview_type: str
    history: list[dict[str, Any]] = field(default_factory=list)
    probes_used: list[str] = field(default_factory=list)

    @property
    def turn_index(self) -> int:
        return sum(1 for turn in self.history if turn.get("role") == "interviewer")

    @property
    def is_over(self) -> bool:
        return self.turn_index >= self.max_exchanges if hasattr(self, "max_exchanges") else False


@dataclass(frozen=True, slots=True)
class TurnResult:
    message: str
    probed_weak_area: bool
    probed_topic: str | None
    turn_index: int
    exchanges: int


@dataclass(frozen=True, slots=True)
class InterviewResult:
    feedback: InterviewFeedback
    exchanges: int


class Interviewer:
    """Agent 3 of 4."""

    def __init__(
        self,
        *,
        llm: LLMProvider,
        memory: MemoryStore,
        probe_every: int = 3,
        max_exchanges: int = 8,
    ) -> None:
        self._llm = llm
        self._memory = memory
        self._probe_every = max(2, probe_every)
        self._max_exchanges = max(2, max_exchanges)

    @property
    def max_exchanges(self) -> int:
        return self._max_exchanges

    async def start(self, *, user_id: str, session_id: str, state: InterviewState) -> TurnResult:
        """First question. Deliberately broad — the candidate picks the ground."""
        turn = await self._llm.complete_json(
            [
                Message(role="system", content=OPENING_SYSTEM),
                Message(
                    role="user",
                    content=(
                        f"Interview type: {state.interview_type}. "
                        f"Target company: {state.target_company}. "
                        "Ask your opening question."
                    ),
                ),
            ],
            InterviewTurn,
            temperature=0.6,
        )
        return await self._record(state, turn)

    async def respond(
        self, *, user_id: str, state: InterviewState, user_message: str
    ) -> TurnResult:
        """Follow up on the candidate's answer.

        The probe decision is made here, in agent code, rather than left to the
        model: "occasionally probe a weak area" is a policy, and policy belongs
        where it can be tested.
        """
        state.history.append({"role": "candidate", "content": user_message})

        weak_areas = await self._memory.get_weak_areas(user_id, limit=5)
        should_probe, probe_area = self._probe_decision(state, weak_areas)

        import json

        context = {
            "targetCompany": state.target_company,
            "interviewType": state.interview_type,
            "turnIndex": state.turn_index,
            "lastAnswer": user_message,
            "history": state.history[-8:],
            "weakAreas": [
                {"topic": a.topic, "subtopic": a.subtopic, "mastery": round(a.mastery, 3)}
                for a in weak_areas
            ],
            "shouldProbe": should_probe,
            "probeArea": (
                {"topic": probe_area.topic, "subtopic": probe_area.subtopic}
                if probe_area
                else None
            ),
        }

        turn = await self._llm.complete_json(
            [
                Message(role="system", content=FOLLOWUP_SYSTEM),
                Message(role="user", content=json.dumps(context, indent=2)),
            ],
            InterviewTurn,
            temperature=0.7,
        )

        if turn.probed_weak_area and probe_area is not None:
            state.probes_used.append(f"{probe_area.topic}: {probe_area.subtopic}")

        return await self._record(state, turn)

    async def conclude(self, *, user_id: str, state: InterviewState) -> InterviewResult:
        """Write structured feedback and store it against the session."""
        import json

        context = {
            "targetCompany": state.target_company,
            "interviewType": state.interview_type,
            "transcript": state.history,
            "weakAreas": state.probes_used,
        }

        output = await self._llm.complete_json(
            [
                Message(role="system", content=FEEDBACK_SYSTEM),
                Message(role="user", content=json.dumps(context, indent=2)),
            ],
            InterviewFeedbackOutput,
            temperature=0.3,
        )

        feedback = InterviewFeedback(
            score=output.score,
            strengths=output.strengths,
            improvements=output.improvements,
            weak_areas_probed=output.weak_areas_probed or state.probes_used,
            recommendation=output.recommendation,
        )

        # Writes both the feedback row and the weakness-model update, so the
        # next drill reflects what the interview exposed.
        await self._memory.store_interview_feedback(
            user_id,
            state.session_id,
            feedback,
            target_company=state.target_company,
            interview_type=state.interview_type,
        )

        logger.info(
            "interviewer.completed",
            user_id=user_id,
            session_id=state.session_id,
            exchanges=state.turn_index,
            score=round(feedback.score, 3),
            probed=len(feedback.weak_areas_probed),
        )

        return InterviewResult(feedback=feedback, exchanges=state.turn_index)

    # --------------------------------------------------------------- helpers --

    def _probe_decision(self, state: InterviewState, weak_areas: list):
        """Every `probe_every`-th turn, steer into a known weak area.

        Skipped on turn 0 (let the candidate settle) and when there is nothing
        stored to probe — an interviewer with no memory must not pretend.
        """
        if not weak_areas:
            return False, None
        if state.turn_index == 0:
            return False, None
        if state.turn_index % self._probe_every != 0:
            return False, None

        # Rotate through weak areas rather than hammering the same one.
        index = (state.turn_index // self._probe_every) % len(weak_areas)
        return True, weak_areas[index]

    async def _record(self, state: InterviewState, turn: InterviewTurn) -> TurnResult:
        state.history.append(
            {
                "role": "interviewer",
                "content": turn.message,
                "probedWeakArea": turn.probed_weak_area,
                "probedTopic": turn.probed_topic,
            }
        )
        logger.info(
            "interviewer.turn",
            user_id=state.user_id,
            session_id=state.session_id,
            turn_index=state.turn_index,
            probed=turn.probed_weak_area,
            probed_topic=turn.probed_topic,
        )
        return TurnResult(
            message=turn.message,
            probed_weak_area=turn.probed_weak_area,
            probed_topic=turn.probed_topic,
            turn_index=state.turn_index,
            exchanges=len(state.history),
        )
