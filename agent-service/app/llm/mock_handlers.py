"""Schema-specific mock responses.

Separated from `mock.py` so the mock provider stays free of agent imports at
module load time. Each builder reads the JSON context the agent actually sent
and derives a response from it — see the module docstring in `mock.py` for why
that matters.
"""

from __future__ import annotations

import re
from typing import Any

from .base import Message
from .mock import _parse_context, _seed, subtopics_for

# Templates are deliberately varied: the Drill Sergeant has to prove it does not
# repeat itself, which it cannot do against a mock that returns one fixed shape.
_QUESTION_TEMPLATES = [
    "Which of these best describes {sub} when the input is empty?",
    "A candidate claims {sub} runs in O(n log n). In which case does that break down?",
    "You must implement {sub} under a tight memory budget. Which trade-off is correct?",
    "Which invariant must hold for {sub} to stay correct after an insert?",
    "Which bug is most likely in a first attempt at {sub}?",
    "Given a failing test on {sub}, which diagnosis is most likely?",
    "Which approach to {sub} minimises repeated work on overlapping subproblems?",
    "Why would {sub} behave differently on a sorted versus an unsorted input?",
]

_EXPLANATIONS = [
    "The invariant is what makes the step safe; dropping it silently corrupts later state.",
    "Empty input is the case most implementations get wrong because the loop never runs.",
    "Overlapping subproblems are what justify memoisation; without them it is pure overhead.",
    "The bound assumes the comparison cost stays constant, which is not true for all inputs.",
    "Off-by-one errors here come from conflating an index with a count.",
]

_DISTRACTORS = [
    "It is always safe to skip the check for empty input.",
    "Memoisation only helps when subproblems never overlap.",
    "The bound holds regardless of comparison cost.",
    "An index and a count are interchangeable here.",
    "Sorting the input first removes the need for the invariant.",
]

_ACTION_VERBS = (
    "built",
    "designed",
    "implemented",
    "led",
    "optimised",
    "shipped",
    "migrated",
    "automated",
    "reduced",
    "increased",
)


def build(schema: type, messages: list[Message], *, call_index: int) -> dict[str, Any]:
    """Return a schema-shaped payload derived from the messages."""
    context = _parse_context(messages)
    name = schema.__name__

    handler = _HANDLERS.get(name)
    if handler is None:
        raise ValueError(f"MockProvider has no handler for schema {name!r}")
    return handler(context, messages, call_index)


# ------------------------------------------------------------- diagnostician --


def _diagnosis(context: dict, messages: list[Message], call_index: int) -> dict[str, Any]:
    answers = context.get("answers") or []
    missed = [a for a in answers if not a.get("correct")]
    topic = str(context.get("topic") or "General")

    # Prefer subtopics the candidate actually got wrong. Only fall back to the
    # library when there is nothing to go on, so the diagnosis is grounded in
    # real answers rather than invented.
    observed: list[tuple[str, str, dict]] = []
    for answer in missed:
        subtopic = str(answer.get("subtopic") or "").strip()
        if subtopic:
            observed.append((topic, subtopic, answer))

    # No misses means no invented weaknesses: the Diagnostician handles a clean
    # session without calling for a report at all, and this guard keeps the mock
    # honest if it is called directly.

    seen: set[tuple[str, str]] = set()
    weak_areas: list[dict[str, Any]] = []
    for area_topic, subtopic, answer in observed:
        key = (area_topic.lower(), subtopic.lower())
        if key in seen:
            continue
        seen.add(key)

        # Mastery reflects how the candidate actually did on this subtopic.
        attempts = [a for a in missed if (a.get("subtopic") or "").lower() == subtopic.lower()]
        correct_for_sub = sum(
            1 for a in answers if (a.get("subtopic") or "").lower() == subtopic.lower() and a.get("correct")
        )
        total_for_sub = correct_for_sub + len(attempts)
        mastery = 0.0 if total_for_sub == 0 else round(correct_for_sub / total_for_sub, 4)

        given = str(answer.get("given") or "no answer")
        expected = str(answer.get("expected") or "the expected option")
        weak_areas.append(
            {
                "topic": area_topic,
                "subtopic": subtopic,
                "mastery": min(mastery, 0.5),
                "evidence": (
                    f"Answered '{_clip(given, 80)}' where '{_clip(expected, 80)}' was correct on "
                    f"{len(attempts)} of {total_for_sub} attempt(s) covering this subtopic."
                ),
                "recommendation": (
                    f"Work through {subtopic} with worked examples, then re-drill until three "
                    f"consecutive attempts are correct."
                ),
            }
        )

    if not weak_areas:
        return {
            "summary": f"No incorrect answers recorded for this {topic} session.",
            "weak_areas": [],
            "strengths": sorted({str(a["subtopic"]) for a in answers if a.get("subtopic") and a.get("correct")})[:4],
        }

    correct_answers = [a for a in answers if a.get("correct")]
    strengths = sorted(
        {str(a["subtopic"]) for a in correct_answers if a.get("subtopic")}
    )[:4]

    score = context.get("score")
    summary = (
        f"You scored {score:.0%} on this {topic} session. "
        if isinstance(score, (int, float))
        else f"This {topic} session surfaced {len(weak_areas)} specific gap(s). "
    )
    summary += "The gaps below are narrow enough to drill directly rather than re-studying the whole topic."

    return {
        "summary": summary,
        "weak_areas": weak_areas[:4],
        "strengths": strengths,
    }


