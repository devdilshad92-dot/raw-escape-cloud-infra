"""Deletes travellers' ID photos after the retention period. Run once a day."""

import asyncio
import logging

from app.core.database import AsyncSessionLocal
from app.integrations.s3.client import get_s3_presigner
from app.services.id_photos import delete_expired_id_photos

logger = logging.getLogger(__name__)


async def delete_expired_id_photos_once() -> int:
    async with AsyncSessionLocal() as session:
        deleted = await delete_expired_id_photos(session, presigner=get_s3_presigner())
    if deleted:
        logger.info("Deleted %d expired ID photo(s).", deleted)
    return deleted


if __name__ == "__main__":
    asyncio.run(delete_expired_id_photos_once())
