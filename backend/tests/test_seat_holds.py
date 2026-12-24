"""Time-limited institutional seat holds: lifecycle, expiry, conversion, and RBAC."""

import uuid
from datetime import UTC, datetime, time, timedelta

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.clock import BUSINESS_TZ, today_ist
from app.models import AdminRoleSlug, AuditLog, Batch, BatchWaitlistEntry, SeatHold
from app.services.seat_holds import expire_seat_holds
from app.services.waitlist import notify_open_waitlists
from tests.test_promo_codes import _auth_headers, _batch
from tests.test_waitlist_offers import RecordingNotifier, _entry

SEAT_HOLDS_URL = "/api/admin/seat-holds"
OFFLINE_BOOKING_URL = "/api/admin/bookings/offline"
ADMIN_BATCHES_URL = "/api/admin/batches"


def _future_expiry(batch: Batch, *, days: int = 2) -> str:
    target = min(
        datetime.now(UTC) + timedelta(days=days),
        datetime.combine(batch.start_date, time.min, tzinfo=BUSINESS_TZ).astimezone(UTC)
        - timedelta(hours=1),
    )
    return target.isoformat()


@pytest.mark.asyncio
async def test_create_hold_updates_public_availability_and_enforces_capacity_and_rbac(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    batch = await _batch(db_session, slug="college-hold-trip", seats=250)
    ops_headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.OPERATIONS_MANAGER)
    content_headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.CONTENT_MANAGER)
    finance_headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.FINANCE_MANAGER)

    payload = {
        "batchId": str(batch.id),
        "label": "St. Joseph's College — Dr. Anu",
        "seats": 220,
        "expiresAt": _future_expiry(batch, days=2),
        "note": "Awaiting principal signature",
    }

    forbidden = await client.post(SEAT_HOLDS_URL, json=payload, headers=content_headers)
    assert forbidden.status_code == 403

    created = await client.post(SEAT_HOLDS_URL, json=payload, headers=ops_headers)
    assert created.status_code == 201
    assert created.headers.get("cache-control") == "no-store"
    body = created.json()
    assert body["status"] == "ACTIVE"
    assert body["seats"] == 220
    assert body["batchCode"] == batch.batch_code
    assert body["minutesLeft"] > 0

    await db_session.refresh(batch)
    assert batch.blocked_seats == 220
    assert batch.seats_left == 30

    public_res = await client.get("/api/public/batches", params={"trip": "college-hold-trip"})
    assert public_res.status_code == 200
    public_batches = public_res.json()
    assert len(public_batches) == 1
    assert public_batches[0]["seatsLeft"] == 30

    # A second hold exceeding the 30 remaining seats is rejected with 409.
    too_big = await client.post(
        SEAT_HOLDS_URL,
        json={**payload, "label": "Another College", "seats": 31},
        headers=ops_headers,
    )
    assert too_big.status_code == 409
    assert "Only 30 seat(s) are free to hold." in too_big.json()["error"]["message"]

    # Finance manager may read the list (with no-store).
    listed = await client.get(
        SEAT_HOLDS_URL,
        params={"batchId": str(batch.id), "status": "ACTIVE"},
        headers=finance_headers,
    )
    assert listed.status_code == 200
    assert listed.headers.get("cache-control") == "no-store"
    assert len(listed.json()) == 1

    # Audit log recorded.
    audit = await db_session.scalar(
        select(AuditLog).where(
            AuditLog.action == "seat_hold.created", AuditLog.resource_id == body["id"]
        )
    )
    assert audit is not None