# ------------------------------------------------------------ drill sergeant --


def _drill(context: dict, messages: list[Message], call_index: int) -> dict[str, Any]:
    topic = str(context.get("topic") or "General")
    subtopic = str(context.get("subtopic") or subtopics_for(topic)[0])
    difficulty = str(context.get("difficulty") or "medium")
    count = max(1, min(10, int(context.get("count") or 3)))

    # Vary with the call index so repeated drills on the same subtopic produce
    # genuinely different questions. This is what lets the de-duplication path
    # be exercised: if the mock were constant, dedup would look broken.
    base = _seed(f"{topic}|{subtopic}|{difficulty}") + call_index * 7919

    questions: list[dict[str, Any]] = []
    for offset in range(count):
        pick = (base + offset * 31) % len(_QUESTION_TEMPLATES)
        correct_position = (base + offset) % 4
        correct_text = (
            f"It depends on the invariant that {subtopic} maintains across every step."
        )
        distractors = [
            _DISTRACTORS[(base + offset + step) % len(_DISTRACTORS)] for step in range(1, 4)
        ]
        options = distractors[:correct_position] + [correct_text] + distractors[correct_position:]

        questions.append(
            {
                "prompt": _QUESTION_TEMPLATES[pick].format(sub=subtopic),
                "options": options,
                "correct_index": correct_position,
                "explanation": _EXPLANATIONS[(base + offset) % len(_EXPLANATIONS)],
                "difficulty": difficulty,
            }
        )

    why = context.get("why") or f"{subtopic} is currently your weakest area in {topic}"
    return {
        "topic": topic,
        "subtopic": subtopic,
        "difficulty": difficulty,
        "questions": questions,
        "message": f"{count} fresh question(s) on {subtopic}, at {difficulty} difficulty — {why}.",
    }


# ----------------------------------------------------------------- interviewer --


