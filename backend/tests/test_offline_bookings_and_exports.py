"""Tests for offline bookings, auto-expiry isolation, check-in, pass tokens, and exports."""

import io
from datetime import UTC, date, datetime, timedelta

import openpyxl
import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import (
    AdminRoleSlug,
    Batch,
    Booking,
    BookingSource,
    BookingStatus,
    SiteSettings,
    Trip,
)
from app.services.booking import release_expired_reservations
from tests.test_promo_codes import _auth_headers


async def _seed_trip_and_batch(
    db: AsyncSession,
    *,
    total_seats: int = 10,
    price_inr: int = 3000,
) -> tuple[Trip, Batch]:
    trip = Trip(
        slug="offline-test-trek",
        title="Offline Test Summit",
        location_summary="Wayanad",
        duration_label="2D/1N",
        difficulty="Moderate",
        base_price_inr=price_inr,
        cover_image_url="https://example.com/offline.jpg",
        cover_image_alt="Offline Summit",
        packages=[
            {"id": "pkg-base", "name": "Base Camp", "price_inr": price_inr},
            {"id": "pkg-blr", "name": "Ex-Bengaluru", "price_inr": price_inr + 1000},
        ],
        gear_items=[
            {
                "id": "gear-pole",
                "name": "Trekking Poles",
                "rent_price_inr": 200,
                "buy_price_inr": 700,
            }
        ],
        is_published=True,
    )
    db.add(trip)
    await db.flush()
    batch = Batch(
        trip_id=trip.id,
        batch_code="OFF-101",
        start_date=date.today() + timedelta(days=12),
        end_date=date.today() + timedelta(days=14),
        price_inr=price_inr,
        total_seats=total_seats,
        status="OPEN",
        is_published=True,
    )
    db.add(batch)
    await db.commit()
    await db.refresh(batch)
    return trip, batch


@pytest.mark.asyncio
async def test_offline_booking_overbook_guard_and_cancellation_restoration(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _trip, batch = await _seed_trip_and_batch(db_session, total_seats=3, price_inr=3000)

    content_headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.CONTENT_MANAGER)
    ops_headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.OPERATIONS_MANAGER)

    payload = {
        "batchId": str(batch.id),
        "bookingSource": "WHATSAPP",
        "seatCount": 3,
        "leadName": "Meera WhatsApp",
        "leadEmail": "meera@example.com",
        "leadPhone": "+919800000011",
        "packageId": "pkg-blr",
        "gear": [{"itemId": "gear-pole", "mode": "RENT", "quantity": 2}],
        "manualDiscountInr": 500,
        "manualDiscountReason": "Early WhatsApp group",
        "amountPaidInr": 5000,
        "paymentMethod": "UPI_DIRECT",
        "offlinePaymentNote": "GPay ref #1234",
    }

    # Content manager lacks ops permissions
    forbidden = await client.post(
        "/api/admin/bookings/offline", json=payload, headers=content_headers
    )
    assert forbidden.status_code == 403

    created_res = await client.post(
        "/api/admin/bookings/offline", json=payload, headers=ops_headers
    )
    assert created_res.status_code == 201
    created = created_res.json()
    # 3 * 4000 (12000) - 500 discount + 2 * 200 gear (400) = 11900
    assert created["totalAmountInr"] == 11900
    assert created["amountPaidInr"] == 5000
    assert created["balanceDueInr"] == 6900
    assert created["bookingSource"] == "WHATSAPP"
    assert created["passAccessToken"]

    # Batch is now FULL (3/3); next booking without allowOverbook returns 409 Conflict
    second_payload = {
        "batchId": str(batch.id),
        "bookingSource": "PHONE",
        "seatCount": 1,
        "leadName": "Second Caller",
        "leadEmail": "second@example.com",
        "leadPhone": "+919800000022",
        "packageId": "pkg-base",
        "amountPaidInr": 0,
    }
    conflict = await client.post(
        "/api/admin/bookings/offline", json=second_payload, headers=ops_headers
    )
    assert conflict.status_code == 409

    # Token-gated pass PII protection: unauthenticated fails; ?token=passAccessToken succeeds
    no_auth_pass = await client.get(f"/api/public/bookings/{created['publicReference']}")
    assert no_auth_pass.status_code == 404
    token_pass = await client.get(
        f"/api/public/bookings/{created['publicReference']}?token={created['passAccessToken']}"
    )
    assert token_pass.status_code == 200
    assert token_pass.json()["leadEmail"] == "meera@example.com"

    # Partial payment + final payment + telemetry split
    part_pay = await client.post(
        f"/api/admin/bookings/{created['id']}/record-payment",
        json={"method": "CASH", "amountInr": 3000, "note": "Camp advance"},
        headers=ops_headers,
    )
    assert part_pay.status_code == 200
    assert part_pay.json()["amountPaidInr"] == 8000
    assert part_pay.json()["balanceDueInr"] == 3900

    telemetry = (await client.get("/api/system/telemetry", headers=ops_headers)).json()
    assert telemetry["collectedRevenueInr"] >= 8000
    assert telemetry["pendingBalanceDueInr"] >= 3900

    # Check-in toggle
    checkin = await client.patch(
        f"/api/admin/bookings/{created['id']}/check-in",
        json={"checkedIn": True},
        headers=ops_headers,
    )
    assert checkin.status_code == 200
    assert checkin.json()["checkedInAt"] is not None

    # Cancelling restores seats & reopens batch
    cancelled = await client.patch(
        f"/api/admin/bookings/{created['id']}/status",
        json={"status": "CANCELLED", "reason": "Traveller rescheduled"},
        headers=ops_headers,
    )
    assert cancelled.status_code == 200
    await db_session.refresh(batch)
    assert batch.booked_seats == 0
    assert batch.status == "OPEN"


