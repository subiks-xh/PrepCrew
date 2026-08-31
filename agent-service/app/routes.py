"""HTTP surface of the agent service.

Internal only: the backend calls these, never a browser. Every request carries
an `X-Request-Id` that is logged on every line this service emits, so one user
action can be followed from the API gateway through the queue to the memory
writes.
"""

from __future__ import annotations

import base64
import binascii
from typing import Any

from fastapi import APIRouter, Header, HTTPException, Request
from pydantic import BaseModel, Field, field_validator

from .agents.diagnostician import QuizAnswer
from .agents.drill_sergeant import DrillExhausted
from .agents.interviewer import InterviewState
from .agents.tools import ResumeParseError
from .graphs import PrepSessionState
from .llm.base import LLMError, LLMNotConfigured
from .logging import bind_request, get_logger

logger = get_logger(__name__)

router = APIRouter(prefix="/agents", tags=["agents"])


# --------------------------------------------------------------------- models --


class AnswerIn(BaseModel):
    prompt: str = Field(min_length=1)
    subtopic: str | None = None
    given: str | None = None
    expected: str = ""
    correct: bool = False


class DiagnoseRequest(BaseModel):
    user_id: str = Field(min_length=1, alias="userId")
    session_id: str | None = Field(default=None, alias="sessionId")
    topic: str = Field(default="General", max_length=120)
    answers: list[AnswerIn] = Field(min_length=1, max_length=100)

    model_config = {"populate_by_name": True}


class DrillRequest(BaseModel):
    user_id: str = Field(min_length=1, alias="userId")
    topic: str | None = Field(default=None, max_length=120)
    count: int = Field(default=3, ge=1, le=10)
    session_id: str | None = Field(default=None, alias="sessionId")

    model_config = {"populate_by_name": True}


class PrepSessionRequest(BaseModel):
    """The full handoff in one call: diagnose, then drill from the diagnosis."""

    user_id: str = Field(min_length=1, alias="userId")
    session_id: str | None = Field(default=None, alias="sessionId")
    topic: str = Field(default="General", max_length=120)
    answers: list[AnswerIn] = Field(min_length=1, max_length=100)
    count: int = Field(default=3, ge=1, le=10)

    model_config = {"populate_by_name": True}


class InterviewStartRequest(BaseModel):
    user_id: str = Field(min_length=1, alias="userId")
    session_id: str = Field(min_length=1, alias="sessionId")
    target_company: str = Field(min_length=1, max_length=120, alias="targetCompany")
    interview_type: str = Field(default="technical", max_length=60, alias="interviewType")

    model_config = {"populate_by_name": True}


class InterviewMessageRequest(InterviewStartRequest):
    user_message: str = Field(min_length=1, max_length=4000, alias="userMessage")
    history: list[dict[str, Any]] = Field(default_factory=list)
    end: bool = False

    @field_validator("history")
    @classmethod
    def _cap_history(cls, value: list[dict[str, Any]]) -> list[dict[str, Any]]:
        # Unbounded transcripts would grow the prompt every turn until the model
        # refused it. The agent only needs recent context to follow up well.
        return value[-20:]


class InterviewEndRequest(BaseModel):
    user_id: str = Field(min_length=1, alias="userId")
    session_id: str = Field(min_length=1, alias="sessionId")
    target_company: str = Field(max_length=120, alias="targetCompany")
    interview_type: str = Field(default="technical", max_length=60, alias="interviewType")
    transcript: list[dict[str, Any]] = Field(min_length=1)

    model_config = {"populate_by_name": True}


class ResumeReviewRequest(BaseModel):
    user_id: str = Field(min_length=1, alias="userId")
    target_company: str = Field(min_length=1, max_length=120, alias="targetCompany")
    job_description: str = Field(default="", max_length=8000, alias="jobDescription")
    resume_text: str | None = Field(default=None, max_length=100_000, alias="resumeText")
    #: Base64 PDF, for the upload path.
    resume_pdf_b64: str | None = Field(default=None, alias="resumePdf")

    model_config = {"populate_by_name": True}

    @field_validator("resume_text", "resume_pdf_b64")
    @classmethod
    def _strip_empty(cls, value: str | None) -> str | None:
        if value is not None and not value.strip():
            return None
        return value


class RebuildRequest(BaseModel):
    user_id: str = Field(min_length=1, alias="userId")

    model_config = {"populate_by_name": True}


# --------------------------------------------------------------------- plumbing --


def _weak_area_payload(area) -> dict[str, Any]:
    return area.to_dict()


