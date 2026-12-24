"""Tell open trek pages about seat and price changes within about a second.

A page asks "has anything changed since version X?" and the request waits until it has, or for
at most `MAX_WAIT_SECONDS`. However many pages wait, each server process runs one small query
a second, and none while nobody is waiting. The wait is short so a restart is never held up.
"""

import asyncio
import hashlib
import time
from datetime import UTC, datetime

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.core.clock import today_ist
from app.core.exceptions import AppError
from app.models import Batch, Trip

CHECK_SECONDS = 1.0
MAX_WAIT_SECONDS = 10.0
MAX_WAITING = 500


async def read_versions(db: AsyncSession, slug: str | None = None) -> dict[str, str]:
    """One opaque version per trek, built only from what the public page already shows."""
    today, now = today_ist(), datetime.now(UTC)
    query = (
        select(Trip.slug, Trip.updated_at, Batch)
        .join(Batch, Batch.trip_id == Trip.id)
        .where(Trip.is_published.is_(True), Batch.is_published.is_(True), Batch.end_date >= today)
        .order_by(Trip.slug, Batch.id)
        # A session that already holds a batch must still see the latest seats.
        .execution_options(populate_existing=True)
    )
    if slug is not None:
        query = query.where(Trip.slug == slug)
    parts: dict[str, list[str]] = {}
    for trip_slug, updated_at, batch in await db.execute(query):
        closes = batch.booking_closes_at
        if closes is not None and closes.tzinfo is None:
            closes = closes.replace(tzinfo=UTC)
        closed = closes is not None and closes <= now
        parts.setdefault(trip_slug, [f"{today}|{updated_at}"]).append(
            f"{batch.id}|{batch.seats_left}|{batch.total_seats}|{batch.status}|{closed}"
            f"|{batch.price_inr}|{batch.original_price_inr}|{batch.start_date}|{batch.end_date}"
        )
    return {
        key: hashlib.sha256("\n".join(rows).encode()).hexdigest()[:16]
        for key, rows in parts.items()
    }


async def trip_version(db: AsyncSession, slug: str) -> str:
    return (await read_versions(db, slug)).get(slug, "none")


class AvailabilityWatch:
    def __init__(self) -> None:
        self._versions: dict[str, str] = {}
        self._read_at = float("-inf")
        self._lock = asyncio.Lock()
        self._waiting = 0

    async def _current(self, sessions: async_sessionmaker[AsyncSession], slug: str) -> str:
        async with self._lock:
            if time.monotonic() - self._read_at >= CHECK_SECONDS:
                async with sessions() as db:
                    self._versions = await read_versions(db)
                self._read_at = time.monotonic()
        return self._versions.get(slug, "none")

    async def wait_for_change(
        self, sessions: async_sessionmaker[AsyncSession], slug: str, since: str
    ) -> str:
        """Return the version as soon as it differs from `since`, or after the longest wait."""
        if self._waiting >= MAX_WAITING:
            raise AppError(
                "Live seat updates are busy. The page keeps checking on its own.",
                status_code=503,
                code="live_updates_busy",
                headers={"Retry-After": "20"},
            )
        self._waiting += 1
        try:
            deadline = time.monotonic() + MAX_WAIT_SECONDS
            while True:
                version = await self._current(sessions, slug)
                if version != since or time.monotonic() >= deadline:
                    return version
                await asyncio.sleep(CHECK_SECONDS)
        finally:
            self._waiting -= 1


availability_watch = AvailabilityWatch()
