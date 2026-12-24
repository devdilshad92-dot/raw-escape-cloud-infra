"""Every group size around a limit: desk 1-500, public checkout 1-20, enquiries any headcount."""

import uuid

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import AdminRoleSlug, Traveler
from tests.test_offline_bookings_and_exports import _seed_trip_and_batch
from tests.test_rbac_team import _make_admin


@pytest.mark.asyncio
@pytest.mark.parametrize("size", [1, 19, 20, 21, 199, 200, 201, 220, 250, 499, 500])
async def test_desk_books_the_exact_group_with_every_name(
    client: AsyncClient, db_session: AsyncSession, size: int
) -> None:
    trip, batch = await _seed_trip_and_batch(db_session, total_seats=size)
    trip.packages = []
    await db_session.commit()
    _, ops = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)
    names = [f"Student {n:03d}" for n in range(1, size)]
    payload = {
        "batchId": str(batch.id),
        "seatCount": size,
        "leadName": "Dr Lead",
        "leadPhone": "9845012345",
        "travelers": [{"fullName": n, "age": 20, "gender": "Female"} for n in ["Dr Lead", *names]],
        "amountPaidInr": 1000,
    }
    created = await client.post("/api/admin/bookings/offline", json=payload, headers=ops)
    assert created.status_code == 201, created.text
    body = created.json()
    assert (body["totalAmountInr"], body["balanceDueInr"]) == (3000 * size, 3000 * size - 1000)
    saved = (
        await db_session.scalars(
            select(Traveler.full_name).where(Traveler.booking_id == uuid.UUID(body["id"]))
        )
    ).all()
    assert sorted(saved) == sorted(["Dr Lead", *names])
    await db_session.refresh(batch)
    assert (batch.booked_seats, batch.seats_left) == (size, 0)

    extra = {**payload, "seatCount": 1, "leadPhone": "9845099999", "travelers": []}
    refused = await client.post("/api/admin/bookings/offline", json=extra, headers=ops)
    assert refused.status_code == 409
    await db_session.refresh(batch)
    assert batch.booked_seats == size


@pytest.mark.asyncio
@pytest.mark.parametrize("size", [0, 501])
async def test_desk_refuses_sizes_outside_the_limit(
    client: AsyncClient, db_session: AsyncSession, size: int
) -> None:
    trip, batch = await _seed_trip_and_batch(db_session, total_seats=600)
    trip.packages = []
    await db_session.commit()
    _, ops = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)
    response = await client.post(
        "/api/admin/bookings/offline",
        json={
            "batchId": str(batch.id),
            "seatCount": size,
            "leadName": "Dr Lead",
            "leadPhone": "9845012345",
            "allowOverbook": True,
        },
        headers=ops,
    )
    assert response.status_code == 422
    await db_session.refresh(batch)
    assert batch.booked_seats == 0


@pytest.mark.asyncio
@pytest.mark.parametrize(("size", "expected"), [(1, 201), (19, 201), (20, 201), (21, 422)])
async def test_public_checkout_stops_at_twenty(
    client: AsyncClient, db_session: AsyncSession, size: int, expected: int
) -> None:
    trip, batch = await _seed_trip_and_batch(db_session, total_seats=30)
    trip.packages = []
    await db_session.commit()
    response = await client.post(
        "/api/public/bookings",
        json={
            "batchId": str(batch.id),
            "seatCount": size,
            "leadName": "Asha Menon",
            "leadEmail": "asha@example.com",
            "leadPhone": "9845012345",
        },
    )
    assert response.status_code == expected, response.text
    await db_session.refresh(batch)
    assert batch.reserved_seats == (size if expected == 201 else 0)
