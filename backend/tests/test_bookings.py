import asyncio
from datetime import UTC, date, datetime, timedelta
from pathlib import Path

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.core.exceptions import ConflictError
from app.models import Base, Batch, Booking, BookingStatus, Trip
from app.schemas.booking import BookingCreateRequest
from app.services.booking import create_seat_reservation, release_expired_reservations
from tests.contacts import LEAD_CONTACT


async def _create_open_batch(
    db: AsyncSession,
    *,
    total_seats: int = 5,
    booked_seats: int = 3,
    reserved_seats: int = 0,
) -> Batch:
    trip = Trip(
        slug=f"netravathi-{total_seats}-{booked_seats}",
        title="Netravathi Peak Trek",
        location_summary="Chikmagalur, Western Ghats",
        duration_label="2D/1N",
        difficulty="Moderate",
        base_price_inr=2599,
        cover_image_url="https://example.com/netravathi.jpg",
        cover_image_alt="Netravathi Peak",
        is_published=True,
    )
    batch = Batch(
        trip=trip,
        batch_code=f"Batch #{total_seats}{booked_seats}",
        start_date=date.today() + timedelta(days=5),
        end_date=date.today() + timedelta(days=6),
        price_inr=2599,
        total_seats=total_seats,
        booked_seats=booked_seats,
        reserved_seats=reserved_seats,
        status="OPEN",
        is_published=True,
    )
    db.add_all([trip, batch])
    await db.commit()
    await db.refresh(batch)
    return batch


@pytest.mark.asyncio
async def test_reserve_seats_full_flow_and_marks_batch_full(
    client: AsyncClient,
    db_session: AsyncSession,
) -> None:
    batch = await _create_open_batch(db_session, total_seats=5, booked_seats=3)

    res = await client.post(
        "/api/public/bookings",
        headers={"Idempotency-Key": "reserve-flow-001"},
        json={
            "batchId": str(batch.id),
            "seatCount": 2,
            "leadName": "Arjun Nair",
            "leadEmail": "Arjun@Example.com",
            "leadPhone": "+919845000001",
            "pickupPoint": "Indiranagar",
            "whatsappOptIn": True,
            "travelers": [
                {"fullName": "Arjun Nair", "age": 27, **LEAD_CONTACT},
                {"fullName": "Meera Menon", "age": 26},
            ],
        },
    )
    assert res.status_code == 201
    body = res.json()
    assert body["publicReference"].startswith("RE-")
    assert body["lookupToken"]
    assert body["status"] == "RESERVED"
    assert body["totalAmountInr"] == 5198
    assert body["totalFormatted"] == "₹5,198"
    assert len(body["travelers"]) == 2
    assert len(body["statusHistory"]) == 1

    await db_session.refresh(batch)
    assert batch.reserved_seats == 2
    assert batch.seats_left == 0
    assert batch.status == "FULL"


@pytest.mark.asyncio
async def test_booking_idempotency_replay_and_conflict(
    client: AsyncClient,
    db_session: AsyncSession,
) -> None:
    batch = await _create_open_batch(db_session, total_seats=5, booked_seats=2)
    payload = {
        "batchId": str(batch.id),
        "seatCount": 2,
        "leadName": "Arjun Nair",
        "leadEmail": "arjun@example.com",
        "leadPhone": "+919845000001",
    }

    first = await client.post(
        "/api/public/bookings",
        headers={"Idempotency-Key": "idem-key-12345"},
        json=payload,
    )
    assert first.status_code == 201

    replay = await client.post(
        "/api/public/bookings",
        headers={"Idempotency-Key": "idem-key-12345"},
        json=payload,
    )
    assert replay.status_code == 200
    assert replay.json()["publicReference"] == first.json()["publicReference"]

    await db_session.refresh(batch)
    assert batch.reserved_seats == 2

    mismatch = await client.post(
        "/api/public/bookings",
        headers={"Idempotency-Key": "idem-key-12345"},
        json={**payload, "seatCount": 1},
    )
    assert mismatch.status_code == 409


@pytest.mark.asyncio
@pytest.mark.parametrize("status", ["RESERVED", "PAYMENT_PENDING"])
async def test_reload_does_not_duplicate_a_live_hold(
    db_session: AsyncSession, status: str
) -> None:
    batch = await _create_open_batch(db_session, booked_seats=0)
    request = BookingCreateRequest(
        batch_id=batch.id,
        seat_count=1,
        lead_name="Test Walker",
        lead_email="walker@example.com",
        lead_phone="+919845000001",
    )
    first, _ = await create_seat_reservation(db_session, request, idempotency_key="original-key")
    booking = await db_session.scalar(
        select(Booking).where(Booking.public_reference == first.public_reference)
    )
    assert booking is not None
    booking.status = status
    await db_session.commit()

    with pytest.raises(ConflictError, match="seat hold"):
        await create_seat_reservation(db_session, request, idempotency_key="refreshed-key")
    await db_session.refresh(batch)
    assert batch.reserved_seats == 1
    booking.reserved_until = datetime.now(UTC) - timedelta(minutes=1)
    await db_session.commit()
    replacement, created = await create_seat_reservation(
        db_session, request, idempotency_key="replacement-key"
    )
    assert created and replacement.public_reference != first.public_reference
    await db_session.refresh(batch)
    assert batch.reserved_seats == 1


