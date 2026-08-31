"""Provider selection.

One place decides whether the app talks to Groq or to the deterministic mock,
and it refuses to make that decision silently: running the mock where a real
provider was expected is an error, not a fallback.
"""

from __future__ import annotations

from ..config import Settings
from ..logging import get_logger
from .base import LLMNotConfigured, LLMProvider
from .mock import MockProvider

logger = get_logger(__name__)

_provider: LLMProvider | None = None


def build_provider(settings: Settings) -> LLMProvider:
    """Construct the configured provider, or raise explaining why it cannot."""
    if settings.mock_active:
        if settings.environment == "production" and not settings.allow_mock_llm_in_production:
            # Never silently degrade a production deployment to a fake.
            raise LLMNotConfigured(
                "LLM_MODE=mock in production requires ALLOW_MOCK_LLM_IN_PRODUCTION=true"
            )
        logger.warning(
            "llm.mock_active",
            reason="LLM_MODE=mock — responses are generated locally and are not from Groq",
        )
        return MockProvider()

    if not settings.groq_api_key:
        raise LLMNotConfigured(
            "GROQ_API_KEY is not set. Set it for live inference, or set LLM_MODE=mock "
            "for offline development."
        )

    # Imported here so an offline install does not need the SDK present.
    from .groq import GroqProvider

    return GroqProvider(
        api_key=settings.groq_api_key,
        model=settings.groq_model,
        fast_model=settings.groq_fast_model,
        base_url=settings.groq_base_url,
        timeout_seconds=settings.groq_timeout_seconds,
        max_retries=settings.groq_max_retries,
    )


def get_provider(settings: Settings) -> LLMProvider:
    """Process-wide singleton. `reset_provider` exists for tests."""
    global _provider
    if _provider is None:
        _provider = build_provider(settings)
    return _provider


def reset_provider() -> None:
    global _provider
    _provider = None
