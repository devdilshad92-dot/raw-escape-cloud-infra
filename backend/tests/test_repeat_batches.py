"""Tests for POST /api/admin/batches/repeat."""

from datetime import timedelta

import pytest
from httpx import AsyncClient
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.clock import today_ist
from app.models import AdminRoleSlug, AuditLog, Batch
from tests.test_offline_bookings_and_exports import _seed_trip_and_batch
from tests.test_rbac_team import _make_admin


@pytest.mark.asyncio
async def test_repeat_batches_copies_fields_is_atomic_and_audits(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _trip, source = await _make_source(db_session)
    _, ops_headers = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)
    _, leader_headers = await _make_admin(db_session, AdminRoleSlug.TREK_LEADER)

    d1 = today_ist() + timedelta(days=20)
    d2 = today_ist() + timedelta(days=27)

    # Leader denied.
    assert (
        await client.post(
            "/api/admin/batches/repeat",
            headers=leader_headers,
            json={
                "sourceBatchId": str(source.id),
                "startDates": [d1.isoformat()],
                "codePrefix": "REP",
            },
        )
    ).status_code == 403

    # Past/today date rejected.
    assert (
        await client.post(
            "/api/admin/batches/repeat",
            headers=ops_headers,
            json={
                "sourceBatchId": str(source.id),
                "startDates": [today_ist().isoformat()],
                "codePrefix": "REP",
            },
        )
    ).status_code == 422

    # Valid repeat.
    res = await client.post(
        "/api/admin/batches/repeat",
        headers=ops_headers,
        json={
            "sourceBatchId": str(source.id),
            "startDates": [d2.isoformat(), d1.isoformat()],
            "codePrefix": "net",
        },
    )
    assert res.status_code == 201
    items = res.json()
    assert [i["batchCode"] for i in items] == [
        f"NET-{d1.strftime('%Y%m%d')}",
        f"NET-{d2.strftime('%Y%m%d')}",
    ]
    for item in items:
        assert item["priceInr"] == source.price_inr
        assert item["originalPriceInr"] == source.original_price_inr
        assert item["advanceAmountInr"] == source.advance_amount_inr
        assert item["totalSeats"] == source.total_seats
        assert item["vibeBadges"] == source.vibe_badges
        assert item["coordinatorAdminId"] is None

    assert (
        await db_session.scalar(
            select(func.count()).select_from(AuditLog).where(AuditLog.action == "batch.created")
        )
        == 2
    )

    # Duplicate code fails all-or-nothing.
    d3 = today_ist() + timedelta(days=34)
    conflict = await client.post(
        "/api/admin/batches/repeat",
        headers=ops_headers,
        json={
            "sourceBatchId": str(source.id),
            "startDates": [d1.isoformat(), d3.isoformat()],
            "codePrefix": "NET",
        },
    )
    assert conflict.status_code == 409
    assert (
        await db_session.scalar(select(func.count()).select_from(Batch)) == 3
    )


async def _make_source(db_session: AsyncSession):
    trip, source = await _seed_trip_and_batch(db_session, total_seats=12)
    leader, _ = await _make_admin(db_session, AdminRoleSlug.TREK_LEADER)
    source.original_price_inr = 4000
    source.advance_amount_inr = 1000
    source.vibe_badges = ["Sunrise"]
    source.coordinator_admin_id = leader.id
    await db_session.commit()
    await db_session.refresh(source)
    return trip, source


@pytest.mark.asyncio
async def test_repeating_a_hidden_batch_keeps_the_copies_hidden(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _trip, source = await _make_source(db_session)
    _, ops_headers = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)
    source.is_published = False
    await db_session.commit()
    start = today_ist() + timedelta(days=20)
    res = await client.post(
        "/api/admin/batches/repeat",
        headers=ops_headers,
        json={
            "sourceBatchId": str(source.id),
            "startDates": [start.isoformat()],
            "codePrefix": "HID",
        },
    )
    assert res.status_code == 201
    assert res.json()[0]["isPublished"] is False