@pytest.mark.asyncio
async def test_hold_expiry_validation_rules(client: AsyncClient, db_session: AsyncSession) -> None:
    # Put start_date 45 days out so we can test the >30 days rule independently.
    batch = await _batch(db_session, slug="expiry-rules-trip", seats=50)
    batch.start_date = today_ist() + timedelta(days=45)
    batch.end_date = today_ist() + timedelta(days=46)
    await db_session.commit()
    await db_session.refresh(batch)

    ops_headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.OPERATIONS_MANAGER)

    past = (datetime.now(UTC) - timedelta(hours=1)).isoformat()
    res_past = await client.post(
        SEAT_HOLDS_URL,
        json={"batchId": str(batch.id), "label": "Past", "seats": 5, "expiresAt": past},
        headers=ops_headers,
    )
    assert res_past.status_code == 422

    too_far = (datetime.now(UTC) + timedelta(days=31)).isoformat()
    res_far = await client.post(
        SEAT_HOLDS_URL,
        json={"batchId": str(batch.id), "label": "Too Far", "seats": 5, "expiresAt": too_far},
        headers=ops_headers,
    )
    assert res_far.status_code == 422

    # Move departure closer to test after departure start (00:00 IST) rule.
    batch.start_date = today_ist() + timedelta(days=5)
    batch.end_date = today_ist() + timedelta(days=6)
    await db_session.commit()
    after_start = (
        datetime.combine(batch.start_date, time.min, tzinfo=BUSINESS_TZ).astimezone(UTC)
        + timedelta(minutes=1)
    ).isoformat()
    res_after = await client.post(
        SEAT_HOLDS_URL,
        json={
            "batchId": str(batch.id),
            "label": "After Start",
            "seats": 5,
            "expiresAt": after_start,
        },
        headers=ops_headers,
    )
    assert res_after.status_code == 422


@pytest.mark.asyncio
async def test_release_hold_frees_seats_and_rejects_second_release(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    batch = await _batch(db_session, slug="release-hold-trip", seats=20)
    ops_headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.OPERATIONS_MANAGER)

    created = await client.post(
        SEAT_HOLDS_URL,
        json={
            "batchId": str(batch.id),
            "label": "College A",
            "seats": 20,
            "expiresAt": _future_expiry(batch, days=2),
        },
        headers=ops_headers,
    )
    assert created.status_code == 201
    hold_id = created.json()["id"]

    await db_session.refresh(batch)
    assert batch.blocked_seats == 20
    assert batch.status == "FULL"

    released = await client.post(
        f"{SEAT_HOLDS_URL}/{hold_id}/release",
        json={"reason": "Principal declined budget"},
        headers=ops_headers,
    )
    assert released.status_code == 200
    assert released.headers.get("cache-control") == "no-store"
    assert released.json()["status"] == "RELEASED"
    assert released.json()["closedAt"] is not None

    await db_session.refresh(batch)
    assert batch.blocked_seats == 0
    assert batch.status == "OPEN"

    second = await client.post(
        f"{SEAT_HOLDS_URL}/{hold_id}/release",
        json={"reason": "Duplicate release"},
        headers=ops_headers,
    )
    assert second.status_code == 409


@pytest.mark.asyncio
async def test_expire_seat_holds_frees_seats_and_triggers_waitlist_offer(
    db_session: AsyncSession,
) -> None:
    batch = await _batch(db_session, slug="expire-waitlist-trip", seats=10)
    batch.blocked_seats = 10
    batch.status = "FULL"
    hold = SeatHold(
        batch_id=batch.id,
        label="Lapsed Hold",
        seats=10,
        status="ACTIVE",
        expires_at=datetime.now(UTC) - timedelta(minutes=5),
    )
    db_session.add(hold)
    await db_session.commit()
    await db_session.refresh(hold)

    waiting = await _entry(db_session, batch, "waiter@example.com", 2, minutes_ago=15)

    expired_count = await expire_seat_holds(db_session)
    assert expired_count == 1

    await db_session.refresh(hold)
    await db_session.refresh(batch)
    assert hold.status == "EXPIRED"
    assert hold.closed_at is not None
    assert batch.blocked_seats == 0
    assert batch.status == "OPEN"

    notifier = RecordingNotifier()
    offered = await notify_open_waitlists(db_session, notifier=notifier)
    assert offered == 1

    await db_session.refresh(waiting)
    assert isinstance(waiting, BatchWaitlistEntry)
    assert waiting.offer_status == "OFFERED"
    assert len(notifier.calls) == 1


