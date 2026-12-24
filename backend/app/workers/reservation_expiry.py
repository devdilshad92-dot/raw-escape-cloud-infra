import asyncio
import logging

from app.core.config import get_settings
from app.core.database import AsyncSessionLocal
from app.integrations.whatsapp.client import NotificationGateway, get_notification_service
from app.services.booking import release_expired_reservations
from app.services.booking_confirmations import send_booking_confirmations
from app.services.brochure_links import delete_ended_link_files
from app.services.desk import purge_expired_desk_drafts
from app.services.seat_holds import expire_seat_holds
from app.services.waitlist import expire_waitlist_offers, notify_open_waitlists

logger = logging.getLogger(__name__)


async def expire_stale_reservations_once(notifier: NotificationGateway | None = None) -> int:
    """Run a single idempotent pass releasing expired unpaid seat holds and waitlist offers.

    The pass then offers reopened seats to waitlisted travellers on any batch with free
    seats. That also covers seats released by failed payments or refunds.
    """
    async with AsyncSessionLocal() as session:
        released = await release_expired_reservations(session)
        if released:
            logger.info("Released %d expired seat reservation(s).", released)
        expired_offers = await expire_waitlist_offers(session)
        if expired_offers:
            logger.info("Expired %d waitlist seat offer(s).", expired_offers)
        expired_holds = await expire_seat_holds(session)
        if expired_holds:
            logger.info("Expired %d institutional seat hold(s).", expired_holds)
        notified = await notify_open_waitlists(
            session, notifier=notifier or get_notification_service()
        )
        if notified:
            logger.info("Offered reopened seats to %d waitlisted traveller(s).", notified)
        purged_drafts = await purge_expired_desk_drafts(session)
        if purged_drafts:
            await session.commit()
            logger.info("Purged %d expired desk draft(s).", purged_drafts)
        if removed := await delete_ended_link_files(session):
            logger.info("Deleted %d ended brochure link file(s).", removed)
        # Last, so a slow provider never delays releasing seats.
        settings = get_settings()
        if settings.whatsapp_phone_number_id and settings.whatsapp_access_token:
            confirmed = await send_booking_confirmations(
                session, notifier=notifier or get_notification_service()
            )
            if confirmed:
                logger.info("Sent %d booking confirmation(s).", confirmed)
        return released


if __name__ == "__main__":
    asyncio.run(expire_stale_reservations_once())