@pytest.mark.asyncio
async def test_auto_expiry_skips_offline_bookings(db_session: AsyncSession) -> None:
    _trip, batch = await _seed_trip_and_batch(db_session, total_seats=10)
    past = datetime.now(UTC) - timedelta(minutes=30)

    website_hold = Booking(
        public_reference="RE-WEBEXP1",
        batch_id=batch.id,
        status=BookingStatus.RESERVED.value,
        booking_source=BookingSource.WEBSITE.value,
        seat_count=2,
        unit_price_inr=3000,
        total_amount_inr=6000,
        lead_name="Web Hold",
        lead_email="web@example.com",
        lead_phone="+919800000001",
        reserved_until=past,
    )
    offline_hold = Booking(
        public_reference="RE-OFFKEEP1",
        batch_id=batch.id,
        status=BookingStatus.RESERVED.value,
        booking_source=BookingSource.WHATSAPP.value,
        seat_count=2,
        unit_price_inr=3000,
        total_amount_inr=6000,
        lead_name="Offline Hold",
        lead_email="off@example.com",
        lead_phone="+919800000002",
        reserved_until=past,
    )
    batch.reserved_seats = 4
    db_session.add_all([website_hold, offline_hold])
    await db_session.commit()

    released = await release_expired_reservations(db_session)
    assert released == 1

    refreshed_web = (
        await db_session.execute(select(Booking).where(Booking.public_reference == "RE-WEBEXP1"))
    ).scalar_one()
    refreshed_off = (
        await db_session.execute(select(Booking).where(Booking.public_reference == "RE-OFFKEEP1"))
    ).scalar_one()
    assert refreshed_web.status == BookingStatus.EXPIRED.value
    assert refreshed_off.status == BookingStatus.RESERVED.value


@pytest.mark.asyncio
async def test_excel_formula_sanitization_and_pdf_manifest_export(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _trip, batch = await _seed_trip_and_batch(db_session, total_seats=10, price_inr=2500)
    ops_headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.OPERATIONS_MANAGER)

    await client.post(
        "/api/admin/bookings/offline",
        json={
            "batchId": str(batch.id),
            "bookingSource": "INSTAGRAM",
            "seatCount": 1,
            "leadName": "=CMD|'/C calc'!A0",
            "leadEmail": "evil@example.com",
            "leadPhone": "+919800000099",
            "packageId": "pkg-base",
            "amountPaidInr": 1000,
            "offlinePaymentNote": "@SUM(1,1)",
        },
        headers=ops_headers,
    )

    xlsx_res = await client.get(
        "/api/admin/bookings/export.xlsx?source=OFFLINE", headers=ops_headers
    )
    assert xlsx_res.status_code == 200
    assert (
        xlsx_res.headers["content-type"]
        == "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    )
    wb = openpyxl.load_workbook(io.BytesIO(xlsx_res.content))
    assert wb.sheetnames == ["Bookings & Revenue", "Traveller Manifest"]
    ws1 = wb["Bookings & Revenue"]
    # Sanitized leading single quote prevents spreadsheet execution
    assert ws1.cell(row=2, column=7).value == "'=CMD|'/C calc'!A0"
    assert ws1.cell(row=2, column=18).value == "'@SUM(1,1)"

    pdf_res = await client.get(
        "/api/admin/bookings/export.pdf?source=OFFLINE", headers=ops_headers
    )
    assert pdf_res.status_code == 200
    assert pdf_res.headers["content-type"] == "application/pdf"
    assert pdf_res.content.startswith(b"%PDF-")


@pytest.mark.asyncio
async def test_cms_whatsapp_templates_roundtrip(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    db_session.add(SiteSettings(site_title="Raw Escape", tagline="", footer_summary=""))
    await db_session.commit()

    content_headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.CONTENT_MANAGER)
    current = (await client.get("/api/admin/settings", headers=content_headers)).json()
    current["whatsappTemplates"] = {
        "bookingConfirmed": "Confirmed {name} for {trip} on {date}: {passUrl}",
        "balanceReminder": "Balance ₹{balance} for {trip}: {passUrl}",
        "pickupDetails": "Pickup details for {trip}: {passUrl}",
        "certificateReady": "Cert ready {name}: {passUrl}",
    }
    updated = await client.put("/api/admin/settings", json=current, headers=content_headers)
    assert updated.status_code == 200
    assert (
        updated.json()["whatsappTemplates"]["bookingConfirmed"]
        == "Confirmed {name} for {trip} on {date}: {passUrl}"
    )

    # Templates are staff-only copy: the public settings endpoint never returns them.
    public = await client.get("/api/public/settings")
    assert public.status_code == 200
    assert "whatsappTemplates" not in public.json()