@pytest.mark.asyncio
async def test_desk_booking_converts_hold_idempotently_and_rejects_wrong_batch(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    batch = await _batch(db_session, slug="convert-hold-trip", seats=230)
    other_batch = await _batch(db_session, slug="other-hold-trip", seats=30)
    batch.blocked_seats = 10  # manual block kept after hold converts
    await db_session.commit()

    ops_headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.OPERATIONS_MANAGER)

    created_hold = await client.post(
        SEAT_HOLDS_URL,
        json={
            "batchId": str(batch.id),
            "label": "St. Joseph's",
            "seats": 220,
            "expiresAt": _future_expiry(batch, days=2),
        },
        headers=ops_headers,
    )
    assert created_hold.status_code == 201
    hold_id = created_hold.json()["id"]

    await db_session.refresh(batch)
    assert batch.blocked_seats == 230
    assert batch.status == "FULL"

    # Using a hold belonging to another batch fails with 409.
    wrong_batch_res = await client.post(
        OFFLINE_BOOKING_URL,
        json={
            "batchId": str(other_batch.id),
            "bookingSource": "WHATSAPP",
            "seatCount": 2,
            "leadName": "Dr. Anu",
            "leadPhone": "+919845012345",
            "amountPaidInr": 0,
            "seatHoldId": hold_id,
        },
        headers=ops_headers,
    )
    assert wrong_batch_res.status_code == 409
    assert (
        wrong_batch_res.json()["error"]["message"]
        == "That seat hold is not active on this departure."
    )

    desk_payload = {
        "batchId": str(batch.id),
        "bookingSource": "WHATSAPP",
        "seatCount": 200,
        "leadName": "Dr. Anu",
        "leadPhone": "+919845012345",
        "amountPaidInr": 0,
        "seatHoldId": hold_id,
    }
    idem_headers = {**ops_headers, "Idempotency-Key": "hold-convert-key-1"}
    booked = await client.post(OFFLINE_BOOKING_URL, json=desk_payload, headers=idem_headers)
    assert booked.status_code == 201
    booking_id = booked.json()["id"]

    await db_session.refresh(batch)
    hold_row = await db_session.get(SeatHold, uuid.UUID(str(hold_id)), populate_existing=True)
    assert hold_row is not None
    assert hold_row.status == "CONVERTED"
    assert str(hold_row.converted_booking_id) == booking_id
    assert hold_row.closed_at is not None
    assert batch.blocked_seats == 10
    assert batch.booked_seats == 200
    assert batch.seats_left == 20
    assert batch.status == "OPEN"

    # Idempotent replay returns the same booking without touching the hold or seats again.
    replay = await client.post(OFFLINE_BOOKING_URL, json=desk_payload, headers=idem_headers)
    assert replay.status_code in {200, 201}
    assert replay.json()["id"] == booking_id

    await db_session.refresh(batch)
    await db_session.refresh(hold_row)
    assert batch.blocked_seats == 10
    assert batch.booked_seats == 200
    assert hold_row.status == "CONVERTED"
    assert str(hold_row.converted_booking_id) == booking_id


@pytest.mark.asyncio
async def test_batch_edit_cannot_lower_blocked_seats_below_active_holds(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    batch = await _batch(db_session, slug="manual-block-guard", seats=100)
    batch.blocked_seats = 5
    await db_session.commit()
    ops_headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.OPERATIONS_MANAGER)

    created = await client.post(
        SEAT_HOLDS_URL,
        json={
            "batchId": str(batch.id),
            "label": "College B",
            "seats": 40,
            "expiresAt": _future_expiry(batch, days=2),
        },
        headers=ops_headers,
    )
    assert created.status_code == 201

    res = await client.patch(
        f"{ADMIN_BATCHES_URL}/{batch.id}",
        json={"blockedSeats": 39},
        headers=ops_headers,
    )
    assert res.status_code == 409
    assert res.json()["error"]["message"] == "40 seat(s) are held for groups. Release a hold first."


async def _make_hold(client: AsyncClient, headers: dict, batch: Batch, seats: int) -> str:
    res = await client.post(
        SEAT_HOLDS_URL,
        json={
            "batchId": str(batch.id),
            "label": "Review College",
            "seats": seats,
            "expiresAt": _future_expiry(batch, days=2),
        },
        headers=headers,
    )
    assert res.status_code == 201, res.text
    return res.json()["id"]


def _desk(batch: Batch, hold_id: str, seats: int) -> dict:
    return {
        "batchId": str(batch.id),
        "bookingSource": "WHATSAPP",
        "seatCount": seats,
        "leadName": "Dr. Anu",
        "leadPhone": "+919845012345",
        "amountPaidInr": 0,
        "seatHoldId": hold_id,
    }


