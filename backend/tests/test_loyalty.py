"""Tests for loyalty settings, ledger earning, proportional reversal, desk redeem, and adjust."""

import uuid
from datetime import UTC, datetime, timedelta

import pytest
from httpx import AsyncClient
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.clock import today_ist
from app.models import (
    AdminRoleSlug,
    Booking,
    BookingStatus,
    Customer,
    LoyaltyEntry,
    LoyaltyEntryKind,
    Payment,
    PaymentPurpose,
    Refund,
    SiteSettings,
)
from tests.test_offline_bookings_and_exports import _seed_trip_and_batch
from tests.test_rbac_team import _make_admin


async def _ensure_settings(db: AsyncSession) -> SiteSettings:
    row = await db.scalar(select(SiteSettings).order_by(SiteSettings.id.asc()).limit(1))
    if row is None:
        row = SiteSettings(site_title="Raw Escape")
        db.add(row)
        await db.commit()
    return row


@pytest.mark.asyncio
async def test_loyalty_off_by_default_and_super_admin_only(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    await _ensure_settings(db_session)
    _, super_headers = await _make_admin(db_session, AdminRoleSlug.SUPER_ADMIN)
    _, ops_headers = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)

    # Ops cannot read or update loyalty settings.
    assert (await client.get("/api/admin/loyalty/settings", headers=ops_headers)).status_code == 403
    assert (
        await client.put(
            "/api/admin/loyalty/settings",
            json={"enabled": True, "pointsPer1000Inr": 50},
            headers=ops_headers,
        )
    ).status_code == 403

    # Default config is off.
    res = await client.get("/api/admin/loyalty/settings", headers=super_headers)
    assert res.status_code == 200
    body = res.json()
    assert body["enabled"] is False
    assert body["pointsPer1000Inr"] == 0
    assert body["inrPerPoint"] == 0
    assert body["tiers"] == []

    # When off, completing a booking earns nothing.
    trip, batch = await _seed_trip_and_batch(db_session, total_seats=10)
    trip.packages = []
    batch.start_date = today_ist() - timedelta(days=5)
    batch.end_date = today_ist() - timedelta(days=3)
    customer = Customer(phone="+919845000001", full_name="Maya Nair", tags=[])
    db_session.add(customer)
    await db_session.flush()
    booking = Booking(
        public_reference="RE-LOY01",
        batch_id=batch.id,
        status=BookingStatus.CONFIRMED.value,
        seat_count=1,
        unit_price_inr=4000,
        subtotal_inr=4000,
        total_amount_inr=4000,
        lead_name="Maya Nair",
        lead_email="maya@example.com",
        lead_phone="+919845000001",
        customer_id=customer.id,
        confirmed_at=today_ist(),
    )
    db_session.add(booking)
    await db_session.flush()
    db_session.add(
        Payment(
            booking_id=booking.id,
            purpose=PaymentPurpose.BOOKING.value,
            provider="offline_upi_direct",
            provider_order_id="offline_loy_01",
            amount_paise=400_000,
            currency="INR",
            status="CAPTURED",
        )
    )
    await db_session.commit()

    done = await client.patch(
        f"/api/admin/bookings/{booking.id}/status",
        json={"status": "COMPLETED", "reason": "Trip finished"},
        headers=super_headers,
    )
    assert done.status_code == 200, done.text
    count = await db_session.scalar(select(func.count(LoyaltyEntry.id)))
    assert count == 0


