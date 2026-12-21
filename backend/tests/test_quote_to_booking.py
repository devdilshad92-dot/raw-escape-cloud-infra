"""Tests for converting accepted quotations into desk bookings and complimentary seats."""

import uuid
from datetime import timedelta

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.clock import today_ist
from app.models import AdminRoleSlug, Batch, Booking, Quotation, QuotationVersion, SiteSettings
from app.schemas.quotation_document import QuotationDocument
from app.services.brochure import renderer
from app.services.brochure.quotation import quotation_view
from app.services.quotations import chargeable_seats
from tests.test_offline_bookings_and_exports import _seed_trip_and_batch
from tests.test_rbac_team import _make_admin


async def _create_and_accept_quote(
    client: AsyncClient,
    db: AsyncSession,
    headers: dict[str, str],
    *,
    trip_id: uuid.UUID,
    batch_id: uuid.UUID | None,
    seat_count: int,
    complimentary_seats: int = 0,
    qty: int,
    unit_amount_inr: int,
    discount_inr: int = 0,
    accept: bool = True,
) -> dict:
    db.add(
        SiteSettings(
            site_title="Raw Escape",
            contact_email="hello@example.com",
            contact_phone="+910000000000",
        )
    )
    await db.commit()
    res = await client.post(
        "/api/admin/quotations",
        headers=headers,
        json={
            "customerName": "St Josephs College",
            "customerPhone": "+919845000123",
            "tripId": str(trip_id),
            "batchId": str(batch_id) if batch_id else None,
            "seatCount": seat_count,
            "complimentarySeats": complimentary_seats,
            "items": [
                {
                    "label": "Trek package",
                    "quantity": qty,
                    "unitAmountInr": unit_amount_inr,
                }
            ],
            "discountInr": discount_inr,
            "validUntil": str(today_ist() + timedelta(days=7)),
        },
    )
    assert res.status_code == 201, res.text
    quote = res.json()
    if accept:
        sent = await client.post(
            f"/api/admin/quotations/{quote['id']}/status",
            headers=headers,
            json={"status": "SENT"},
        )
        assert sent.status_code == 200, sent.text
        accepted = await client.post(
            f"/api/admin/quotations/{quote['id']}/status",
            headers=headers,
            json={"status": "ACCEPTED"},
        )
        assert accepted.status_code == 200, accepted.text
        return accepted.json()
    return quote


@pytest.mark.asyncio
async def test_gate2_quote_to_booking_locks_price_and_blocks_double_conversion(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    trip, batch = await _seed_trip_and_batch(db_session, total_seats=220, price_inr=3000)
    _, ops = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)

    quote = await _create_and_accept_quote(
        client,
        db_session,
        ops,
        trip_id=trip.id,
        batch_id=batch.id,
        seat_count=220,
        qty=220,
        unit_amount_inr=3000,
    )
    assert quote["totalInr"] == 660000
    assert quote["bookingId"] is None

    # Quotation alone consumes zero seats.
    await db_session.refresh(batch)
    assert batch.booked_seats == 0
    assert batch.reserved_seats == 0

    convert_payload = {
        "batchId": str(batch.id),
        "bookingSource": "WHATSAPP",
        "seatCount": 220,
        "leadName": "Faculty Coordinator",
        "leadPhone": "+919845000123",
        "amountPaidInr": 100000,
        "paymentMethod": "BANK_TRANSFER",
        "quotationId": quote["id"],
    }
    booked_res = await client.post(
        "/api/admin/bookings/offline", json=convert_payload, headers=ops
    )
    assert booked_res.status_code == 201, booked_res.text
    booking = booked_res.json()
    assert booking["totalAmountInr"] == 660000
    assert booking["amountPaidInr"] == 100000
    assert booking["balanceDueInr"] == 560000
    assert booking["quotationId"] == quote["id"]
    assert booking["quotationReference"] == quote["reference"]

    await db_session.refresh(batch)
    assert batch.booked_seats == 220

    # Quotation response now links to the active booking.
    q_after = (await client.get(f"/api/admin/quotations/{quote['id']}", headers=ops)).json()
    assert q_after["bookingId"] == booking["id"]
    assert q_after["bookingReference"] == booking["publicReference"]

    # 221st desk seat without override -> 409.
    extra = await client.post(
        "/api/admin/bookings/offline",
        headers=ops,
        json={
            "batchId": str(batch.id),
            "bookingSource": "PHONE",
            "seatCount": 1,
            "leadName": "Walk In",
            "leadPhone": "+919845000999",
            "packageId": "pkg-base",
            "amountPaidInr": 0,
        },
    )
    assert extra.status_code == 409

    # Price change afterwards does not alter the booking.
    trip.base_price_inr = 3500
    batch.price_inr = 3500
    await db_session.commit()
    booking_row = await db_session.get(Booking, uuid.UUID(booking["id"]))
    assert booking_row is not None
    assert booking_row.total_amount_inr == 660000

    # Second conversion of the same quote -> 409 (even if batch had room).
    batch.total_seats = 450
    batch.status = "OPEN"
    await db_session.commit()
    second = await client.post(
        "/api/admin/bookings/offline", json=convert_payload, headers=ops
    )
    assert second.status_code == 409
    assert booking["publicReference"] in second.text


