"""Trek leaders reach customer data only on departures they coordinate."""

import uuid
from datetime import date, timedelta

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import AdminRoleSlug, AuditLog, Batch, Booking, Traveler
from tests.test_offline_bookings_and_exports import _seed_trip_and_batch
from tests.test_rbac_team import _make_admin

R = AdminRoleSlug


async def _booking(db: AsyncSession, batch: Batch, name: str) -> Booking:
    booking = Booking(
        public_reference=f"RE-{uuid.uuid4().hex[:8].upper()}",
        batch_id=batch.id,
        status="CONFIRMED",
        seat_count=1,
        unit_price_inr=3000,
        total_amount_inr=3000,
        upfront_amount_inr=1000,
        balance_due_inr=2000,
        lead_name=name,
        lead_email="guest@example.com",
        lead_phone="+919800000001",
        travelers=[Traveler(full_name=name, id_photo_object_key="private/ids/a.webp")],
    )
    db.add(booking)
    batch.booked_seats += 1
    await db.commit()
    return booking


async def _second_batch(db: AsyncSession, first: Batch) -> Batch:
    batch = Batch(
        trip_id=first.trip_id,
        batch_code="OFF-102",
        start_date=date.today() + timedelta(days=20),
        end_date=date.today() + timedelta(days=21),
        price_inr=3000,
        total_seats=10,
        status="OPEN",
        is_published=True,
    )
    db.add(batch)
    await db.commit()
    return batch


