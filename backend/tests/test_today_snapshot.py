"""The morning snapshot: IST days, verified money, real capacity and the group pipeline."""

import uuid
from datetime import UTC, datetime, timedelta

import pytest
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.clock import today_ist
from app.models import AdminRoleSlug, EnquiryLead, Payment, Quotation, Refund
from tests.test_booking_actions import _seed_booking
from tests.test_offline_bookings_and_exports import _seed_trip_and_batch
from tests.test_rbac_team import _make_admin

URL = "/api/admin/insights/today"


def _lead(phone: str, **fields: object) -> EnquiryLead:
    base = {"status": "NEW", "lead_score": "HOT", "source_channel": "INSTAGRAM"}
    return EnquiryLead(full_name="Lead", phone=phone, **{**base, **fields})


@pytest.mark.asyncio
async def test_snapshot_counts_today_and_hides_money_by_role(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    trip, batch = await _seed_trip_and_batch(db_session)
    now = datetime.now(UTC)
    batch.total_seats, batch.blocked_seats = 50, 10
    batch.start_date = batch.end_date = today_ist() + timedelta(days=5)
    today_booking = await _seed_booking(db_session, batch, balance_due_inr=2000)
    old = await _seed_booking(db_session, batch)
    old.confirmed_at = now - timedelta(days=3)
    await _seed_booking(db_session, batch, status="CANCELLED", balance_due_inr=500)
    paid = Payment(
        booking_id=today_booking.id,
        provider_order_id="o1",
        amount_paise=400000,
        status="CAPTURED",
        captured_at=now,
    )
    db_session.add_all(
        [
            paid,
            Payment(
                booking_id=old.id,
                provider_order_id="o2",
                amount_paise=600000,
                status="CAPTURED",
                captured_at=now - timedelta(days=60),
            ),
            Payment(booking_id=old.id, provider_order_id="o3", amount_paise=999, status="CREATED"),
            _lead("+919800000001", organization="Govt College", headcount=220),
            _lead("+919800000002", headcount=21),
            _lead("+919800000003", headcount=4),
            _lead("+919800000004", organization="Closed Co", headcount=90, status="CLOSED"),
        ]
    )
    for seats, status, days in (
        (220, "SENT", 3),
        (220, "SENT", -1),
        (2, "SENT", 3),
        (50, "DRAFT", 3),
    ):
        db_session.add(
            Quotation(
                reference=uuid.uuid4().hex[:12],
                customer_name="C",
                trip_id=trip.id,
                seat_count=seats,
                total_inr=1000 * seats,
                valid_until=today_ist() + timedelta(days=days),
                status=status,
            )
        )
    await db_session.flush()
    db_session.add(
        Refund(
            booking_id=today_booking.id,
            payment_id=paid.id,
            amount_paise=50000,
            status="PROCESSED",
            processed_at=now,
            idempotency_key="r1",
        )
    )
    await db_session.commit()

    _, finance = await _make_admin(db_session, AdminRoleSlug.FINANCE_MANAGER)
    body = (await client.get(URL, headers=finance)).json()
    assert (body["confirmedBookings"], body["confirmedSeats"]) == (1, 2)
    assert (body["departures"], body["bookedSeats"], body["capacity"]) == (1, 4, 40)
    assert (body["bookingsOwing"], body["balanceDueInr"]) == (1, 2000)
    assert body["groups"] == {
        "openEnquiries": 2,
        "people": 241,
        "quotesWaiting": 1,
        "quotesValueInr": 220000,
    }
    assert body["money"] == {
        "collectedTodayPaise": 400000,
        "refundedTodayPaise": 50000,
        "collectedMonthPaise": 400000,
        "refundedMonthPaise": 50000,
    }

    _, ops = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)
    assert (await client.get(URL, headers=ops)).json()["money"] is None
    for role in (AdminRoleSlug.CONTENT_MANAGER, AdminRoleSlug.TREK_LEADER):
        _, headers = await _make_admin(db_session, role)
        assert (await client.get(URL, headers=headers)).status_code == 403