@pytest.mark.asyncio
async def test_complimentary_seats_non_quote_and_quote_and_pdf_snapshot(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    trip, batch = await _seed_trip_and_batch(db_session, total_seats=450, price_inr=3000)
    _, ops = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)

    # Non-quote desk booking: 220 seats, 10 complimentary -> 210 * 3000 = 630000.
    non_quote = await client.post(
        "/api/admin/bookings/offline",
        headers=ops,
        json={
            "batchId": str(batch.id),
            "bookingSource": "WHATSAPP",
            "seatCount": 220,
            "complimentarySeats": 10,
            "leadName": "Direct College",
            "leadPhone": "+919845000111",
            "packageId": "pkg-base",
            "amountPaidInr": 0,
        },
    )
    assert non_quote.status_code == 201, non_quote.text
    assert non_quote.json()["totalAmountInr"] == 630000
    assert non_quote.json()["complimentarySeats"] == 10
    await db_session.refresh(batch)
    assert batch.booked_seats == 220

    # Quote with items qty 210 x 3000 and complimentary_seats 10 -> booking total 630000.
    quote = await _create_and_accept_quote(
        client,
        db_session,
        ops,
        trip_id=trip.id,
        batch_id=batch.id,
        seat_count=220,
        complimentary_seats=10,
        qty=210,
        unit_amount_inr=3000,
    )
    assert quote["complimentarySeats"] == 10
    q_model = await db_session.get(Quotation, uuid.UUID(quote["id"]))
    assert q_model is not None
    assert chargeable_seats(q_model) == 210

    version = await db_session.scalar(select(QuotationVersion))
    assert version is not None
    doc = QuotationDocument.model_validate(version.document)
    assert doc.complimentary_seats == 10
    html = renderer.render_quotation_html(quotation_view(doc))
    assert "220 (10 complimentary)" in html
    assert "220 travellers (10 complimentary)" in html

    booked_quote = await client.post(
        "/api/admin/bookings/offline",
        headers=ops,
        json={
            "batchId": str(batch.id),
            "bookingSource": "WHATSAPP",
            "seatCount": 220,
            "complimentarySeats": 10,
            "leadName": "Quoted College",
            "leadPhone": "+919845000222",
            "amountPaidInr": 50000,
            "quotationId": quote["id"],
        },
    )
    assert booked_quote.status_code == 201, booked_quote.text
    assert booked_quote.json()["totalAmountInr"] == 630000
    assert booked_quote.json()["complimentarySeats"] == 10
    await db_session.refresh(batch)
    assert batch.booked_seats == 440