def _interview_turn(context: dict, messages: list[Message], call_index: int) -> dict[str, Any]:
    last_answer = str(context.get("lastAnswer") or "").strip()
    history = context.get("history") or []
    weak_areas = context.get("weakAreas") or []
    turn_index = int(context.get("turnIndex") or len(history))

    if not last_answer and turn_index == 0:
        company = str(context.get("targetCompany") or "this company")
        kind = str(context.get("interviewType") or "technical")
        return {
            "message": (
                f"Thanks for joining. I'm running a {kind} interview for {company}. "
                "Walk me through a project you're proud of and the hardest technical "
                "decision you had to make in it."
            ),
            "probed_weak_area": False,
            "probed_topic": None,
        }

    # Whether to probe is the Interviewer's decision, not the model's — the mock
    # honours it so the agent's policy is what is under test.
    should_probe = bool(context.get("shouldProbe")) and bool(weak_areas)
    if should_probe:
        area = context.get("probeArea") or weak_areas[turn_index % len(weak_areas)]
        probe_topic = f"{area.get('topic')}: {area.get('subtopic')}"
        key_phrase = _key_phrase(last_answer)
        return {
            "message": (
                f"You mentioned {key_phrase}. Let me push on something related that we've "
                f"seen trip you up before — {area.get('subtopic')}. How would you handle it "
                "here, and what would make your approach break?"
            ),
            "probed_weak_area": True,
            "probed_topic": probe_topic,
        }

    key_phrase = _key_phrase(last_answer)
    follow_ups = [
        f"Say more about {key_phrase} — what specifically made that hard?",
        f"If I doubled the input size behind {key_phrase}, what breaks first?",
        f"You said {key_phrase}. What did you rule out before settling on that?",
        f"How would you explain {key_phrase} to a teammate who disagreed with it?",
    ]
    return {
        "message": follow_ups[(turn_index + call_index) % len(follow_ups)],
        "probed_weak_area": False,
        "probed_topic": None,
    }


