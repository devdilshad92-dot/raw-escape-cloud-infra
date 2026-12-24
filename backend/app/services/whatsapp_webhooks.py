"""Meta WhatsApp webhooks: delivery updates for our sends and STOP replies. Off until configured.

Each event is recorded once in ``webhook_events`` (provider ``whatsapp``), so a repeated or
late delivery changes nothing. Message text is read only to spot STOP and is never stored.
"""

import hashlib
import hmac
import json
import logging
from dataclasses import dataclass, field
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.phone import to_e164
from app.models import Customer, MessageLog, WebhookEvent

logger = logging.getLogger(__name__)

PROVIDER = "whatsapp"
# Delivery only moves forward; a failure after delivery is ignored.
_RANK = {"SENT": 1, "FAILED": 2, "DELIVERED": 3, "READ": 4}
STOP_WORDS = frozenset({"STOP", "UNSUBSCRIBE", "STOP ALL", "OPT OUT"})


@dataclass
class WhatsAppWebhookResult:
    applied: int = 0
    duplicates: int = 0
    ignored: int = 0
    opted_out: int = 0
    errors: list[str] = field(default_factory=list)


def verify_meta_signature(raw_body: bytes, header: str | None, app_secret: str) -> bool:
    """X-Hub-Signature-256 is "sha256=" + HMAC-SHA256 of the unmodified body with the app secret."""
    if not app_secret or not header or not header.startswith("sha256="):
        return False
    expected = hmac.new(app_secret.encode(), raw_body, hashlib.sha256).hexdigest()
    return hmac.compare_digest(expected, header.removeprefix("sha256="))


def _sha(obj: Any) -> str:
    return hashlib.sha256(json.dumps(obj, sort_keys=True, default=str).encode()).hexdigest()


def _when(raw: Any) -> datetime:
    try:
        return datetime.fromtimestamp(int(raw), UTC)
    except (TypeError, ValueError, OverflowError, OSError):
        return datetime.now(UTC)


async def _claim(db: AsyncSession, event_id: str, event_type: str, obj: Any, status: str) -> bool:
    """Record the event; False when it was seen before (also under a concurrent delivery)."""
    if await db.scalar(select(WebhookEvent.id).where(WebhookEvent.event_id == event_id)):
        return False
    try:
        async with db.begin_nested():
            db.add(
                WebhookEvent(
                    provider=PROVIDER,
                    event_id=event_id,
                    event_type=event_type,
                    payload_sha256=_sha(obj),
                    status=status,
                )
            )
    except IntegrityError:
        return False
    return True


async def _apply_status(
    db: AsyncSession, item: dict[str, Any], result: WhatsAppWebhookResult
) -> None:
    message_id = str(item.get("id") or "")[:128]
    state = str(item.get("status") or "").upper()
    if not message_id or state not in _RANK:
        result.ignored += 1
        return
    event_id = f"wa_status:{message_id}:{state}"[:150]
    row = await db.scalar(
        select(MessageLog)
        .where(MessageLog.provider_message_id == message_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if row is None:
        # Not one of ours (or sent before tracking began): remember it so retries stay quiet.
        if await _claim(db, event_id, f"status.{state.lower()}", item, "IGNORED"):
            result.ignored += 1
        else:
            result.duplicates += 1
        await db.commit()
        return
    if not await _claim(db, event_id, f"status.{state.lower()}", item, "PROCESSED"):
        result.duplicates += 1
        await db.commit()
        return
    current = _RANK.get(row.delivery_status or "", 0)
    if _RANK[state] > current:
        row.delivery_status = state
        row.delivery_updated_at = _when(item.get("timestamp"))
        if state == "FAILED":
            errors = item.get("errors") or []
            code = errors[0].get("code") if errors and isinstance(errors[0], dict) else None
            row.failure_code = f"meta_{code}"[:60] if code is not None else "meta_failed"
        result.applied += 1
    else:
        # Older than what we already know (out of order): keep the newer state.
        result.ignored += 1
    await db.commit()


async def _apply_message(
    db: AsyncSession, item: dict[str, Any], result: WhatsAppWebhookResult
) -> None:
    from app.services.customers import resolve_active_customer

    message_id = str(item.get("id") or "")[:120]
    if not message_id:
        result.ignored += 1
        return
    text = item.get("text") if item.get("type") == "text" else None
    body = text.get("body") if isinstance(text, dict) else None
    is_stop = isinstance(body, str) and " ".join(body.upper().split()) in STOP_WORDS
    event_id = f"wa_message:{message_id}"[:150]
    kind = "message.stop" if is_stop else "message.other"
    # Only the fact of the message is kept: its id, type and a hash, never the text.
    meta = {"id": message_id, "type": item.get("type"), "timestamp": item.get("timestamp")}
    if not await _claim(db, event_id, kind, meta, "PROCESSED" if is_stop else "IGNORED"):
        result.duplicates += 1
        await db.commit()
        return
    if not is_stop:
        result.ignored += 1
        await db.commit()
        return
    phone = to_e164(f"+{item.get('from', '')}")
    customer = None
    if phone:
        customer = await db.scalar(
            select(Customer)
            .where(Customer.phone == phone)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
    if customer is not None and customer.merged_into_id is not None:
        survivor = await resolve_active_customer(db, customer)
        customer = await db.get(Customer, survivor.id, with_for_update=True, populate_existing=True)
    if customer is not None and (
        customer.marketing_consent or customer.marketing_consent_source != "WHATSAPP_STOP"
    ):
        # STOP also stops booking reminders on WhatsApp, unlike the campaign opt-out link.
        customer.marketing_consent = False
        customer.marketing_consent_at = datetime.now(UTC)
        customer.marketing_consent_source = "WHATSAPP_STOP"
        result.opted_out += 1
    await db.commit()


async def process_whatsapp_webhook(db: AsyncSession, payload: Any) -> WhatsAppWebhookResult:
    """Apply every status update and STOP reply in a verified Meta webhook payload."""
    result = WhatsAppWebhookResult()
    if not isinstance(payload, dict) or payload.get("object") != "whatsapp_business_account":
        result.ignored += 1
        return result
    for entry in payload.get("entry") or []:
        for change in (entry or {}).get("changes") or []:
            value = (change or {}).get("value") or {}
            if not isinstance(value, dict):
                continue
            for item in value.get("statuses") or []:
                if isinstance(item, dict):
                    await _apply_status(db, item, result)
            for item in value.get("messages") or []:
                if isinstance(item, dict):
                    await _apply_message(db, item, result)
    return result
