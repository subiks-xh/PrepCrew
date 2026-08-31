"""The Diagnostician -> Drill Sergeant handoff.

This is the integration test the design rests on. The Drill Sergeant is given no
topic and no subtopic: the only way it can produce a relevant drill is by
reading what the Diagnostician wrote to shared memory.
"""

import pytest

from app.agents.diagnostician import QuizAnswer
from app.graphs import build_prep_session_graph

pytestmark = pytest.mark.asyncio

USER = "u_test"


def quiz_answers(topic_subtopic_pairs):
    return [
        QuizAnswer(prompt=prompt, subtopic=sub, given="wrong", expected="right", correct=correct)
        for prompt, sub, correct in topic_subtopic_pairs
    ]


async def test_drill_targets_what_the_diagnostician_found(diagnostician, drill, store):
    await diagnostician.diagnose(
        user_id=USER,
        topic="Graphs",
        answers=quiz_answers([
            ("detect a cycle", "cycle detection in a directed graph", False),
            ("detect a cycle again", "cycle detection in a directed graph", False),
            ("shortest path", "Dijkstra with a binary heap", True),
        ]),
    )

    # No topic argument. Nothing but memory connects these two calls.
    result = await drill.generate(user_id=USER, count=3)

    assert result.auto_selected is True
    assert result.topic == "Graphs"
    assert "cycle detection" in result.subtopic.lower()


async def test_drill_difficulty_reflects_the_diagnosis(diagnostician, drill):
    await diagnostician.diagnose(
        user_id=USER,
        topic="Trees",
        answers=quiz_answers([
            ("balance after insert", "AVL rotations", False),
            ("balance after delete", "AVL rotations", False),
            ("height of tree", "AVL rotations", False),
        ]),
    )
    result = await drill.generate(user_id=USER, count=2)
    assert result.difficulty == "easy", "a candidate at zero mastery should get easy reps"


async def test_drill_does_not_repeat_the_diagnostic_questions(diagnostician, drill):
    prompts = [
        ("detect a cycle", "cycle detection in a directed graph", False),
        ("detect a cycle again", "cycle detection in a directed graph", False),
    ]
    await diagnostician.diagnose(user_id=USER, topic="Graphs", answers=quiz_answers(prompts))
    result = await drill.generate(user_id=USER, count=3)
    drill_prompts = {q.prompt for q in result.questions}
    assert not (drill_prompts & {"detect a cycle", "detect a cycle again"})


async def test_interviewer_sees_what_the_diagnostician_found(diagnostician, interviewer, store):
    """The same memory reaching a third agent."""
    from app.agents.interviewer import InterviewState

    await diagnostician.diagnose(
        user_id=USER,
        topic="Graphs",
        answers=quiz_answers([
            ("detect a cycle", "cycle detection in a directed graph", False),
            ("detect a cycle again", "cycle detection in a directed graph", False),
        ]),
    )

    state = InterviewState(session_id="iv", user_id=USER, target_company="Acme", interview_type="technical")
    await interviewer.start(user_id=USER, session_id="iv", state=state)

    probed = None
    for turn in range(1, 6):
        result = await interviewer.respond(user_id=USER, state=state, user_message=f"I worked on graphs, turn {turn}")
        if result.probed_weak_area:
            probed = result
            break

    assert probed is not None
    assert "cycle detection" in (probed.probed_topic or "").lower()


# --------------------------------------------------------------- the LangGraph --


async def test_prep_session_graph_runs_the_whole_handoff(diagnostician, drill):
    graph = build_prep_session_graph(diagnostician=diagnostician, drill_sergeant=drill)

    final = await graph.ainvoke({
        "user_id": USER,
        "topic": "Dynamic Programming",
        "session_id": "s9",
        "answers": [
            {"prompt": "knapsack with weight cap", "subtopic": "knapsack variants", "given": "greedy", "expected": "DP", "correct": False},
            {"prompt": "knapsack space", "subtopic": "knapsack variants", "given": "2D", "expected": "1D", "correct": False},
            {"prompt": "LCS", "subtopic": "sequence alignment", "given": "2D", "expected": "2D", "correct": True},
        ],
        "count": 3,
    })

    assert final["diagnosis"]["weakAreas"]
    assert final["drill"]["questions"]
    # The drill's target must be one of the diagnosed areas.
    diagnosed = {a["subtopic"].lower() for a in final["diagnosis"]["weakAreas"]}
    assert final["drill"]["subtopic"].lower() in diagnosed
    assert final["drill"]["autoSelected"] is True


async def test_graph_state_carries_the_diagnosis_to_the_drill(diagnostician, drill):
    graph = build_prep_session_graph(diagnostician=diagnostician, drill_sergeant=drill)
    final = await graph.ainvoke({
        "user_id": USER,
        "topic": "Graphs",
        "session_id": "s10",
        "answers": [
            {"prompt": "cycle detection", "subtopic": "cycle detection in a directed graph", "given": "x", "expected": "y", "correct": False},
        ],
        "count": 2,
    })
    assert final["drillable"] is True
    assert len(final["drill"]["questions"]) == 2
    assert final["updated_areas"]
