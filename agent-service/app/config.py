"""Typed environment configuration for the agent service.

Read once, here. Nothing else in this service touches os.environ.
"""

from __future__ import annotations

from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import Field, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=False,
    )

    environment: Literal["development", "test", "production"] = "development"
    service_name: str = "agent-service"
    host: str = "0.0.0.0"
    port: int = 8100
    log_level: str = "INFO"

    # --- LLM ----------------------------------------------------------------
    llm_mode: Literal["live", "mock"] = "live"
    #: Lets a deployment run the deterministic provider on purpose. Without it,
    #: mock mode in production is refused rather than silently used.
    allow_mock_llm_in_production: bool = False

    groq_api_key: str = ""
    groq_base_url: str = "https://api.groq.com"
    groq_model: str = "llama-3.3-70b-versatile"
    groq_fast_model: str = "llama-3.1-8b-instant"
    groq_timeout_seconds: float = 60.0
    groq_max_retries: int = 3

    # --- embeddings ---------------------------------------------------------
    #: PrepCrew's inference provider offers no embeddings endpoint, so the
    #: default is a local deterministic embedder. See docs/adr/0002.
    embedding_provider: Literal["local"] = "local"
    embedding_dim: int = Field(default=256, ge=16, le=4096)

    # --- state --------------------------------------------------------------
    database_url: str = ""
    faiss_data_dir: Path = Path("/data/faiss")
    #: Cosine floor for treating a generated question as a duplicate.
    dedup_similarity_threshold: float = Field(default=0.62, ge=0.0, le=1.0)

    # --- service-to-service -------------------------------------------------
    #: Shared secret the backend must present. Empty disables the check, which
    #: is only acceptable when the service is not reachable from outside.
    backend_shared_secret: str = ""

    # --- agent behaviour ----------------------------------------------------
    max_questions_per_drill: int = Field(default=10, ge=1, le=20)
    max_interview_exchanges: int = Field(default=8, ge=2, le=20)
    #: How often the Interviewer references a stored weak area.
    interview_probe_every: int = Field(default=3, ge=2, le=10)

    @field_validator("groq_base_url")
    @classmethod
    def _strip_openai_suffix(cls, value: str) -> str:
        """The Groq SDK appends /openai/v1 itself.

        A base URL that already carries it produces a doubled path and a 404
        that looks like a bad API key.
        """
        cleaned = value.rstrip("/")
        if cleaned.endswith("/openai/v1"):
            cleaned = cleaned[: -len("/openai/v1")]
        return cleaned

    # --- derived ------------------------------------------------------------

    @property
    def mock_active(self) -> bool:
        """True only when the deterministic provider should actually be used."""
        if self.llm_mode != "mock":
            return False
        if self.environment == "production" and not self.allow_mock_llm_in_production:
            return False
        return True

    @property
    def llm_ready(self) -> bool:
        if self.mock_active:
            return True
        return bool(self.groq_api_key)

    def config_issues(self) -> list[str]:
        """Everything misconfigured, surfaced by /health instead of hidden."""
        issues: list[str] = []
        if not self.database_url:
            issues.append("DATABASE_URL is not set — the memory store is unavailable")
        if self.llm_mode == "live" and not self.groq_api_key:
            issues.append("GROQ_API_KEY is not set — agent calls will return 503")
        if self.groq_api_key and not self.groq_api_key.startswith("gsk_"):
            issues.append("GROQ_API_KEY does not look like a Groq key (expected 'gsk_' prefix)")
        if self.mock_active:
            issues.append("LLM_MODE=mock — responses are simulated locally, not from Groq")
        if self.environment == "production" and not self.backend_shared_secret:
            issues.append("BACKEND_SHARED_SECRET is empty — the agent service accepts any caller")
        return issues


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    return Settings()


def reset_settings_cache() -> None:
    get_settings.cache_clear()