def _decode_pdf(raw: str) -> bytes:
    try:
        return base64.b64decode(raw, validate=True)
    except (binascii.Error, ValueError) as exc:
        raise HTTPException(
            status_code=400,
            detail={"message": "resumePdf is not valid base64", "code": "validation_error"},
        ) from exc


def _translate(exc: Exception) -> HTTPException:
    """Map internal failures onto a consistent error envelope."""
    if isinstance(exc, LLMNotConfigured):
        status, code = 503, "invalid_api_key"
    elif isinstance(exc, LLMError):
        status, code = exc.status_code, exc.code
    elif isinstance(exc, DrillExhausted):
        status, code = 409, "drill_exhausted"
    elif isinstance(exc, ResumeParseError):
        status, code = 422, "resume_unreadable"
    elif isinstance(exc, ValueError):
        status, code = 400, "validation_error"
    else:
        raise exc
    return HTTPException(status_code=status, detail={"message": str(exc), "code": code})


def _state(request: InterviewStartRequest, session_id: str) -> InterviewState:
    return InterviewState(
        session_id=session_id,
        user_id=request.user_id,
        target_company=request.target_company,
        interview_type=request.interview_type,
    )


def _require_caller(secret: str, supplied: str | None) -> None:
    """Reject callers that are not the backend, when a secret is configured."""
    if not secret:
        return
    if supplied != secret:
        raise HTTPException(
            status_code=401,
            detail={"message": "Caller is not authorised", "code": "unauthorised"},
        )


# -------------------------------------------------------------------- endpoints --


@router.post("/diagnose")
async def diagnose(payload: DiagnoseRequest, request: Request) -> dict[str, Any]:
    services = request.app.state.services
    _require_caller(services.settings.backend_shared_secret, request.headers.get("x-service-token"))
    bind_request(request.headers.get("x-request-id"), payload.user_id)

    try:
        result = await services.diagnostician.diagnose(
            user_id=payload.user_id,
            answers=[QuizAnswer.from_dict(a.model_dump()) for a in payload.answers],
            topic=payload.topic,
            session_id=payload.session_id,
        )
    except Exception as exc:
        raise _translate(exc) from exc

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
        "updatedAreas": [_weak_area_payload(a) for a in result.updated_areas],
        "topWeakAreas": [_weak_area_payload(a) for a in result.top_weak_areas],
    }


@router.post("/drill")
async def drill(payload: DrillRequest, request: Request) -> dict[str, Any]:
    services = request.app.state.services
    _require_caller(services.settings.backend_shared_secret, request.headers.get("x-service-token"))
    bind_request(request.headers.get("x-request-id"), payload.user_id)

    try:
        result = await services.drill_sergeant.generate(
            user_id=payload.user_id,
            topic=payload.topic,
            count=payload.count,
            session_id=payload.session_id,
        )
    except Exception as exc:
        raise _translate(exc) from exc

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


@router.post("/prep-session")
async def prep_session(payload: PrepSessionRequest, request: Request) -> dict[str, Any]:
    """Run the diagnose -> drill graph. One call, one traceable request id."""
    services = request.app.state.services
    _require_caller(services.settings.backend_shared_secret, request.headers.get("x-service-token"))
    bind_request(request.headers.get("x-request-id"), payload.user_id)

    graph = request.app.state.prep_session_graph
    initial: PrepSessionState = {
        "user_id": payload.user_id,
        "topic": payload.topic,
        "session_id": payload.session_id or "",
        "answers": [a.model_dump() for a in payload.answers],
        "count": payload.count,
    }

    try:
        final = await graph.ainvoke(initial)
    except Exception as exc:
        raise _translate(exc) from exc

    return {
        "diagnosis": final.get("diagnosis"),
        "updatedAreas": final.get("updated_areas", []),
        "topWeakAreas": final.get("top_weak_areas", []),
        "drill": final.get("drill"),
    }


@router.post("/interview/start")
async def interview_start(payload: InterviewStartRequest, request: Request) -> dict[str, Any]:
    services = request.app.state.services
    _require_caller(services.settings.backend_shared_secret, request.headers.get("x-service-token"))
    bind_request(request.headers.get("x-request-id"), payload.user_id)

    try:
        result = await services.interviewer.start(
            user_id=payload.user_id,
            session_id=payload.session_id,
            state=_state(payload, payload.session_id),
        )
    except Exception as exc:
        raise _translate(exc) from exc

    return {
        "message": result.message,
        "probedWeakArea": result.probed_weak_area,
        "probedTopic": result.probed_topic,
        "exchanges": result.exchanges,
        "maxExchanges": services.interviewer.max_exchanges,
    }


