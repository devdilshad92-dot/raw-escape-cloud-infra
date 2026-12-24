"""Meta WhatsApp webhook: subscription check and signed delivery updates. Off until configured."""

import hmac
import json
from typing import Annotated

from fastapi import APIRouter, Depends, Header, Query, Request, status
from fastapi.responses import PlainTextResponse
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.database import get_db
from app.core.exceptions import AppError, ForbiddenError, NotFoundError
from app.services.whatsapp_webhooks import process_whatsapp_webhook, verify_meta_signature

whatsapp_webhook_router = APIRouter(prefix="/webhooks", tags=["webhooks"])

_MAX_BODY = 1_000_000
_OFF = "The WhatsApp webhook is not set up."


@whatsapp_webhook_router.get("/whatsapp", response_class=PlainTextResponse)
async def verify_whatsapp_subscription(
    mode: Annotated[str | None, Query(alias="hub.mode", max_length=20)] = None,
    token: Annotated[str | None, Query(alias="hub.verify_token", max_length=200)] = None,
    challenge: Annotated[str | None, Query(alias="hub.challenge", max_length=200)] = None,
) -> PlainTextResponse:
    """Meta calls this once when the webhook is subscribed; we echo the challenge."""
    expected = get_settings().whatsapp_webhook_verify_token
    if not expected or not get_settings().whatsapp_app_secret:
        raise NotFoundError(_OFF)
    if mode != "subscribe" or not token or not hmac.compare_digest(token, expected):
        raise ForbiddenError("The verify token does not match.")
    return PlainTextResponse(challenge or "")


@whatsapp_webhook_router.post("/whatsapp")
async def receive_whatsapp_webhook(
    request: Request,
    db: Annotated[AsyncSession, Depends(get_db)],
    signature: Annotated[str | None, Header(alias="X-Hub-Signature-256", max_length=200)] = None,
) -> dict[str, int | str]:
    """Verify the signature on the raw body, then apply status updates and STOP replies once."""
    secret = get_settings().whatsapp_app_secret
    if not secret:
        raise NotFoundError(_OFF)
    raw_body = await request.body()
    if len(raw_body) > _MAX_BODY:
        raise AppError(
            message="Webhook body is too large.",
            status_code=status.HTTP_413_CONTENT_TOO_LARGE,
            code="payload_too_large",
        )
    if not verify_meta_signature(raw_body, signature, secret):
        raise AppError(
            message="Invalid webhook signature.",
            status_code=status.HTTP_401_UNAUTHORIZED,
            code="invalid_signature",
        )
    try:
        payload = json.loads(raw_body)
    except ValueError as exc:
        raise AppError(
            message="Webhook body is not JSON.",
            status_code=status.HTTP_400_BAD_REQUEST,
            code="invalid_payload",
        ) from exc
    result = await process_whatsapp_webhook(db, payload)
    return {
        "status": "ok",
        "applied": result.applied,
        "duplicates": result.duplicates,
        "ignored": result.ignored,
        "optedOut": result.opted_out,
    }
