"""Automated WhatsApp sends: at most once per key, with the provider's message id kept."""

import logging
import uuid
from collections.abc import Awaitable, Callable
from datetime import UTC, datetime

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.integrations.whatsapp.client import NotificationResult
from app.models import MessageChannel, MessageLog, MessageStatus

logger = logging.getLogger(__name__)

# The provider refused or could not be reached: a failure, not a deliberate skip.
SEND_ERROR = "send_error"
_FAILURE_REASONS = ("provider_http_", "transport_error")


async def send_once(
    db: AsyncSession,
    *,
    key: str,
    send: Callable[[], Awaitable[NotificationResult]],
    customer_id: uuid.UUID | None = None,
    booking_id: uuid.UUID | None = None,
) -> tuple[MessageLog, bool]:
    """Send unless this key was already claimed. Returns the log row and whether it sent now.

    The claim is committed before the provider is called, so a retry or a second worker sees
    it and never sends twice. A claim left PENDING by a crash is not resent automatically.
    """
    existing = await db.scalar(select(MessageLog).where(MessageLog.idempotency_key == key))
    if existing is not None:
        return existing, False
    row = MessageLog(
        idempotency_key=key,
        customer_id=customer_id,
        booking_id=booking_id,
        channel=MessageChannel.WHATSAPP_API.value,
        status=MessageStatus.PENDING.value,
    )
    try:
        async with db.begin_nested():
            db.add(row)
    except IntegrityError:
        claimed = await db.scalar(select(MessageLog).where(MessageLog.idempotency_key == key))
        if claimed is None:  # pragma: no cover - the unique key is the only constraint here
            raise
        return claimed, False
    await db.commit()

    try:
        result = await send()
    except Exception:
        logger.exception("Automated WhatsApp send failed for key %s", key.split(":", 1)[0])
        row.status = MessageStatus.FAILED.value
        row.failure_code = SEND_ERROR
    else:
        if result.sent:
            row.status = MessageStatus.SENT.value
            row.provider_message_id = result.provider_message_id
            row.delivery_status = "SENT"
            row.delivery_updated_at = datetime.now(UTC)
        else:
            reason = result.skipped_reason or "skipped"
            failed = reason.startswith(_FAILURE_REASONS)
            row.status = (MessageStatus.FAILED if failed else MessageStatus.SKIPPED).value
            row.failure_code = reason[:60]
    await db.commit()
    return row, True
