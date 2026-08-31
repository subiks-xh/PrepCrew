"""The provider abstraction.

Agents call `complete_json(...)` and get a validated object. They never import
groq, never see an HTTP status, and never parse raw text. Swapping Groq for
another vendor is one file; swapping to a local model is one file. Nothing else
changes, and no agent needs a re-test.
"""

from __future__ import annotations

from abc import ABC, abstractmethod
from dataclasses import dataclass
from typing import Any, TypeVar

from pydantic import BaseModel, ValidationError

T = TypeVar("T", bound=BaseModel)


class LLMError(Exception):
    """Base class for provider failures."""

    #: HTTP status the API layer should return.
    status_code = 502
    code = "upstream_error"


class LLMNotConfigured(LLMError):
    status_code = 503
    code = "invalid_api_key"

    def __init__(self, message: str = "No LLM provider is configured") -> None:
        super().__init__(message)


class LLMTimeout(LLMError):
    status_code = 504
    code = "upstream_timeout"


class LLMRateLimited(LLMError):
    status_code = 429
    code = "rate_limited"


class LLMBadOutput(LLMError):
    status_code = 502
    code = "bad_model_output"


@dataclass(frozen=True, slots=True)
class Message:
    role: str  # "system" | "user" | "assistant"
    content: str

    def to_dict(self) -> dict[str, str]:
        return {"role": self.role, "content": self.content}


@dataclass(frozen=True, slots=True)
class Completion:
    text: str
    model: str
    prompt_tokens: int = 0
    completion_tokens: int = 0


class LLMProvider(ABC):
    """Anything that can turn messages into text."""

    name: str

    @abstractmethod
    async def complete(
        self,
        messages: list[Message],
        *,
        model: str | None = None,
        temperature: float = 0.4,
        max_tokens: int = 1024,
        json_mode: bool = False,
    ) -> Completion:
        ...

    async def complete_json(
        self,
        messages: list[Message],
        schema: type[T],
        *,
        model: str | None = None,
        temperature: float = 0.2,
        max_tokens: int = 1536,
    ) -> T:
        """Complete and validate against a pydantic model.

        Validation lives here rather than in each agent so that a malformed
        response is always the same error with the same status code, and so an
        agent can never accidentally trust unvalidated model text.
        """
        completion = await self.complete(
            messages,
            model=model,
            temperature=temperature,
            max_tokens=max_tokens,
            json_mode=True,
        )
        payload = _extract_json(completion.text)
        try:
            return schema.model_validate(payload)
        except ValidationError as exc:
            raise LLMBadOutput(
                f"Model returned JSON that does not match {schema.__name__}: {exc.error_count()} "
                f"validation error(s)"
            ) from exc

    @property
    def is_mock(self) -> bool:
        return False


def _extract_json(text: str) -> Any:
    """Parse JSON from a completion, tolerating the usual model sloppiness.

    Models wrap JSON in prose, in code fences, or both. Refusing to look for the
    object turns a recoverable response into a 502 for the user.
    """
    import json

    candidate = text.strip()
    if candidate.startswith("```"):
        candidate = candidate.strip("`")
        if candidate.lower().startswith("json"):
            candidate = candidate[4:]
        candidate = candidate.strip()

    try:
        return json.loads(candidate)
    except json.JSONDecodeError:
        pass

    start = candidate.find("{")
    end = candidate.rfind("}")
    if start != -1 and end > start:
        try:
            return json.loads(candidate[start : end + 1])
        except json.JSONDecodeError as exc:
            raise LLMBadOutput(f"Model output is not valid JSON: {exc}") from exc

    raise LLMBadOutput("Model output contained no JSON object")
