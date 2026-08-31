"""Agent service entry point.

Step 1 scaffold: the service boots, reports its configuration honestly, and
exposes /health for the orchestrator and Docker healthcheck. Agents, the
MemoryStore and the LangGraph wiring arrive in steps 2-6.
"""

from fastapi import FastAPI
from fastapi.responses import JSONResponse

from .config import get_settings

app = FastAPI(
    title="PrepCrew Agent Service",
    version="0.1.0",
    description="Multi-agent orchestration layer: Diagnostician, Drill Sergeant, Interviewer, Resume Reviewer.",
)


@app.get("/health")
async def health() -> JSONResponse:
    settings = get_settings()
    issues = settings.config_issues()

    return JSONResponse(
        status_code=200 if settings.llm_ready else 503,
        content={
            "service": "agent-service",
            "status": "ok" if settings.llm_ready else "degraded",
            "environment": settings.environment,
            "llm": {
                "provider": "groq",
                "mode": "mock" if settings.mock_active else "live",
                "ready": settings.llm_ready,
                "model": settings.groq_model,
                "fast_model": settings.groq_fast_model,
            },
            "embeddings": {
                "provider": settings.embedding_provider,
                "dim": settings.embedding_dim,
            },
            "issues": issues,
        },
    )


@app.get("/")
async def root() -> dict:
    return {"service": "PrepCrew Agent Service", "docs": "/docs", "health": "/health"}
