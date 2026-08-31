"""Groq provider.

Groq speaks the OpenAI chat-completions shape, so the official SDK is used
directly rather than hand-rolling HTTP. Retries cover the transient failures
that actually occur on a rate-limited endpoint — 429 and 5xx — and never retry a
4xx, because repeating a malformed request just burns quota.
"""

from __future__ import annotations

import asyncio
from typing import Any

from tenacity import (
    AsyncRetrying,
    retry_if_exception_type,
    stop_after_attempt,
    wait_exponential_jitter,
)

from ..logging import get_logger
from .base import (
    Completion,
    LLMError,
    LLMBadOutput,
    LLMNotConfigured,
    LLMRateLimited,
    LLMTimeout,
    Message,
)

logger = get_logger(__name__)


class _RetryableUpstream(LLMError):
    """Internal marker for "worth trying again"."""


class GroqProvider:
    """`LLMProvider` over Groq's hosted inference."""

    name = "groq"

    def __init__(
        self,
        *,
        api_key: str,
        model: str,
        fast_model: str,
        base_url: str = "https://api.groq.com",
        timeout_seconds: float = 60.0,
        max_retries: int = 3,
    ) -> None:
        if not api_key:
            raise LLMNotConfigured("GROQ_API_KEY is not set")

        # Imported lazily so a deployment that never uses Groq does not need the
        # SDK installed, and so tests can run without it.
        from groq import AsyncGroq

        self._client = AsyncGroq(
            api_key=api_key,
            # The SDK appends /openai/v1 itself — a base URL that already
            # contains it produces /openai/v1/openai/v1 and 404s.
            base_url=base_url,
            timeout=timeout_seconds,
            max_retries=0,  # retries are handled below, so they can be logged
        )
        self._model = model
        self._fast_model = fast_model
        self._max_retries = max(0, int(max_retries))

    @property
    def is_mock(self) -> bool:
        return False

    def _resolve_model(self, requested: str | None, tier: str) -> str:
        if requested:
            return requested
        return self._fast_model if tier == "fast" else self._model

    async def complete(
        self,
        messages: list[Message],
        *,
        model: str | None = None,
        temperature: float = 0.4,
        max_tokens: int = 1024,
        json_mode: bool = False,
        tier: str = "primary",
    ) -> Completion:
        resolved = self._resolve_model(model, tier)
        payload: dict[str, Any] = {
            "model": resolved,
            "messages": [m.to_dict() for m in messages],
            "temperature": temperature,
            "max_tokens": max_tokens,
        }
        if json_mode:
            payload["response_format"] = {"type": "json_object"}

        try:
            async for attempt in AsyncRetrying(
                stop=stop_after_attempt(self._max_retries + 1),
                wait=wait_exponential_jitter(initial=0.5, max=8.0),
                retry=retry_if_exception_type(_RetryableUpstream),
                reraise=True,
            ):
                with attempt:
                    try:
                        response = await self._client.chat.completions.create(**payload)
                    except Exception as exc:  # noqa: BLE001 - SDK raises a wide tree
                        raise self._classify(exc) from exc

                    choice = response.choices[0] if response.choices else None
                    if choice is None or not choice.message or choice.message.content is None:
                        raise LLMBadOutput("Groq returned a completion with no content")

                    usage = response.usage
                    return Completion(
                        text=choice.message.content,
                        model=response.model or resolved,
                        prompt_tokens=getattr(usage, "prompt_tokens", 0) or 0,
                        completion_tokens=getattr(usage, "completion_tokens", 0) or 0,
                    )
        except LLMError:
            raise
        except asyncio.CancelledError:
            raise
        except Exception as exc:  # pragma: no cover - defensive
            raise LLMError(f"Groq request failed: {exc}") from exc

        raise LLMBadOutput("Groq request produced no response")  # pragma: no cover

    @staticmethod
    def _classify(exc: Exception) -> LLMError:
        """Map the SDK's exception tree onto PrepCrew's error codes.

        Ordering matters: the SDK's timeout error subclasses its connection
        error, so checking the parent first would report timeouts as generic
        upstream failures.
        """
        name = type(exc).__name__
        message = str(exc)
        status = getattr(getattr(exc, "response", None), "status_code", None)
        if status is None:
            status = getattr(exc, "status_code", None)

        if "Timeout" in name or "timed out" in message.lower():
            return LLMTimeout(f"Groq request timed out: {message}")
        if status == 429 or "rate" in message.lower():
            return LLMRateLimited(f"Groq rate limit reached: {message}")
        if status in (401, 403):
            return LLMNotConfigured(f"Groq rejected the API key: {message}")
        if status is not None and 500 <= status < 600:
            return _RetryableUpstream(f"Groq upstream error {status}: {message}")
        if "Connection" in name or "APIConnection" in name:
            return _RetryableUpstream(f"Groq unreachable: {message}")
        if status is not None and 400 <= status < 500:
            return LLMBadOutput(f"Groq rejected the request ({status}): {message}")

        return _RetryableUpstream(f"Groq request failed: {message}")
