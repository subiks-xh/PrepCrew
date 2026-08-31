"""Typed settings for the agent service.

Every value comes from the environment exactly once, here. Nothing else in the
service reads os.environ directly.
"""

from functools import lru_cache
from typing import Literal

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    # --- service -----------------------------------------------------------
    port: int = Field(default=8100, alias="PORT")
    log_level: str = Field(default="info", alias="LOG_LEVEL")
    environment: Literal["development", "test", "production"] = "development"

    # --- LLM provider ------------------------------------------------------
    llm_mode: Literal["live", "mock"] = Field(default="live", alias="LLM_MODE")
    allow_mock_llm_in_production: bool = Field(
        default=False, alias="ALLOW_MOCK_LLM_IN_PRODUCTION"
    )
    groq_api_key: str = Field(default="", alias="GROQ_API_KEY")
    # Root only — the Groq SDK appends /openai/v1 itself.
    groq_base_url: str = Field(default="https://api.groq.com", alias="GROQ_BASE_URL")
    groq_model: str = Field(default="llama-3.3-70b-versatile", alias="GROQ_MODEL")
    groq_fast_model: str = Field(default="llama-3.1-8b-instant", alias="GROQ_FAST_MODEL")
    llm_timeout_seconds: float = Field(default=60.0, alias="LLM_TIMEOUT_SECONDS")
    llm_max_retries: int = Field(default=2, alias="LLM_MAX_RETRIES")

    # --- embeddings --------------------------------------------------------
    # Groq has no embeddings API, so the default is the bundled offline
    # embedder. See docs/adr/0002.
    embedding_provider: Literal["local", "openai"] = Field(
        default="local", alias="EMBEDDING_PROVIDER"
    )
    embedding_dim: int = Field(default=256, alias="EMBEDDING_DIM")
    faiss_index_dir: str = Field(default="/data/faiss", alias="FAISS_INDEX_DIR")

    # --- integration -------------------------------------------------------
    backend_shared_secret: str = Field(default="", alias="BACKEND_SHARED_SECRET")

    @property
    def mock_active(self) -> bool:
        """True when responses are simulated locally rather than from Groq."""
        if self.llm_mode != "mock":
            return False
        if self.environment == "production" and not self.allow_mock_llm_in_production:
            return False
        return True

    @property
    def llm_ready(self) -> bool:
        return self.mock_active or bool(self.groq_api_key)

    def config_issues(self) -> list[str]:
        issues: list[str] = []
        if not self.llm_ready:
            issues.append("GROQ_API_KEY is not set — agent calls will return 503")
        elif self.groq_api_key and not self.groq_api_key.startswith("gsk_"):
            issues.append("GROQ_API_KEY does not look like a Groq key (expected 'gsk_' prefix)")
        if self.mock_active:
            issues.append("LLM_MODE=mock — responses are simulated locally, not from Groq")
        return issues


@lru_cache
def get_settings() -> Settings:
    return Settings()