@router.post("/interview/message")
async def interview_message(payload: InterviewMessageRequest, request: Request) -> dict[str, Any]:
    services = request.app.state.services
    _require_caller(services.settings.backend_shared_secret, request.headers.get("x-service-token"))
    bind_request(request.headers.get("x-request-id"), payload.user_id)

    state = _state(payload, payload.session_id)
    state.history = list(payload.history)

    interviewer = services.interviewer
    try:
        result = await interviewer.respond(
            user_id=payload.user_id, state=state, user_message=payload.user_message
        )
        if payload.end or result.turn_index >= interviewer.max_exchanges:
            concluded = await interviewer.conclude(user_id=payload.user_id, state=state)
            return {
                "message": result.message,
                "probedWeakArea": result.probed_weak_area,
                "probedTopic": result.probed_topic,
                "exchanges": result.exchanges,
                "completed": True,
                "feedback": concluded.feedback.to_dict(),
            }
    except Exception as exc:
        raise _translate(exc) from exc

    return {
        "message": result.message,
        "probedWeakArea": result.probed_weak_area,
        "probedTopic": result.probed_topic,
        "exchanges": result.exchanges,
        "completed": False,
        "feedback": None,
    }


@router.post("/interview/end")
async def interview_end(payload: InterviewEndRequest, request: Request) -> dict[str, Any]:
    services = request.app.state.services
    _require_caller(services.settings.backend_shared_secret, request.headers.get("x-service-token"))
    bind_request(request.headers.get("x-request-id"), payload.user_id)

    state = _state(payload, payload.session_id)
    state.history = list(payload.transcript)
    state.probes_used = [
        str(turn.get("probedTopic"))
        for turn in payload.transcript
        if turn.get("probedWeakArea") and turn.get("probedTopic")
    ]

    try:
        result = await services.interviewer.conclude(user_id=payload.user_id, state=state)
    except Exception as exc:
        raise _translate(exc) from exc

    return {"feedback": result.feedback.to_dict(), "exchanges": result.exchanges}


@router.post("/resume/review")
async def resume_review(payload: ResumeReviewRequest, request: Request) -> dict[str, Any]:
    services = request.app.state.services
    _require_caller(services.settings.backend_shared_secret, request.headers.get("x-service-token"))
    bind_request(request.headers.get("x-request-id"), payload.user_id)

    pdf_bytes = _decode_pdf(payload.resume_pdf_b64) if payload.resume_pdf_b64 else None

    try:
        result = await services.resume_reviewer.review(
            target_company=payload.target_company,
            job_description=payload.job_description,
            resume_text=payload.resume_text,
            resume_pdf=pdf_bytes,
        )
    except Exception as exc:
        raise _translate(exc) from exc

    return {
        "atsScore": round(result.ats_score, 4),
        "rubric": result.rubric.to_dict(),
        "review": {
            "overallAssessment": result.review.overall_assessment,
            "strengths": list(result.review.strengths),
            "comments": [
                {
                    "section": c.section,
                    "quote": c.quote,
                    "issue": c.issue,
                    "suggestion": c.suggestion,
                    "severity": c.severity,
                }
                for c in result.review.comments
            ],
        },
        "source": result.source,
        "pages": result.pages,
    }


# --------------------------------------------------------------- memory admin --


@router.get("/memory/weak-areas")
async def list_weak_areas(
    request: Request, userId: str, limit: int = 20
) -> dict[str, Any]:
    services = request.app.state.services
    _require_caller(services.settings.backend_shared_secret, request.headers.get("x-service-token"))
    bind_request(request.headers.get("x-request-id"), userId)

    areas = await services.memory.get_weak_areas(userId, limit=limit)
    stats = await services.memory.index_stats(userId)
    return {"weakAreas": [a.to_dict() for a in areas], "index": stats}


@router.post("/memory/rebuild-index")
async def rebuild_index(payload: RebuildRequest, request: Request) -> dict[str, Any]:
    """Force a FAISS rebuild from Postgres. The embedder-migration path."""
    services = request.app.state.services
    _require_caller(services.settings.backend_shared_secret, request.headers.get("x-service-token"))
    bind_request(request.headers.get("x-request-id"), payload.user_id)

    count = await services.memory.rebuild_index(payload.user_id)
    stats = await services.memory.index_stats(payload.user_id)
    return {"rebuilt": count, "index": stats}
