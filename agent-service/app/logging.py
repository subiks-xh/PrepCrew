"""Structured logging with request-id propagation.

Every log line carries the request id, and the same id is accepted from the
backend on the way in and echoed on the way out. A single user action therefore
produces one traceable line of evidence across HTTP -> queue -> agent -> memory,
which is the only way to debug "why did the Drill Sergeant pick that question"
after the fact.
"""

from __future__ import annotations

import logging
import sys
from contextvars import ContextVar
from typing import Any

import structlog

REQUEST_ID: ContextVar[str] = ContextVar("request_id", default="-")
USER_ID: ContextVar[str] = ContextVar("user_id", default="-")

_configured = False


def _inject_ids(_logger: Any, _method: str, event_dict: dict) -> dict:
    event_dict.setdefault("request_id", REQUEST_ID.get())
    event_dict.setdefault("user_id", USER_ID.get())
    return event_dict


def configure_logging(level: str = "INFO") -> None:
    """Idempotent. Called once at startup and again by tests."""
    global _configured

    logging.basicConfig(
        format="%(message)s",
        stream=sys.stdout,
        level=getattr(logging, level.upper(), logging.INFO),
        force=True,
    )

    structlog.configure(
        processors=[
            structlog.contextvars.merge_contextvars,
            _inject_ids,
            structlog.processors.add_log_level,
            structlog.processors.TimeStamper(fmt="iso", utc=True),
            structlog.processors.StackInfoRenderer(),
            structlog.processors.format_exc_info,
            structlog.processors.JSONRenderer(),
        ],
        wrapper_class=structlog.make_filtering_bound_logger(
            getattr(logging, level.upper(), logging.INFO)
        ),
        logger_factory=structlog.PrintLoggerFactory(file=sys.stdout),
        cache_logger_on_first_use=False,
    )
    _configured = True


def get_logger(name: str = "prepcrew"):
    if not _configured:
        configure_logging()
    return structlog.get_logger(name)


def bind_request(request_id: str | None, user_id: str | None = None) -> None:
    """Attach ids for the duration of the current async context."""
    REQUEST_ID.set(request_id or "-")
    if user_id:
        USER_ID.set(user_id)
