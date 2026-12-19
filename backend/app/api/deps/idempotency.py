"""Idempotency-Key header for staff actions that move money or seats."""

import re
from typing import Annotated

from fastapi import Header

from app.core.exceptions import AppError

_KEY_PATTERN = re.compile(r"[A-Za-z0-9_-]{8,64}")


async def require_idempotency_key(
    idempotency_key: Annotated[str | None, Header(alias="Idempotency-Key")] = None,
) -> str:
    """The client's key for one intended action; repeating it must never act twice."""
    key = (idempotency_key or "").strip()
    if not _KEY_PATTERN.fullmatch(key):
        raise AppError(
            "Idempotency-Key header is required: 8 to 64 letters, numbers, hyphens or underscores.",
            status_code=422,
            code="validation_error",
        )
    return key