@pytest.mark.asyncio
async def test_loyalty_earn_once_and_customer_detail_tier(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    await _ensure_settings(db_session)
    _, super_headers = await _make_admin(db_session, AdminRoleSlug.SUPER_ADMIN)

    save = await client.put(
        "/api/admin/loyalty/settings",
        json={
            "enabled": True,
            "pointsPer1000Inr": 50,
            "inrPerPoint": 2,
            "minRedeemPoints": 50,
            "maxRedeemPercent": 20,
            "expiryMonths": 12,
            "tiers": [
                {"name": "Explorer", "minCompletedTrips": 1},
                {"name": "Summit", "minCompletedTrips": 3},
            ],
        },
        headers=super_headers,
    )
    assert save.status_code == 200, save.text

    trip, batch = await _seed_trip_and_batch(db_session, total_seats=10)
    trip.packages = []
    batch.start_date = today_ist() - timedelta(days=5)
    batch.end_date = today_ist() - timedelta(days=2)
    customer = Customer(phone="+919845000002", full_name="Arjun Das", tags=[])
    db_session.add(customer)
    await db_session.flush()
    booking = Booking(
        public_reference="RE-LOY02",
        batch_id=batch.id,
        status=BookingStatus.CONFIRMED.value,
        seat_count=1,
        unit_price_inr=5000,
        subtotal_inr=5000,
        total_amount_inr=5000,
        lead_name="Arjun Das",
        lead_email="arjun@example.com",
        lead_phone="+919845000002",
        customer_id=customer.id,
    )
    db_session.add(booking)
    await db_session.flush()
    db_session.add(
        Payment(
            booking_id=booking.id,
            purpose=PaymentPurpose.BOOKING.value,
            provider="offline_upi_direct",
            provider_order_id="offline_loy_02",
            amount_paise=500_000,
            currency="INR",
            status="CAPTURED",
        )
    )
    await db_session.commit()

    # Transition to COMPLETED -> earns (5000 / 1000) * 50 = 250 points.
    res = await client.patch(
        f"/api/admin/bookings/{booking.id}/status",
        json={"status": "COMPLETED", "reason": "Finished"},
        headers=super_headers,
    )
    assert res.status_code == 200, res.text

    # Calling earn again directly does not double-award.
    from app.services.loyalty import earn_points_for_completed_booking

    second = await earn_points_for_completed_booking(db_session, booking)
    assert second is None

    # Customer detail shows balance 250, tier Explorer, and 1 EARN entry.
    detail = await client.get(f"/api/admin/customers/{customer.id}", headers=super_headers)
    assert detail.status_code == 200, detail.text
    d = detail.json()
    assert d["loyaltyEnabled"] is True
    assert d["loyaltyBalance"] == 250
    assert d["loyaltyTier"] == "Explorer"
    assert len(d["loyaltyEntries"]) == 1
    assert d["loyaltyEntries"][0]["kind"] == LoyaltyEntryKind.EARN.value
    assert d["loyaltyEntries"][0]["points"] == 250


@pytest.mark.asyncio
async def test_loyalty_proportional_reversal_on_offline_refund(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    await _ensure_settings(db_session)
    _, super_headers = await _make_admin(db_session, AdminRoleSlug.SUPER_ADMIN)

    await client.put(
        "/api/admin/loyalty/settings",
        json={
            "enabled": True,
            "pointsPer1000Inr": 100,
            "inrPerPoint": 1,
            "maxRedeemPercent": 100,
        },
        headers=super_headers,
    )

    trip, batch = await _seed_trip_and_batch(db_session, total_seats=10)
    customer = Customer(phone="+919845000003", full_name="Divya K", tags=[])
    db_session.add(customer)
    await db_session.flush()
    booking = Booking(
        public_reference="RE-LOY03",
        batch_id=batch.id,
        status=BookingStatus.CONFIRMED.value,
        seat_count=1,
        unit_price_inr=4000,
        subtotal_inr=4000,
        total_amount_inr=4000,
        lead_name="Divya K",
        lead_email="divya@example.com",
        lead_phone="+919845000003",
        customer_id=customer.id,
    )
    db_session.add(booking)
    await db_session.flush()
    db_session.add(
        Payment(
            booking_id=booking.id,
            purpose=PaymentPurpose.BOOKING.value,
            provider="offline_cash",
            provider_order_id="offline_loy_03",
            amount_paise=400_000,
            currency="INR",
            status="CAPTURED",
        )
    )
    # Seed EARN entry (400 pts for ₹4000).
    db_session.add(
        LoyaltyEntry(
            customer_id=customer.id,
            booking_id=booking.id,
            kind=LoyaltyEntryKind.EARN.value,
            points=400,
            note="Earned",
        )
    )
    await db_session.commit()

    # Partial refund of ₹1000 (25%) -> reverses 100 pts.
    r1 = await client.post(
        f"/api/admin/bookings/{booking.id}/offline-refund",
        json={"amountInr": 1000, "method": "CASH", "reason": "Partial cancel"},
        headers={**super_headers, "Idempotency-Key": "ref-key-0001"},
    )
    assert r1.status_code == 200, r1.text

    # Replaying the same idempotency key does NOT reverse again.
    r1_dup = await client.post(
        f"/api/admin/bookings/{booking.id}/offline-refund",
        json={"amountInr": 1000, "method": "CASH", "reason": "Partial cancel"},
        headers={**super_headers, "Idempotency-Key": "ref-key-0001"},
    )
    assert r1_dup.status_code == 200

    # Remaining balance = 300.
    detail = await client.get(f"/api/admin/customers/{customer.id}", headers=super_headers)
    assert detail.json()["loyaltyBalance"] == 300

    # Remaining refund of ₹3000 (75%) -> reverses remaining 300 pts -> balance 0.
    r2 = await client.post(
        f"/api/admin/bookings/{booking.id}/offline-refund",
        json={"amountInr": 3000, "method": "CASH", "reason": "Full cancel"},
        headers={**super_headers, "Idempotency-Key": "ref-key-0002"},
    )
    assert r2.status_code == 200, r2.text
    detail2 = await client.get(f"/api/admin/customers/{customer.id}", headers=super_headers)
    assert detail2.json()["loyaltyBalance"] == 0


@pytest.mark.asyncio
async def test_loyalty_desk_redeem_limits_and_return_once_on_cancel(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    await _ensure_settings(db_session)
    _, super_headers = await _make_admin(db_session, AdminRoleSlug.SUPER_ADMIN)
    _, ops_headers = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)

    await client.put(
        "/api/admin/loyalty/settings",
        json={
            "enabled": True,
            "pointsPer1000Inr": 50,
            "inrPerPoint": 2,
            "minRedeemPoints": 50,
            "maxRedeemPercent": 25,
        },
        headers=super_headers,
    )

    trip, batch = await _seed_trip_and_batch(db_session, total_seats=10)
    trip.packages = []
    batch.price_inr = 2000
    batch.start_date = today_ist() + timedelta(days=10)
    batch.end_date = today_ist() + timedelta(days=12)
    customer = Customer(phone="+919845000004", full_name="Kiran Rao", tags=[])
    db_session.add(customer)
    await db_session.flush()
    db_session.add(
        LoyaltyEntry(
            customer_id=customer.id,
            kind=LoyaltyEntryKind.ADJUST.value,
            points=300,
            note="Opening balance",
        )
    )
    await db_session.commit()

    # Below minimum (minRedeemPoints=50).
    bad_min = await client.post(
        "/api/admin/bookings/offline",
        json={
            "batchId": str(batch.id),
            "seatCount": 1,
            "leadName": "Kiran Rao",
            "leadPhone": "+919845000004",
            "redeemPoints": 20,
        },
        headers=ops_headers,
    )
    assert bad_min.status_code == 409

    # Exceeds maxRedeemPercent (25% of 2000 = ₹500 = 250 pts).
    bad_pct = await client.post(
        "/api/admin/bookings/offline",
        json={
            "batchId": str(batch.id),
            "seatCount": 1,
            "leadName": "Kiran Rao",
            "leadPhone": "+919845000004",
            "redeemPoints": 260,
        },
        headers=ops_headers,
    )
    assert bad_pct.status_code == 409

    # Valid redeem: 100 pts -> ₹200 discount.
    ok = await client.post(
        "/api/admin/bookings/offline",
        json={
            "batchId": str(batch.id),
            "seatCount": 1,
            "leadName": "Kiran Rao",
            "leadPhone": "+919845000004",
            "redeemPoints": 100,
            "amountPaidInr": 1800,
        },
        headers=ops_headers,
    )
    assert ok.status_code == 201, ok.text
    booking_data = ok.json()
    assert booking_data["manualDiscountInr"] == 200
    assert "loyalty" in (booking_data["manualDiscountReason"] or "").lower()

    # Balance is now 200.
    detail = await client.get(f"/api/admin/customers/{customer.id}", headers=ops_headers)
    assert detail.json()["loyaltyBalance"] == 200

    # Cancel booking -> returns 100 pts ONCE (balance back to 300).
    cancel = await client.patch(
        f"/api/admin/bookings/{booking_data['id']}/status",
        json={"status": "CANCELLED", "reason": "Customer cancelled"},
        headers=ops_headers,
    )
    assert cancel.status_code == 200, cancel.text

    from app.services.loyalty import return_redeemed_points_for_cancelled_booking

    booking_obj = await db_session.get(Booking, uuid.UUID(booking_data["id"]))
    assert booking_obj is not None
    assert await return_redeemed_points_for_cancelled_booking(db_session, booking_obj) is None

    detail_after = await client.get(f"/api/admin/customers/{customer.id}", headers=ops_headers)
    assert detail_after.json()["loyaltyBalance"] == 300


@pytest.mark.asyncio
async def test_loyalty_adjust_super_admin_only_and_non_negative(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    await _ensure_settings(db_session)
    _, super_headers = await _make_admin(db_session, AdminRoleSlug.SUPER_ADMIN)
    _, ops_headers = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)

    customer = Customer(phone="+919845000005", full_name="Neha Joseph", tags=[])
    db_session.add(customer)
    await db_session.commit()

    # Ops cannot adjust.
    assert (
        await client.post(
            f"/api/admin/loyalty/customers/{customer.id}/adjust",
            json={"points": 50, "note": "Goodwill"},
            headers=ops_headers,
        )
    ).status_code == 403

    # Cannot go below zero.
    neg = await client.post(
        f"/api/admin/loyalty/customers/{customer.id}/adjust",
        json={"points": -10, "note": "Deduction"},
        headers=super_headers,
    )
    assert neg.status_code == 409

    # Positive adjust works.
    pos = await client.post(
        f"/api/admin/loyalty/customers/{customer.id}/adjust",
        json={"points": 120, "note": "Welcome bonus"},
        headers=super_headers,
    )
    assert pos.status_code == 200, pos.text
    assert pos.json()["balance"] == 120


CONFIG = {
    "enabled": True,
    "pointsPer1000Inr": 100,
    "inrPerPoint": 2,
    "minRedeemPoints": 10,
    "maxRedeemPercent": 50,
}


async def _customer_with_points(db: AsyncSession, phone: str, points: int) -> Customer:
    customer = Customer(phone=phone, full_name="Kiran Rao", tags=[])
    db.add(customer)
    await db.flush()
    db.add(
        LoyaltyEntry(
            customer_id=customer.id,
            kind=LoyaltyEntryKind.ADJUST.value,
            points=points,
            note="Opening",
        )
    )
    await db.commit()
    return customer


def _desk_payload(batch_id: uuid.UUID, phone: str, points: int) -> dict[str, object]:
    return {
        "batchId": str(batch_id),
        "seatCount": 1,
        "leadName": "Kiran Rao",
        "leadPhone": phone,
        "redeemPoints": points,
    }


@pytest.mark.asyncio
async def test_redemption_cap_is_required_when_points_have_value(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    await _ensure_settings(db_session)
    _, headers = await _make_admin(db_session, AdminRoleSlug.SUPER_ADMIN)
    url = "/api/admin/loyalty/settings"
    blank_cap = {**CONFIG, "maxRedeemPercent": 0}
    assert (await client.put(url, json=blank_cap, headers=headers)).status_code == 422
    # Earning without redemption needs no cap.
    earn_only = {**blank_cap, "inrPerPoint": 0}
    assert (await client.put(url, json=earn_only, headers=headers)).status_code == 200


@pytest.mark.asyncio
async def test_lookup_shows_usable_points_and_leaders_cannot_redeem(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    await _ensure_settings(db_session)
    _, super_headers = await _make_admin(db_session, AdminRoleSlug.SUPER_ADMIN)
    _, ops_headers = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)
    _, leader_headers = await _make_admin(db_session, AdminRoleSlug.TREK_LEADER)
    trip, batch = await _seed_trip_and_batch(db_session)
    trip.packages = []
    phone = "+919845000020"
    await _customer_with_points(db_session, phone, 300)

    # Programme off: the lookup says nothing about points.
    booked = await client.post(
        "/api/admin/bookings/offline",
        json=_desk_payload(batch.id, phone, 0),
        headers=ops_headers,
    )
    assert booked.status_code == 201, booked.text
    off = await client.post(
        "/api/admin/customers/lookup", json={"phone": phone}, headers=ops_headers
    )
    assert off.json()["loyalty"] is None

    await client.put("/api/admin/loyalty/settings", json=CONFIG, headers=super_headers)
    on = await client.post(
        "/api/admin/customers/lookup", json={"phone": phone}, headers=ops_headers
    )
    assert on.json()["loyalty"] == {
        "points": 300,
        "inrPerPoint": 2.0,
        "minRedeemPoints": 10,
        "maxRedeemPercent": 50,
    }

    denied = await client.post(
        "/api/admin/bookings/offline",
        json=_desk_payload(batch.id, phone, 5000),
        headers=leader_headers,
    )
    assert denied.status_code == 403
    assert "300" not in denied.text


@pytest.mark.asyncio
async def test_unused_points_expire_oldest_first(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    await _ensure_settings(db_session)
    _, headers = await _make_admin(db_session, AdminRoleSlug.SUPER_ADMIN)
    await client.put(
        "/api/admin/loyalty/settings", json={**CONFIG, "expiryMonths": 6}, headers=headers
    )
    trip, batch = await _seed_trip_and_batch(db_session)
    trip.packages = []
    phone = "+919845000021"
    customer = await _customer_with_points(db_session, phone, 50)
    old = datetime.now(UTC) - timedelta(days=300)
    db_session.add_all(
        [
            LoyaltyEntry(customer_id=customer.id, kind="ADJUST", points=200, created_at=old),
            LoyaltyEntry(customer_id=customer.id, kind="REDEEM", points=-80),
        ]
    )
    await db_session.commit()

    # 200 old points less the 80 already used: 120 have expired, 50 recent ones remain.
    detail_url = f"/api/admin/customers/{customer.id}"
    detail = await client.get(detail_url, headers=headers)
    assert detail.json()["loyaltyBalance"] == 50

    too_many = await client.post(
        "/api/admin/bookings/offline",
        json=_desk_payload(batch.id, phone, 60),
        headers=headers,
    )
    assert too_many.status_code == 409
    ok = await client.post(
        "/api/admin/bookings/offline",
        json=_desk_payload(batch.id, phone, 50),
        headers=headers,
    )
    assert ok.status_code == 201, ok.text
    expired = (
        await db_session.scalars(select(LoyaltyEntry.points).where(LoyaltyEntry.kind == "EXPIRE"))
    ).all()
    assert expired == [-120]
    assert (await client.get(detail_url, headers=headers)).json()["loyaltyBalance"] == 0


@pytest.mark.asyncio
async def test_full_refund_returns_redeemed_points_once(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    await _ensure_settings(db_session)
    _, headers = await _make_admin(db_session, AdminRoleSlug.SUPER_ADMIN)
    await client.put("/api/admin/loyalty/settings", json=CONFIG, headers=headers)
    trip, batch = await _seed_trip_and_batch(db_session, price_inr=2000)
    trip.packages = []
    phone = "+919845000022"
    customer_id = (await _customer_with_points(db_session, phone, 300)).id
    booked = await client.post(
        "/api/admin/bookings/offline",
        json={
            **_desk_payload(batch.id, phone, 100),
            "amountPaidInr": 1700,
            "manualDiscountInr": 100,
            "manualDiscountReason": "R" * 190,
        },
        headers=headers,
    )
    assert booked.status_code == 201, booked.text
    # A long reason cannot push the loyalty note out of the saved text.
    assert "loyalty" in booked.json()["manualDiscountReason"].lower()

    refund = await client.post(
        f"/api/admin/bookings/{booked.json()['id']}/offline-refund",
        json={"amountInr": 1700, "method": "CASH", "reason": "Trip called off"},
        headers={**headers, "Idempotency-Key": "loyalty-refund-1"},
    )
    assert refund.status_code == 200, refund.text
    db_session.expire_all()
    saved = await db_session.get(Booking, uuid.UUID(booked.json()["id"]))
    assert saved is not None and saved.status == "REFUNDED"
    detail = await client.get(f"/api/admin/customers/{customer_id}", headers=headers)
    assert detail.json()["loyaltyBalance"] == 300


@pytest.mark.asyncio
async def test_reversal_ignores_refunds_made_before_points_were_earned(
    db_session: AsyncSession,
) -> None:
    from app.services.loyalty import reverse_earned_points_for_refund

    _, batch = await _seed_trip_and_batch(db_session)
    customer = Customer(phone="+919845000023", full_name="Kiran Rao", tags=[])
    db_session.add(customer)
    await db_session.flush()
    booking = Booking(
        public_reference="RE-LOY23",
        batch_id=batch.id,
        status=BookingStatus.COMPLETED.value,
        seat_count=1,
        unit_price_inr=4000,
        subtotal_inr=4000,
        total_amount_inr=4000,
        lead_name="Kiran Rao",
        lead_email="k@example.com",
        lead_phone=customer.phone,
        customer_id=customer.id,
    )
    db_session.add(booking)
    await db_session.flush()
    payment = Payment(
        booking_id=booking.id,
        purpose=PaymentPurpose.BOOKING.value,
        provider="offline_cash",
        provider_order_id="offline_loy_23",
        amount_paise=400_000,
        currency="INR",
        status="CAPTURED",
    )
    db_session.add(payment)
    await db_session.flush()
    now = datetime.now(UTC)

    def refund(paise: int, when: datetime) -> Refund:
        return Refund(
            booking_id=booking.id,
            payment_id=payment.id,
            provider_refund_id=f"rf-{paise}",
            amount_paise=paise,
            status="PROCESSED",
            processed_at=when,
        )

    # ₹1,000 was refunded first, so 300 points were earned on the remaining ₹3,000.
    db_session.add_all(
        [
            refund(100_000, now - timedelta(days=3)),
            LoyaltyEntry(
                customer_id=customer.id,
                booking_id=booking.id,
                kind="EARN",
                points=300,
                created_at=now - timedelta(days=2),
            ),
        ]
    )
    await db_session.flush()
    assert await reverse_earned_points_for_refund(db_session, booking) is None

    db_session.add(refund(150_000, now))
    await db_session.flush()
    entry = await reverse_earned_points_for_refund(db_session, booking)
    assert entry is not None and entry.points == -150
