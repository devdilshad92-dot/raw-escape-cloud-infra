import logging
from dataclasses import dataclass
from typing import Protocol

import httpx

from app.core.config import get_settings
from app.models import BatchWaitlistEntry, Booking, BookingStatus

logger = logging.getLogger(__name__)


@dataclass(frozen=True)
class NotificationResult:
    """Outcome of a transactional customer notification attempt."""

    sent: bool
    channel: str
    template_name: str
    provider_message_id: str | None = None
    skipped_reason: str | None = None


class NotificationGateway(Protocol):
    """Interface for sending transactional booking notifications."""

    async def send_booking_confirmation(self, booking: Booking) -> NotificationResult: ...

    async def send_waitlist_seats_available(
        self,
        entry: BatchWaitlistEntry,
        *,
        trip_title: str,
        batch_code: str,
        seats_left: int,
        offer_url: str | None = None,
    ) -> NotificationResult: ...


class WhatsAppCloudNotificationService:
    """
    Meta WhatsApp Cloud API notification adapter (AGENTS.md Section 6).
    Sends confirmations only when booking is CONFIRMED and customer opted in.
    """

    def __init__(self, phone_number_id: str, access_token: str) -> None:
        self._phone_number_id = phone_number_id
        self._access_token = access_token
        self._template_name = "booking_confirmation_v1"
        self._waitlist_template_name = "waitlist_seats_available_v1"

    async def send_booking_confirmation(self, booking: Booking) -> NotificationResult:
        if booking.status != BookingStatus.CONFIRMED.value:
            return NotificationResult(
                sent=False,
                channel="whatsapp",
                template_name=self._template_name,
                skipped_reason=f"booking_status_{booking.status.lower()}",
            )

        if not booking.whatsapp_opt_in:
            return NotificationResult(
                sent=False,
                channel="whatsapp",
                template_name=self._template_name,
                skipped_reason="whatsapp_opt_in_false",
            )

        if not self._phone_number_id or not self._access_token:
            return NotificationResult(
                sent=False,
                channel="whatsapp",
                template_name=self._template_name,
                skipped_reason="whatsapp_unconfigured",
            )

        return await self._send_template(
            to=booking.lead_phone,
            template_name=self._template_name,
            parameters=[booking.lead_name, booking.public_reference, str(booking.seat_count)],
            log_ref=f"booking {booking.public_reference}",
        )

    async def send_waitlist_seats_available(
        self,
        entry: BatchWaitlistEntry,
        *,
        trip_title: str,
        batch_code: str,
        seats_left: int,
        offer_url: str | None = None,
    ) -> NotificationResult:
        """Tell a waitlisted traveller that seats reopened (requires WhatsApp opt-in)."""
        template = self._waitlist_template_name
        if not entry.whatsapp_opt_in:
            return NotificationResult(
                sent=False,
                channel="whatsapp",
                template_name=template,
                skipped_reason="whatsapp_opt_in_false",
            )
        if not self._phone_number_id or not self._access_token:
            return NotificationResult(
                sent=False,
                channel="whatsapp",
                template_name=template,
                skipped_reason="whatsapp_unconfigured",
            )
        parameters = [entry.name, trip_title, batch_code, str(seats_left)]
        if offer_url:
            parameters.append(offer_url)
        return await self._send_template(
            to=entry.phone,
            template_name=template,
            parameters=parameters,
            log_ref=f"waitlist entry {entry.id}",
        )

    async def _send_template(
        self, *, to: str, template_name: str, parameters: list[str], log_ref: str
    ) -> NotificationResult:
        url = f"https://graph.facebook.com/v21.0/{self._phone_number_id}/messages"
        payload = {
            "messaging_product": "whatsapp",
            "to": to,
            "type": "template",
            "template": {
                "name": template_name,
                "language": {"code": "en"},
                "components": [
                    {
                        "type": "body",
                        "parameters": [{"type": "text", "text": value} for value in parameters],
                    }
                ],
            },
        }
        try:
            async with httpx.AsyncClient(timeout=10.0) as client:
                resp = await client.post(
                    url,
                    headers={"Authorization": f"Bearer {self._access_token}"},
                    json=payload,
                )
            if resp.status_code >= 400:
                logger.warning(
                    "WhatsApp %s failed for %s with HTTP %s",
                    template_name,
                    log_ref,
                    resp.status_code,
                )
                return NotificationResult(
                    sent=False,
                    channel="whatsapp",
                    template_name=template_name,
                    skipped_reason=f"provider_http_{resp.status_code}",
                )
            data = resp.json()
            messages = data.get("messages") or []
            msg_id = str(messages[0]["id"]) if messages else None
            return NotificationResult(
                sent=True,
                channel="whatsapp",
                template_name=template_name,
                provider_message_id=msg_id,
            )
        except Exception:
            logger.exception("WhatsApp %s error for %s", template_name, log_ref)
            return NotificationResult(
                sent=False,
                channel="whatsapp",
                template_name=template_name,
                skipped_reason="transport_error",
            )


def get_notification_service() -> NotificationGateway:
    """Return configured WhatsApp Cloud API notification service."""
    settings = get_settings()
    return WhatsAppCloudNotificationService(
        phone_number_id=settings.whatsapp_phone_number_id,
        access_token=settings.whatsapp_access_token,
    )