@pytest.mark.asyncio
async def test_reserve_seats_rejects_over_capacity(
    client: AsyncClient,
    db_session: AsyncSession,
) -> None:
    batch = await _create_open_batch(db_session, total_seats=4, booked_seats=3)

    res = await client.post(
        "/api/public/bookings",
        json={
            "batchId": str(batch.id),
            "seatCount": 2,
            "leadName": "Kiran",
            "leadEmail": "kiran@example.com",
            "leadPhone": "+919845000009",
        },
    )
    assert res.status_code == 409
    assert "1 seat(s) remaining" in res.json()["error"]["message"]

    await db_session.refresh(batch)
    assert batch.reserved_seats == 0


@pytest.mark.asyncio
async def test_concurrent_reservations_never_exceed_capacity(tmp_path: Path) -> None:
    db_file = tmp_path / "concurrent.db"
    engine = create_async_engine(
        f"sqlite+aiosqlite:///{db_file}",
        connect_args={"timeout": 30},
    )
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)

    session_factory = async_sessionmaker(bind=engine, class_=AsyncSession, expire_on_commit=False)
    async with session_factory() as setup_session:
        batch = await _create_open_batch(setup_session, total_seats=2, booked_seats=0)
        batch_id = batch.id

    async def attempt(idx: int) -> str:
        async with session_factory() as session:
            try:
                await create_seat_reservation(
                    session,
                    BookingCreateRequest(
                        batch_id=batch_id,
                        seat_count=2,
                        lead_name=f"Trekker {idx}",
                        lead_email=f"trekker{idx}@example.com",
                        lead_phone="+919845000000",
                    ),
                    client_ip=f"10.0.0.{idx}",
                )
                return "reserved"
            except ConflictError:
                return "conflict"

    results = await asyncio.gather(attempt(1), attempt(2))
    assert sorted(results) == ["conflict", "reserved"]

    async with session_factory() as verify_session:
        final_batch = await verify_session.get(Batch, batch_id)
        assert final_batch is not None
        assert final_batch.reserved_seats == 2
        assert final_batch.seats_left == 0

    await engine.dispose()


@pytest.mark.asyncio
async def test_reservation_expiry_is_idempotent_and_releases_seats(
    db_session: AsyncSession,
) -> None:
    batch = await _create_open_batch(db_session, total_seats=2, booked_seats=0, reserved_seats=2)
    batch.status = "FULL"
    stale_booking = Booking(
        public_reference="RE-STALE12345",
        batch_id=batch.id,
        status=BookingStatus.RESERVED.value,
        seat_count=2,
        unit_price_inr=2599,
        total_amount_inr=5198,
        lead_name="Stale User",
        lead_email="stale@example.com",
        lead_phone="+919845000010",
        reserved_until=datetime.now(UTC) - timedelta(minutes=2),
    )
    db_session.add(stale_booking)
    await db_session.commit()

    first_pass = await release_expired_reservations(db_session)
    assert first_pass == 1

    # Retrying expiry must be a safe no-op
    second_pass = await release_expired_reservations(db_session)
    assert second_pass == 0

    await db_session.refresh(batch)
    await db_session.refresh(stale_booking)
    assert stale_booking.status == BookingStatus.EXPIRED.value
    assert batch.reserved_seats == 0
    assert batch.status == "OPEN"


@pytest.mark.asyncio
async def test_booking_lookup_idor_protection_and_cancellation(
    client: AsyncClient,
    db_session: AsyncSession,
) -> None:
    batch = await _create_open_batch(db_session, total_seats=5, booked_seats=1)

    create_res = await client.post(
        "/api/public/bookings",
        json={
            "batchId": str(batch.id),
            "seatCount": 2,
            "leadName": "Maya Rao",
            "leadEmail": "maya@example.com",
            "leadPhone": "+919845000055",
        },
    )
    assert create_res.status_code == 201
    ref = create_res.json()["publicReference"]
    token = create_res.json()["lookupToken"]

    assert (await client.get(f"/api/public/bookings/{ref}")).status_code == 404
    assert (
        await client.get(f"/api/public/bookings/{ref}", params={"email": "other@example.com"})
    ).status_code == 404

    ok_by_email = await client.get(
        f"/api/public/bookings/{ref}", params={"email": "MAYA@example.com"}
    )
    assert ok_by_email.status_code == 200
    assert ok_by_email.json()["lookupToken"] is None

    ok_by_token = await client.get(f"/api/public/bookings/{ref}", params={"token": token})
    assert ok_by_token.status_code == 200

    cancel_res = await client.post(
        f"/api/public/bookings/{ref}/cancel",
        params={"token": token},
        json={"reason": "Plan changed"},
    )
    assert cancel_res.status_code == 200
    assert cancel_res.json()["status"] == "CANCELLED"

    await db_session.refresh(batch)
    assert batch.reserved_seats == 0

    double_cancel = await client.post(
        f"/api/public/bookings/{ref}/cancel",
        params={"token": token},
    )
    assert double_cancel.status_code == 409


@pytest.mark.asyncio
async def test_booking_rate_limit_enforced(
    client: AsyncClient,
    db_session: AsyncSession,
) -> None:
    batch = await _create_open_batch(db_session, total_seats=50, booked_seats=0)

    for idx in range(10):
        res = await client.post(
            "/api/public/bookings",
            json={
                "batchId": str(batch.id),
                "seatCount": 1,
                "leadName": f"User {idx}",
                "leadEmail": f"u{idx}@example.com",
                "leadPhone": f"+91984500{idx:04d}",
            },
        )
        assert res.status_code == 201

    blocked = await client.post(
        "/api/public/bookings",
        json={
            "batchId": str(batch.id),
            "seatCount": 1,
            "leadName": "User 11",
            "leadEmail": "u11@example.com",
            "leadPhone": "+919845000001",
        },
    )
    assert blocked.status_code == 429
    assert int(blocked.headers["Retry-After"]) >= 1

