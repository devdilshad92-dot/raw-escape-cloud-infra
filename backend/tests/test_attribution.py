"""Enquiry → quotation → booking → verified money, by first-contact channel."""

import uuid
from datetime import UTC, datetime, timedelta
from io import BytesIO
from typing import Any

import openpyxl
import pytest
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.clock import today_ist
from app.models import (
    AdminRoleSlug,
    BrochureDownloadDaily,
    BrochureShareLink,
    EnquiryLead,
    Payment,
    Quotation,
    QuotationEvent,
    Refund,
)
from tests.test_booking_actions import _seed_booking
from tests.test_offline_bookings_and_exports import _seed_trip_and_batch
from tests.test_rbac_team import _make_admin

URL = "/api/admin/analytics"


def _lead(channel: str, phone: str, *, days_ago: int = 1) -> EnquiryLead:
    return EnquiryLead(
        full_name="Test Person",
        phone=phone,
        source_channel=channel,
        lead_score="WARM",
        status="NEW",
        created_at=datetime.now(UTC) - timedelta(days=days_ago),
    )


def _quote(trip: Any, lead: EnquiryLead, status: str) -> Quotation:
    return Quotation(
        reference=f"Q-{uuid.uuid4().hex[:8]}",
        lead_id=lead.id,
        customer_name="Test Person",
        trip_id=trip.id,
        seat_count=2,
        total_inr=6000,
        valid_until=today_ist() + timedelta(days=5),
        status=status,
        sent_at=datetime.now(UTC) if status != "DRAFT" else None,
    )


def _payment(booking: Any, paise: int, status: str = "CAPTURED") -> Payment:
    return Payment(
        booking_id=booking.id,
        provider_order_id=f"order_{uuid.uuid4().hex}",
        amount_paise=paise,
        status=status,
        captured_at=datetime.now(UTC) if status == "CAPTURED" else None,
    )


async def _seed(db: AsyncSession) -> None:
    trip, batch = await _seed_trip_and_batch(db)
    batch.total_seats = 60
    insta, insta_again, draft_only, old = (
        _lead("INSTAGRAM", "+919800000001"),
        _lead("INSTAGRAM", "+919800000001", days_ago=3),
        _lead("WHATSAPP", "+919800000002"),
        _lead("ENQUIRE_LINK", "+919800000003", days_ago=120),
    )
    db.add_all([insta, insta_again, draft_only, old])
    await db.flush()
    accepted = _quote(trip, insta, "ACCEPTED")
    db.add_all([accepted, _quote(trip, insta, "SENT"), _quote(trip, draft_only, "DRAFT")])
    await db.flush()
    for _ in range(3):
        db.add(
            QuotationEvent(
                quotation_id=accepted.id, revision=1, kind="OPENED", created_at=datetime.now(UTC)
            )
        )
    # Booked from the quotation only; a second booking must not count the enquiry twice.
    from_quote = await _seed_booking(db, batch)
    from_quote.quotation_id = accepted.id
    second = await _seed_booking(db, batch)
    second.enquiry_lead_id = insta.id
    paid = _payment(from_quote, 600000)
    db.add_all([paid, _payment(second, 100000), _payment(second, 500000, "FAILED")])
    # Made 120 days after the enquiry: outside the window.
    late = await _seed_booking(db, batch)
    late.enquiry_lead_id = old.id
    db.add(_payment(late, 999900))
    unknown = await _seed_booking(db, batch)
    db.add(_payment(unknown, 300000))
    abandoned = await _seed_booking(db, batch, status="EXPIRED")
    abandoned.enquiry_lead_id = draft_only.id
    await db.flush()
    db.add(
        Refund(
            booking_id=from_quote.id,
            payment_id=paid.id,
            amount_paise=50000,
            status="PROCESSED",
            idempotency_key=uuid.uuid4().hex,
        )
    )
    for opens in (3, 1, 0):
        db.add(
            BrochureShareLink(
                trip_id=trip.id,
                lead_id=insta.id if opens else draft_only.id,
                trip_title="T",
                token_hash=uuid.uuid4().hex,
                expires_at=datetime.now(UTC),
                filename="b.pdf",
                pdf_size_bytes=1,
                open_count=opens,
            )
        )
    db.add(
        BrochureDownloadDaily(
            day=today_ist(),
            trip_id=trip.id,
            edition="TRIP_DESIGN",
            source="direct",
            download_count=7,
        )
    )
    await db.commit()


@pytest.mark.asyncio
async def test_funnel_counts_each_enquiry_once_and_uses_verified_money(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    await _seed(db_session)
    _, finance = await _make_admin(db_session, AdminRoleSlug.FINANCE_MANAGER)
    params = {"from": str(today_ist() - timedelta(days=150)), "to": str(today_ist())}
    body = (await client.get(URL, params=params, headers=finance)).json()["attribution"]
    rows = {row["source"]: row for row in body["rows"]}
    assert rows["INSTAGRAM"] == {
        "source": "INSTAGRAM",
        "enquiries": 2,
        "people": 1,
        "brochureOpened": 1,
        "quoted": 1,
        "quoteOpened": 1,
        "quoteAccepted": 1,
        "booked": 1,
        "seats": 4,
        "netCollectionsPaise": 650000,
    }
    assert (rows["WHATSAPP"]["quoted"], rows["WHATSAPP"]["booked"]) == (0, 0)
    assert (rows["ENQUIRE_LINK"]["booked"], rows["ENQUIRE_LINK"]["netCollectionsPaise"]) == (0, 0)
    assert body["windowDays"] == 90
    assert (body["unknownBookings"], body["unknownNetCollectionsPaise"]) == (1, 300000)
    assert body["brochureDownloads"] == 7

    xlsx = await client.get(f"{URL}/export.xlsx", params=params, headers=finance)
    sheet = openpyxl.load_workbook(BytesIO(xlsx.content))["Enquiry to revenue"]
    values = list(sheet.iter_rows(values_only=True))
    assert values[1][:3] == ("INSTAGRAM", 2, 1) and values[1][9] == 6500


@pytest.mark.asyncio
async def test_operations_sees_the_funnel_without_money(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    await _seed(db_session)
    _, ops = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)
    body = (await client.get(URL, headers=ops)).json()["attribution"]
    assert body["unknownNetCollectionsPaise"] is None
    assert {row["netCollectionsPaise"] for row in body["rows"]} == {None}
    assert body["rows"][0]["source"] == "INSTAGRAM"
    _, leader = await _make_admin(db_session, AdminRoleSlug.TREK_LEADER)
    assert (await client.get(URL, headers=leader)).status_code == 403