@pytest.mark.asyncio
async def test_quote_validation_guards_and_complimentary_bounds(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    trip, batch = await _seed_trip_and_batch(db_session, total_seats=50, price_inr=3000)
    other_batch = Batch(
        trip_id=trip.id,
        batch_code="OFF-102",
        start_date=today_ist() + timedelta(days=30),
        end_date=today_ist() + timedelta(days=32),
        price_inr=3000,
        total_seats=50,
        status="OPEN",
        is_published=True,
    )
    db_session.add(other_batch)
    await db_session.commit()
    _, ops = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)

    # complimentary_seats >= seat_count -> 422 (both quote and offline booking).
    bad_q = await client.post(
        "/api/admin/quotations",
        headers=ops,
        json={
            "customerName": "Bad Comp",
            "tripId": str(trip.id),
            "seatCount": 5,
            "complimentarySeats": 5,
            "items": [{"label": "Trek", "quantity": 5, "unitAmountInr": 1000}],
            "validUntil": str(today_ist() + timedelta(days=5)),
        },
    )
    assert bad_q.status_code == 422

    bad_b = await client.post(
        "/api/admin/bookings/offline",
        headers=ops,
        json={
            "batchId": str(batch.id),
            "seatCount": 5,
            "complimentarySeats": 5,
            "leadName": "Bad Comp",
            "leadPhone": "+919845000333",
            "packageId": "pkg-base",
            "amountPaidInr": 0,
        },
    )
    assert bad_b.status_code == 422

    # Not accepted -> 409.
    draft_q = await _create_and_accept_quote(
        client,
        db_session,
        ops,
        trip_id=trip.id,
        batch_id=batch.id,
        seat_count=10,
        qty=10,
        unit_amount_inr=3000,
        accept=False,
    )
    res_draft = await client.post(
        "/api/admin/bookings/offline",
        headers=ops,
        json={
            "batchId": str(batch.id),
            "seatCount": 10,
            "leadName": "Draft Group",
            "leadPhone": "+919845000444",
            "amountPaidInr": 0,
            "quotationId": draft_q["id"],
        },
    )
    assert res_draft.status_code == 409
    assert "accepted" in res_draft.text.lower()

    accepted_q = await _create_and_accept_quote(
        client,
        db_session,
        ops,
        trip_id=trip.id,
        batch_id=batch.id,
        seat_count=10,
        qty=10,
        unit_amount_inr=3000,
    )
    base = {
        "batchId": str(batch.id),
        "seatCount": 10,
        "leadName": "Accepted Group",
        "leadPhone": "+919845000555",
        "amountPaidInr": 0,
        "quotationId": accepted_q["id"],
    }

    # Wrong batch -> 409.
    assert (
        await client.post(
            "/api/admin/bookings/offline",
            headers=ops,
            json={**base, "batchId": str(other_batch.id)},
        )
    ).status_code == 409

    # Seat mismatch -> 409.
    assert (
        await client.post(
            "/api/admin/bookings/offline",
            headers=ops,
            json={**base, "seatCount": 9},
        )
    ).status_code == 409

    # Package / discount with quote -> 422.
    assert (
        await client.post(
            "/api/admin/bookings/offline",
            headers=ops,
            json={**base, "packageId": "pkg-base"},
        )
    ).status_code == 422
    assert (
        await client.post(
            "/api/admin/bookings/offline",
            headers=ops,
            json={**base, "manualDiscountInr": 100},
        )
    ).status_code == 422


@pytest.mark.asyncio
async def test_cancelled_quote_booking_allows_reconversion(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    trip, batch = await _seed_trip_and_batch(db_session, total_seats=20, price_inr=3000)
    _, ops = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)

    quote = await _create_and_accept_quote(
        client,
        db_session,
        ops,
        trip_id=trip.id,
        batch_id=batch.id,
        seat_count=10,
        qty=10,
        unit_amount_inr=3000,
    )
    payload = {
        "batchId": str(batch.id),
        "seatCount": 10,
        "leadName": "Group One",
        "leadPhone": "+919845000666",
        "amountPaidInr": 0,
        "quotationId": quote["id"],
    }
    first_res = await client.post("/api/admin/bookings/offline", headers=ops, json=payload)
    assert first_res.status_code == 201, first_res.text
    first = first_res.json()

    cancel = await client.patch(
        f"/api/admin/bookings/{first['id']}/status",
        headers=ops,
        json={"status": "CANCELLED", "reason": "Dates changed"},
    )
    assert cancel.status_code == 200

    # Quote can now be booked again; old cancelled booking loses quotation_id.
    second_res = await client.post("/api/admin/bookings/offline", headers=ops, json=payload)
    assert second_res.status_code == 201, second_res.text
    second = second_res.json()
    assert second["id"] != first["id"]
    assert second["quotationId"] == quote["id"]

    old_booking = await db_session.get(Booking, uuid.UUID(first["id"]))
    assert old_booking is not None
    assert old_booking.quotation_id is None