@pytest.mark.asyncio
async def test_leader_lists_only_assigned_bookings_and_reassignment_applies_at_once(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _, mine = await _seed_trip_and_batch(db_session)
    other = await _second_batch(db_session, mine)
    leader, headers = await _make_admin(db_session, R.TREK_LEADER)
    _, ops = await _make_admin(db_session, R.OPERATIONS_MANAGER)
    mine.coordinator_admin_id = leader.id
    await _booking(db_session, mine, "Assigned Guest")
    await _booking(db_session, other, "Other Guest")

    async def names(auth: dict[str, str], query: str = "") -> set[str]:
        res = await client.get(f"/api/admin/bookings{query}", headers=auth)
        assert res.status_code == 200, res.text
        return {row["leadName"] for row in res.json()}

    assert await names(headers) == {"Assigned Guest"}
    assert await names(headers, "?search=Other") == set()
    assert await names(headers, f"?batchId={other.id}") == set()
    assert await names(ops) == {"Assigned Guest", "Other Guest"}

    mine.coordinator_admin_id = None
    other.coordinator_admin_id = leader.id
    await db_session.commit()
    assert await names(headers) == {"Other Guest"}


@pytest.mark.asyncio
async def test_leader_actions_on_unassigned_bookings_return_404_and_change_nothing(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _, batch = await _seed_trip_and_batch(db_session)
    leader, headers = await _make_admin(db_session, R.TREK_LEADER)
    leader.permission_overrides = {"can_view_id_photos": True, "can_manage_batches": True}
    booking = await _booking(db_session, batch, "Other Guest")
    traveler_id = booking.travelers[0].id
    base = f"/api/admin/bookings/{booking.id}"

    calls = [
        ("PATCH", f"{base}/check-in", {"checkedIn": True}),
        ("PATCH", f"{base}/forest-permit", {"forestPermitTaken": True}),
        ("POST", f"{base}/balance-payment", {"amountInr": 2000, "method": "CASH"}),
        ("GET", f"{base}/travelers/{traveler_id}/id-photo-url", None),
    ]
    for method, path, body in calls:
        res = await client.request(method, path, headers=headers, json=body)
        assert res.status_code == 404, f"{method} {path}: {res.status_code} {res.text}"

    await db_session.refresh(booking)
    assert booking.checked_in_at is None
    assert booking.forest_permit_taken is False
    assert booking.balance_due_inr == 2000

    batch.coordinator_admin_id = leader.id
    await db_session.commit()
    for method, path, body in calls[:3]:
        res = await client.request(method, path, headers=headers, json=body)
        assert res.status_code == 200, f"{method} {path}: {res.status_code} {res.text}"


@pytest.mark.asyncio
async def test_leader_manifest_needs_an_assigned_batch(
    client: AsyncClient, db_session: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(
        "app.api.routes.admin_cms.build_manifest_pdf",
        lambda bookings: ",".join(b.lead_name for b in bookings).encode(),
    )
    _, mine = await _seed_trip_and_batch(db_session)
    other = await _second_batch(db_session, mine)
    leader, headers = await _make_admin(db_session, R.TREK_LEADER)
    mine.coordinator_admin_id = leader.id
    await _booking(db_session, mine, "Assigned Guest")
    await _booking(db_session, other, "Other Guest")
    url = "/api/admin/bookings/export.pdf"

    assert (await client.get(url, headers=headers)).status_code == 422
    assert (await client.get(f"{url}?batchId={other.id}", headers=headers)).status_code == 404
    allowed = await client.get(f"{url}?batchId={mine.id}", headers=headers)
    assert allowed.status_code == 200
    assert allowed.content == b"Assigned Guest"
    xlsx = await client.get(f"/api/admin/bookings/export.xlsx?batchId={mine.id}", headers=headers)
    assert xlsx.status_code == 403
    _, content = await _make_admin(db_session, R.CONTENT_MANAGER)
    assert (await client.get(url, headers=content)).status_code == 403


def _desk_payload(batch: Batch, seats: int, *, overbook: bool) -> dict[str, object]:
    return {
        "batchId": str(batch.id),
        "bookingSource": "PHONE",
        "seatCount": seats,
        "leadName": "Desk Guest",
        "leadPhone": "+919800000022",
        "packageId": "pkg-base",
        "amountPaidInr": 0,
        "allowOverbook": overbook,
    }


@pytest.mark.asyncio
async def test_overbooking_raises_capacity_for_batch_managers_only(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _, batch = await _seed_trip_and_batch(db_session, total_seats=2)
    _, ops = await _make_admin(db_session, R.OPERATIONS_MANAGER)
    leader, leader_headers = await _make_admin(db_session, R.TREK_LEADER)
    url = "/api/admin/bookings/offline"

    # Leaders still book any open batch they do not run.
    ok = await client.post(
        url, headers=leader_headers, json=_desk_payload(batch, 1, overbook=False)
    )
    assert ok.status_code == 201, ok.text

    denied = await client.post(
        url, headers=leader_headers, json=_desk_payload(batch, 3, overbook=True)
    )
    assert denied.status_code == 403, denied.text
    await db_session.refresh(batch)
    assert (batch.booked_seats, batch.total_seats) == (1, 2)

    raised = await client.post(url, headers=ops, json=_desk_payload(batch, 3, overbook=True))
    assert raised.status_code == 201, raised.text
    await db_session.refresh(batch)
    assert (batch.booked_seats, batch.total_seats, batch.status) == (4, 4, "FULL")
    details = (
        await db_session.execute(
            select(AuditLog.details).where(AuditLog.action == "batch.capacity_raised")
        )
    ).scalar_one()
    assert details["from"] == 2
    assert details["to"] == 4

    # A per-user grant lets a leader raise capacity too.
    leader.permission_overrides = {"can_manage_batches": True}
    await db_session.commit()
    granted = await client.post(
        url, headers=leader_headers, json=_desk_payload(batch, 1, overbook=True)
    )
    assert granted.status_code == 201, granted.text


@pytest.mark.asyncio
async def test_overbook_flag_leaves_capacity_alone_when_seats_are_free(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _, batch = await _seed_trip_and_batch(db_session, total_seats=5)
    _, leader = await _make_admin(db_session, R.TREK_LEADER)
    res = await client.post(
        "/api/admin/bookings/offline",
        headers=leader,
        json=_desk_payload(batch, 2, overbook=True),
    )
    assert res.status_code == 201, res.text
    await db_session.refresh(batch)
    assert batch.total_seats == 5
