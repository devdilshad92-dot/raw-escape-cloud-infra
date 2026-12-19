"""Scheduled worker running internal staff automations once per invocation.

Run with: `python -m app.workers.automations` (recommended every 5 to 10 minutes).
"""

import asyncio
import logging

from app.core.database import AsyncSessionLocal
from app.services.automations import run_automations_pass

logger = logging.getLogger(__name__)


async def run_automations_once() -> dict[str, int]:
    """Run a single idempotent pass over active automation rules and due retries."""
    async with AsyncSessionLocal() as session:
        stats = await run_automations_pass(session)
        logger.info("Automations pass complete: %s", stats)
        return stats


if __name__ == "__main__":
    asyncio.run(run_automations_once())