def _interview_feedback(context: dict, messages: list[Message], call_index: int) -> dict[str, Any]:
    transcript = context.get("transcript") or []
    candidate_turns = [t for t in transcript if t.get("role") == "candidate"]
    weak_areas = context.get("weakAreas") or []

    # Score is a function of what the candidate actually said: how much they
    # said, and whether they used concrete detail rather than filler.
    total_chars = sum(len(str(t.get("content") or "")) for t in candidate_turns)
    detail = sum(
        1
        for t in candidate_turns
        if re.search(r"\d|because|therefore|trade-?off|complexity|O\(", str(t.get("content") or ""), re.I)
    )
    answered = len(candidate_turns) or 1

    base = min(0.9, 0.35 + min(total_chars / 2000.0, 0.3) + min(detail / answered, 1.0) * 0.25)
    score = round(max(0.15, min(0.95, base)), 4)

    probed = [
        f"{a.get('topic')}: {a.get('subtopic')}"
        for a in weak_areas
        if any(t.get("probedWeakArea") for t in transcript)
    ][:3]

    strengths = (
        ["Gave concrete detail rather than abstract claims."]
        if detail
        else ["Stayed on topic throughout."]
    )
    if total_chars / max(answered, 1) > 300:
        strengths.append("Explained reasoning step by step rather than jumping to answers.")

    improvements = []
    if detail < max(1, answered // 2):
        improvements.append("Quantify claims — say what changed and by how much.")
    if total_chars / max(answered, 1) < 120:
        improvements.append("Expand answers; several were too short to assess depth.")
    if probed:
        improvements.append(
            f"Revisit {'; '.join(probed)} — these came up again under questioning."
        )
    if not improvements:
        improvements.append("Practise stating the trade-off before the solution.")

    return {
        "score": score,
        "strengths": strengths[:3],
        "improvements": improvements[:4],
        "weak_areas_probed": probed,
        "recommendation": (
            f"Scored {score:.0%}. Focus next on {'; '.join(improvements[:2]).rstrip('.')}. "
            "Two more full-length interviews at this cadence should make the improvement stick."
        ),
    }


# ----------------------------------------------------------- resume reviewer --


def _resume_review(context: dict, messages: list[Message], call_index: int) -> dict[str, Any]:
    resume_text = str(context.get("resumeText") or "")
    company = str(context.get("targetCompany") or "the target company")
    rubric = context.get("rubric") or {}

    lines = [line.strip() for line in resume_text.splitlines() if line.strip()]
    comments: list[dict[str, Any]] = []

    # Comments quote text that is genuinely present, so the UI can highlight a
    # real span. Nothing here is invented.
    weak_lines = [
        line
        for line in lines
        if len(line) > 20 and not any(verb in line.lower() for verb in _ACTION_VERBS)
    ]
    for line in weak_lines[:4]:
        comments.append(
            {
                "section": "experience",
                "quote": _clip(line, 180),
                "issue": "Describes a responsibility rather than an outcome, with no measurable result.",
                "suggestion": (
                    "Rewrite as an achievement: what you changed, and by how much "
                    "(for example latency, error rate, or time saved)."
                ),
                "severity": "major",
            }
        )

    if not re.search(r"\d", resume_text):
        first = _clip(lines[0] if lines else "the résumé", 120)
        comments.append(
            {
                "section": "overall",
                "quote": first,
                "issue": "No numbers anywhere in the document.",
                "suggestion": "Add at least three quantified results — ATS systems and reviewers both look for them.",
                "severity": "major",
            }
        )

    if rubric.get("keywordMatches") is not None and rubric.get("keywordTotal"):
        ratio = rubric["keywordMatches"] / max(rubric["keywordTotal"], 1)
        if ratio < 0.5:
            missing = ", ".join(rubric.get("missingKeywords", [])[:5]) or "several listed requirements"
            comments.append(
                {
                    "section": "skills",
                    "quote": _clip(lines[-1] if lines else "skills", 120),
                    "issue": f"Only {rubric['keywordMatches']} of {rubric['keywordTotal']} "
                    f"keywords from the job description appear.",
                    "suggestion": f"Weave in the missing terms where they are true: {missing}.",
                    "severity": "major",
                }
            )

    if len(resume_text) < 900:
        comments.append(
            {
                "section": "overall",
                "quote": _clip(resume_text[:120] or "the résumé", 120),
                "issue": "The document is thin for the level being applied to.",
                "suggestion": f"Add one more substantial project with a stated outcome for {company}.",
                "severity": "minor",
            }
        )

    if not comments:
        comments.append(
            {
                "section": "formatting",
                "quote": _clip(lines[0] if lines else "the résumé", 120),
                "issue": "Structure reads clearly; the remaining risk is tailoring.",
                "suggestion": f"Mirror the exact phrasing {company} uses in the job description.",
                "severity": "info",
            }
        )

    strengths: list[str] = []
    if any(verb in resume_text.lower() for verb in _ACTION_VERBS):
        strengths.append("Uses action verbs in several places.")
    if re.search(r"\d+\s?%|\d+\s?(ms|s|x|users|requests)", resume_text, re.I):
        strengths.append("Includes quantified impact.")
    if not strengths:
        strengths.append("Sections are in a conventional order, which parses reliably.")

    score = rubric.get("totalScore")
    score_text = f"{score:.0%} against the rubric" if isinstance(score, (int, float)) else "the rubric"

    return {
        "overall_assessment": (
            f"Reviewed against {company}. The résumé scores {score_text}. "
            f"{len(comments)} specific edit(s) below, quoted from the document so you can find "
            "each one. The largest gains come from converting responsibilities into measured "
            "outcomes and from mirroring the job description's own vocabulary."
        ),
        "comments": comments[:10],
        "strengths": strengths[:4],
    }


# --------------------------------------------------------------------- utils --


def _clip(text: str, limit: int) -> str:
    text = " ".join(str(text).split())
    return text if len(text) <= limit else text[: limit - 1] + "…"


def _key_phrase(answer: str) -> str:
    """A short, real fragment of the candidate's answer to build a follow-up on."""
    words = [w for w in re.findall(r"[A-Za-z][A-Za-z'-]+", answer) if len(w) > 3]
    if not words:
        return "what you just described"
    start = 0
    return " ".join(words[start : start + 5]).lower()


_HANDLERS = {
    "DiagnosisOutput": _diagnosis,
    "DrillOutput": _drill,
    "InterviewTurn": _interview_turn,
    "InterviewFeedbackOutput": _interview_feedback,
    "ResumeReviewOutput": _resume_review,
}
