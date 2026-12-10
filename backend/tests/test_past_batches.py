"""Departed batches (start_date before today in IST) are never offered or bookable publicly."""

from datetime import timedelta

import pytest
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.clock import today_ist
from tests.test_trip_availability import BOOKING_BODY, _seed


@pytest.mark.asyncio
async def test_in_progress_batch_is_hidden_and_refuses_bookings(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    batch = await _seed(db_session)
    # Started yesterday, ends tomorrow: still running, but already departed.
    batch.start_date = today_ist() - timedelta(days=1)
    batch.end_date = today_ist() + timedelta(days=1)
    await db_session.commit()

    assert (await client.get("/api/public/batches")).json() == []
    detail = (await client.get("/api/public/trips/season-trek")).json()
    assert detail["batches"] == []
    listed = (await client.get("/api/public/trips")).json()
    assert listed[0]["upcomingBatchesCount"] == 0

    reserve = await client.post(
        "/api/public/bookings", json={**BOOKING_BODY, "batchId": str(batch.id)}
    )
    assert reserve.status_code == 409
    assert "departed" in reserve.json()["error"]["message"]


@pytest.mark.asyncio
async def test_batch_departing_today_is_still_bookable(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    batch = await _seed(db_session)
    batch.start_date = today_ist()
    batch.end_date = today_ist() + timedelta(days=1)
    await db_session.commit()

    cards = (await client.get("/api/public/batches")).json()
    assert [c["id"] for c in cards] == [str(batch.id)]
