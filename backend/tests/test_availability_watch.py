"""Open trek pages hear about seat changes quickly, without a query per page."""

import asyncio
import time

import pytest
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.core.database import get_session_factory
from app.main import app
from app.services import availability_watch as watch
from tests.test_offline_bookings_and_exports import _seed_trip_and_batch


@pytest.fixture(autouse=True)
def _fast_watch(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(watch, "CHECK_SECONDS", 0.05)
    monkeypatch.setattr(watch, "MAX_WAIT_SECONDS", 0.4)
    watch.availability_watch.__init__()


@pytest.mark.asyncio
async def test_waiting_pages_share_one_check_and_hear_about_a_booking(
    client: AsyncClient, db_session: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    app.dependency_overrides[get_session_factory] = lambda: async_sessionmaker(
        bind=db_session.bind, expire_on_commit=False
    )
    trip, batch = await _seed_trip_and_batch(db_session)
    await db_session.commit()
    detail = f"/api/public/trips/{trip.slug}"
    version = (await client.get(detail)).json()["availabilityVersion"]
    url = f"{detail}/availability"

    reads = 0
    real = watch.read_versions

    async def counted(*args: object) -> dict[str, str]:
        nonlocal reads
        reads += 1
        return await real(*args)

    monkeypatch.setattr(watch, "read_versions", counted)

    started = time.monotonic()
    same = await client.get(url, params={"since": version})
    assert same.json() == {"version": version}
    assert time.monotonic() - started >= 0.35
    assert same.headers["cache-control"] == "no-store"

    # A long limit, so an early answer can only come from noticing the change.
    monkeypatch.setattr(watch, "MAX_WAIT_SECONDS", 20)
    reads = 0
    started = time.monotonic()
    waiting = [asyncio.create_task(client.get(url, params={"since": version})) for _ in range(30)]
    await asyncio.sleep(0.12)
    batch.reserved_seats += 1
    await db_session.commit()
    answers = await asyncio.gather(*waiting)
    elapsed = time.monotonic() - started
    assert elapsed < 10
    changed = {a.json()["version"] for a in answers}
    assert len(changed) == 1 and version not in changed
    # Shared: about one read per check interval, not one per waiting page.
    assert reads <= elapsed / 0.05 + 2

    batch.reserved_seats -= 1
    await db_session.commit()
    assert (await client.get(detail)).json()["availabilityVersion"] == version


@pytest.mark.asyncio
async def test_too_many_waiting_pages_fall_back(
    client: AsyncClient, db_session: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    app.dependency_overrides[get_session_factory] = lambda: async_sessionmaker(
        bind=db_session.bind, expire_on_commit=False
    )
    monkeypatch.setattr(watch, "MAX_WAITING", 0)
    response = await client.get("/api/public/trips/any/availability", params={"since": "x"})
    assert response.status_code == 503
    assert response.json()["error"]["code"] == "live_updates_busy"
    assert watch.availability_watch._waiting == 0
