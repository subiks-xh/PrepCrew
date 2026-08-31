"""PrepCrew agent service.

Owns the four agents and the shared memory. Never exposed to a browser — the
backend is the only intended caller.
"""

from __future__ import annotations

from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from pydantic import ValidationError

from .config import Settings, get_settings
from .deps import build_services
from .graphs import build_prep_session_graph
from .llm.base import LLMError, LLMNotConfigured
from .logging import bind_request, configure_logging, get_logger
from .routes import router

logger = get_logger(__name__)


@asynccontextmanager
async def lifespan(app: FastAPI):
    settings: Settings = app.state.settings
    configure_logging(settings.log_level)

    try:
        services = await build_services(settings)
    except Exception as exc:
        # Fail the boot rather than serving 500s from a half-built container.
        logger.error("startup.failed", error=str(exc))
        raise

    app.state.services = services
    app.state.prep_session_graph = build_prep_session_graph(
        diagnostician=services.diagnostician,
        drill_sergeant=services.drill_sergeant,
    )

    for issue in settings.config_issues():
        logger.warning("startup.config_issue", issue=issue)
    logger.info("startup.complete", environment=settings.environment)

    try:
        yield
    finally:
        await services.close()
        logger.info("shutdown.complete")


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings or get_settings()
    configure_logging(settings.log_level)

    app = FastAPI(
        title="PrepCrew Agent Service",
        version="0.1.0",
        description=(
            "Multi-agent orchestration for PrepCrew: Diagnostician, Drill Sergeant, "
            "Interviewer and Resume Reviewer over a shared FAISS + PostgreSQL memory. "
            "Internal service — not intended for browser clients."
        ),
        lifespan=lifespan,
    )
    app.state.settings = settings

    @app.middleware("http")
    async def trace(request: Request, call_next):
        request_id = request.headers.get("x-request-id") or "-"
        bind_request(request_id)
        response = await call_next(request)
        response.headers["x-request-id"] = request_id
        return response

    @app.get("/health", tags=["ops"])
    async def health() -> JSONResponse:
        """Honest health.

        A service that cannot reach its LLM or its database is not healthy, and
        saying so is what lets an orchestrator route around it instead of
        queueing work that will fail.
        """
        issues = settings.config_issues()
        ready = settings.llm_ready and bool(settings.database_url)
        provider = getattr(getattr(app.state, "services", None), "llm", None)

        return JSONResponse(
            status_code=200 if ready else 503,
            content={
                "service": settings.service_name,
                "status": "ok" if ready else "degraded",
                "environment": settings.environment,
                "llm": {
                    "provider": provider.name if provider else "groq",
                    "mode": settings.llm_mode,
                    "ready": settings.llm_ready,
                    "model": settings.groq_model,
                    "fastModel": settings.groq_fast_model,
                },
                "embeddings": {
                    "provider": settings.embedding_provider,
                    "dim": settings.embedding_dim,
                },
                "issues": issues,
            },
        )

    @app.exception_handler(ValidationError)
    async def validation_handler(_request: Request, exc: ValidationError) -> JSONResponse:
        return JSONResponse(
            status_code=422,
            content={
                "error": {
                    "message": "Request validation failed",
                    "code": "validation_error",
                    "details": exc.errors(),
                }
            },
        )

    @app.exception_handler(LLMError)
    async def llm_handler(request: Request, exc: LLMError) -> JSONResponse:
        if isinstance(exc, LLMNotConfigured):
            logger.error("llm.not_configured", error=str(exc))
        else:
            logger.warning("llm.error", code=exc.code, error=str(exc))
        return JSONResponse(
            status_code=exc.status_code,
            content={"error": {"message": str(exc), "code": exc.code}},
        )

    @app.exception_handler(Exception)
    async def unhandled_handler(request: Request, exc: Exception) -> JSONResponse:
        # Log the detail, return the envelope. A stack trace in a response body
        # leaks internals to whoever triggered it.
        logger.error("unhandled", error=str(exc), path=request.url.path, exc_info=exc)
        return JSONResponse(
            status_code=500,
            content={"error": {"message": "Internal server error", "code": "internal_error"}},
        )

    app.include_router(router)

    @app.get("/", tags=["ops"])
    async def root() -> dict[str, str]:
        return {
            "service": "PrepCrew Agent Service",
            "docs": "/docs",
            "health": "/health",
        }

    return app


app = create_app()
