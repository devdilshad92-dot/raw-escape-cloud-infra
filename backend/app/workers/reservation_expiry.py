import asyncio
import logging

from app.core.database import AsyncSessionLocal
from app.integrations.whatsapp.client import NotificationGateway, get_notification_service
from app.services.booking import release_expired_reservations
from app.services.waitlist import notify_open_waitlists

logger = logging.getLogger(__name__)


async def expire_stale_reservations_once(notifier: NotificationGateway | None = None) -> int:
    """Run a single idempotent pass releasing expired unpaid seat holds.

    The pass then notifies waitlists on any batch with free seats. That also covers seats
    released by failed payments or refunds, which have no direct waitlist hook.
    """
    async with AsyncSessionLocal() as session:
        released = await release_expired_reservations(session)
        if released:
            logger.info("Released %d expired seat reservation(s).", released)
        notified = await notify_open_waitlists(
            session, notifier=notifier or get_notification_service()
        )
        if notified:
            logger.info("Notified %d waitlisted traveller(s) about reopened seats.", notified)
        return released


if __name__ == "__main__":
    asyncio.run(expire_stale_reservations_once())