@pytest.mark.asyncio
async def test_trek_leader_and_finance_cannot_list_or_convert_holds(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    batch = await _batch(db_session, slug="hold-rbac-trip", seats=60)
    ops_headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.OPERATIONS_MANAGER)
    leader_headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.TREK_LEADER)
    finance_headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.FINANCE_MANAGER)
    hold_id = await _make_hold(client, ops_headers, batch, 20)

    listed = await client.get(SEAT_HOLDS_URL, headers=leader_headers)
    assert listed.status_code == 403

    converted = await client.post(
        OFFLINE_BOOKING_URL, json=_desk(batch, hold_id, 5), headers=finance_headers
    )
    assert converted.status_code == 403
    hold = await db_session.get(SeatHold, uuid.UUID(hold_id), populate_existing=True)
    assert hold is not None and hold.status == "ACTIVE"


@pytest.mark.asyncio
async def test_time_expired_hold_cannot_be_converted_or_extended(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    batch = await _batch(db_session, slug="hold-stale-trip", seats=60)
    ops_headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.OPERATIONS_MANAGER)
    hold_id = await _make_hold(client, ops_headers, batch, 20)
    hold = await db_session.get(SeatHold, uuid.UUID(hold_id))
    assert hold is not None
    hold.expires_at = datetime.now(UTC) - timedelta(minutes=1)  # worker has not run yet
    await db_session.commit()

    converted = await client.post(
        OFFLINE_BOOKING_URL, json=_desk(batch, hold_id, 5), headers=ops_headers
    )
    assert converted.status_code == 409
    extended = await client.post(
        f"{SEAT_HOLDS_URL}/{hold_id}/extend",
        json={"expiresAt": _future_expiry(batch, days=3)},
        headers=ops_headers,
    )
    assert extended.status_code == 409


@pytest.mark.asyncio
async def test_extend_validates_new_expiry(client: AsyncClient, db_session: AsyncSession) -> None:
    batch = await _batch(db_session, slug="hold-extend-trip", seats=60)
    ops_headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.OPERATIONS_MANAGER)
    hold_id = await _make_hold(client, ops_headers, batch, 10)
    past = await client.post(
        f"{SEAT_HOLDS_URL}/{hold_id}/extend",
        json={"expiresAt": (datetime.now(UTC) - timedelta(hours=1)).isoformat()},
        headers=ops_headers,
    )
    assert past.status_code == 422
    after_start = datetime.combine(
        batch.start_date + timedelta(days=1), time.min, tzinfo=BUSINESS_TZ
    )
    late = await client.post(
        f"{SEAT_HOLDS_URL}/{hold_id}/extend",
        json={"expiresAt": after_start.isoformat()},
        headers=ops_headers,
    )
    assert late.status_code == 422


@pytest.mark.asyncio
async def test_failed_conversion_rolls_back_the_hold(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    batch = await _batch(db_session, slug="hold-rollback-trip", seats=30)
    ops_headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.OPERATIONS_MANAGER)
    hold_id = await _make_hold(client, ops_headers, batch, 20)

    # 35 seats cannot fit even with the 20 held seats returned, so the booking fails.
    failed = await client.post(
        OFFLINE_BOOKING_URL, json=_desk(batch, hold_id, 35), headers=ops_headers
    )
    assert failed.status_code == 409
    # The test shares one session with the app; a real request session closes and rolls back.
    await db_session.rollback()
    hold = await db_session.get(SeatHold, uuid.UUID(hold_id), populate_existing=True)
    await db_session.refresh(batch)
    assert hold is not None and hold.status == "ACTIVE"
    assert batch.blocked_seats == 20
    assert batch.booked_seats == 0


@pytest.mark.asyncio
async def test_rescheduling_before_hold_expiry_is_refused(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    batch = await _batch(db_session, slug="hold-reschedule-trip", seats=60)
    ops_headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.OPERATIONS_MANAGER)
    hold_id = await _make_hold(client, ops_headers, batch, 10)
    hold = await db_session.get(SeatHold, uuid.UUID(hold_id))
    assert hold is not None
    hold_expiry_ist = hold.expires_at.astimezone(BUSINESS_TZ).date()
    new_start = max(today_ist() + timedelta(days=1), hold_expiry_ist)
    if new_start >= batch.start_date:
        pytest.skip("Fixture batch starts too soon to move earlier.")
    res = await client.patch(
        f"{ADMIN_BATCHES_URL}/{batch.id}",
        json={"startDate": new_start.isoformat()},
        headers=ops_headers,
    )
    assert res.status_code == 409
    assert "seat hold" in res.json()["error"]["message"]
