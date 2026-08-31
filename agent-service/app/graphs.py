"""LangGraph orchestration.

Individual agents are plain classes — that keeps them unit-testable without a
graph runtime in the way. The graph is used where it earns its place: the
Diagnostician -> Drill Sergeant handoff, which is a real dataflow with state
that passes between nodes and a conditional edge that decides whether drilling
is even possible.

See docs/adr/0001 for why LangGraph rather than CrewAI.
"""

from __future__ import annotations

from typing import Any, TypedDict

from langgraph.graph import END, START, StateGraph

from .agents.diagnostician import Diagnostician, DiagnosisResult, QuizAnswer
from .agents.drill_sergeant import DrillExhausted, DrillResult, DrillSergeant
from .logging import get_logger

logger = get_logger(__name__)


class PrepSessionState(TypedDict, total=False):
    """State flowing through the diagnose -> drill graph."""

    user_id: str
    topic: str
    session_id: str
    answers: list[dict[str, Any]]
    count: int

    # Filled by nodes.
    diagnosis: dict[str, Any]
    updated_areas: list[dict[str, Any]]
    top_weak_areas: list[dict[str, Any]]
    drillable: bool
    drill: dict[str, Any]
    error: str


def _drill_payload(result: DrillResult) -> dict[str, Any]:
    return {
        "topic": result.topic,
        "subtopic": result.subtopic,
        "difficulty": result.difficulty,
        "autoSelected": result.auto_selected,
        "message": result.message,
        "duplicatesRejected": result.duplicates_rejected,
        "questions": [
            {
                "prompt": q.prompt,
                "options": q.options,
                "correctIndex": q.correct_index,
                "explanation": q.explanation,
                "difficulty": q.difficulty,
            }
            for q in result.questions
        ],
    }


def build_prep_session_graph(
    *, diagnostician: Diagnostician, drill_sergeant: DrillSergeant
) -> Any:
    """Diagnose a just-completed quiz and immediately produce a drill from it.

    This is the handoff the product is built around, expressed as a graph: the
    Drill Sergeant receives no arguments about what to drill. It reads the
    Diagnostician's output out of shared memory, so if the memory write were
    removed the drill would have nothing to target and the test would fail.
    """

    async def diagnose_node(state: PrepSessionState) -> PrepSessionState:
        answers = [QuizAnswer.from_dict(item) for item in state.get("answers", [])]
        result: DiagnosisResult = await diagnostician.diagnose(
            user_id=state["user_id"],
            answers=answers,
            topic=state.get("topic", "General"),
            session_id=state.get("session_id"),
        )
        return {
            "diagnosis": {
                "summary": result.diagnosis.summary,
                "weakAreas": [
                    {
                        "topic": a.topic,
                        "subtopic": a.subtopic,
                        "mastery": round(a.mastery, 4),
                        "evidence": a.evidence,
                        "recommendation": a.recommendation,
                    }
                    for a in result.diagnosis.weak_areas
                ],
                "strengths": list(result.diagnosis.strengths),
            },
            "updated_areas": [area.to_dict() for area in result.updated_areas],
            "top_weak_areas": [area.to_dict() for area in result.top_weak_areas],
            "drillable": bool(result.updated_areas),
        }

    async def drill_node(state: PrepSessionState) -> PrepSessionState:
        try:
            result = await drill_sergeant.generate(
                user_id=state["user_id"],
                # Deliberately no topic argument: the target must come from the
                # diagnosis that the previous node wrote to memory.
                count=int(state.get("count", 3)),
                session_id=state.get("session_id"),
            )
        except DrillExhausted as exc:
            return {"drill": {"error": str(exc)}}
        return {"drill": _drill_payload(result)}

    def route_after_diagnosis(state: PrepSessionState) -> str:
        if state.get("drillable"):
            return "drill"
        logger.warning("prep_session.not_drillable", user_id=state.get("user_id"))
        return END

    graph = StateGraph(PrepSessionState)
    graph.add_node("diagnose", diagnose_node)
    graph.add_node("drill", drill_node)
    graph.add_edge(START, "diagnose")
    graph.add_conditional_edges("diagnose", route_after_diagnosis, {"drill": "drill", END: END})
    graph.add_edge("drill", END)

    return graph.compile()
