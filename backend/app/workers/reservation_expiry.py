import asyncio
import logging

from app.core.database import AsyncSessionLocal
from app.services.booking import release_expired_reservations

logger = logging.getLogger(__name__)


async def expire_stale_reservations_once() -> int:
    """Run a single idempotent pass releasing expired unpaid seat holds."""
    async with AsyncSessionLocal() as session:
        released = await release_expired_reservations(session)
        if released:
            logger.info("Released %d expired seat reservation(s).", released)
        return released


if __name__ == "__main__":
    asyncio.run(expire_stale_reservations_once())

