"""Tests for quotations CRUD, server-computed totals, transitions, expiry, and PDF escaping."""

import uuid
from datetime import timedelta

import pytest
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.clock import today_ist
from app.models import (
    AdminRoleSlug,
    EnquiryLead,
    LeadScore,
    LeadSourceChannel,
    LeadStatus,
    Quotation,
    SiteSettings,
)
from tests.test_offline_bookings_and_exports import _seed_trip_and_batch
from tests.test_rbac_team import _make_admin


@pytest.mark.asyncio
async def test_quotations_rbac_totals_transitions_expiry_and_pdf(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    trip, batch = await _seed_trip_and_batch(db_session, total_seats=10)
    batch.start_date = today_ist() + timedelta(days=12)
    batch.end_date = today_ist() + timedelta(days=14)
    db_session.add(
        SiteSettings(
            site_title="Raw Escape Tours",
            contact_email="hello@rawescape.in",
            contact_phone="+919999988888",
            brochure_cancellation_policy={"intro": "Refund rules apply.", "items": ["50% back."]},
        )
    )
    lead = EnquiryLead(
        full_name="Meera <script>alert(1)</script>",
        phone="+919833300001",
        interested_trip_slug=trip.slug,
        source_channel=LeadSourceChannel.WHATSAPP.value,
        lead_score=LeadScore.HOT.value,
        status=LeadStatus.QUALIFIED.value,
    )
    db_session.add(lead)
    await db_session.commit()

    _, ops_headers = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)
    _, finance_headers = await _make_admin(db_session, AdminRoleSlug.FINANCE_MANAGER)
    _, leader_headers = await _make_admin(db_session, AdminRoleSlug.TREK_LEADER)

    # Role guard: only ops (and super_admin).
    for headers in (finance_headers, leader_headers):
        assert (await client.get("/api/admin/quotations", headers=headers)).status_code == 403

    # Negative total rejected with 422.
    neg_res = await client.post(
        "/api/admin/quotations",
        json={
            "customerName": "Meera",
            "tripId": str(trip.id),
            "seatCount": 2,
            "items": [{"label": "Trek fee", "quantity": 2, "unitAmountInr": 1000}],
            "discountInr": 5000,
            "validUntil": str(today_ist() + timedelta(days=5)),
        },
        headers=ops_headers,
    )
    assert neg_res.status_code == 422

    # Create quotation; client-supplied totalInr is ignored.
    create_res = await client.post(
        "/api/admin/quotations",
        json={
            "leadId": str(lead.id),
            "customerName": "Meera <script>alert(1)</script>",
            "customerPhone": "98333 00001",
            "tripId": str(trip.id),
            "batchId": str(batch.id),
            "seatCount": 2,
            "items": [
                {"label": "Trek <package>", "quantity": 2, "unitAmountInr": 3500},
                {"label": "Gear rental", "quantity": 1, "unitAmountInr": 500},
            ],
            "discountInr": 500,
            "totalInr": 1,
            "validUntil": str(today_ist() + timedelta(days=5)),
            "note": "<b>Special note</b>",
        },
        headers=ops_headers,
    )
    assert create_res.status_code == 201, create_res.text
    quote = create_res.json()
    assert quote["reference"].startswith("QT-")
    assert len(quote["reference"]) == 11
    assert quote["totalInr"] == 7000
    assert quote["status"] == "DRAFT"
    assert quote["expired"] is False

    quote_id = quote["id"]

    # Patch works while DRAFT and recomputes total.
    patch_res = await client.patch(
        f"/api/admin/quotations/{quote_id}",
        json={"discountInr": 1000},
        headers=ops_headers,
    )
    assert patch_res.status_code == 200
    assert patch_res.json()["totalInr"] == 6500

    # Quote reserves no seats.
    await db_session.refresh(batch)
    assert batch.reserved_seats == 0
    assert batch.booked_seats == 0

    # PDF renders safely as application/pdf.
    pdf_res = await client.get(
        f"/api/admin/quotations/{quote_id}/quotation.pdf", headers=ops_headers
    )
    assert pdf_res.status_code == 200
    assert pdf_res.headers["content-type"] == "application/pdf"
    assert pdf_res.content.startswith(b"%PDF")

    # Cannot jump directly from DRAFT to ACCEPTED.
    bad_jump = await client.post(
        f"/api/admin/quotations/{quote_id}/status",
        json={"status": "ACCEPTED"},
        headers=ops_headers,
    )
    assert bad_jump.status_code == 409

    # Sending moves linked lead from QUALIFIED to QUOTED.
    send_res = await client.post(
        f"/api/admin/quotations/{quote_id}/status",
        json={"status": "SENT"},
        headers=ops_headers,
    )
    assert send_res.status_code == 200
    assert send_res.json()["status"] == "SENT"
    assert send_res.json()["sentAt"] is not None
    await db_session.refresh(lead)
    assert lead.status == LeadStatus.QUOTED.value

    # Cannot edit once SENT.
    edit_sent = await client.patch(
        f"/api/admin/quotations/{quote_id}",
        json={"discountInr": 0},
        headers=ops_headers,
    )
    assert edit_sent.status_code == 409

    # Expired SENT quotation cannot become ACCEPTED (409).
    expired_res = await client.post(
        "/api/admin/quotations",
        json={
            "customerName": "Late",
            "tripId": str(trip.id),
            "seatCount": 1,
            "items": [{"label": "Trek fee", "quantity": 1, "unitAmountInr": 3000}],
            "discountInr": 0,
            "validUntil": str(today_ist()),
        },
        headers=ops_headers,
    )
    assert expired_res.status_code == 201
    exp_id = expired_res.json()["id"]
    exp_sent = await client.post(
        f"/api/admin/quotations/{exp_id}/status",
        json={"status": "SENT"},
        headers=ops_headers,
    )
    assert exp_sent.status_code == 200
    assert exp_sent.json()["expired"] is False
    expiring = await db_session.get(Quotation, uuid.UUID(exp_id))
    assert expiring is not None
    expiring.valid_until = today_ist() - timedelta(days=1)
    await db_session.commit()
    shown = await client.get(f"/api/admin/quotations/{exp_id}", headers=ops_headers)
    assert shown.json()["expired"] is True

    accept_expired = await client.post(
        f"/api/admin/quotations/{exp_id}/status",
        json={"status": "ACCEPTED"},
        headers=ops_headers,
    )
    assert accept_expired.status_code == 409

    # DECLINED is allowed on expired SENT quote.
    decline_expired = await client.post(
        f"/api/admin/quotations/{exp_id}/status",
        json={"status": "DECLINED"},
        headers=ops_headers,
    )
    assert decline_expired.status_code == 200
    assert decline_expired.json()["status"] == "DECLINED"

    # Valid SENT quote can become ACCEPTED.
    accept_ok = await client.post(
        f"/api/admin/quotations/{quote_id}/status",
        json={"status": "ACCEPTED"},
        headers=ops_headers,
    )
    assert accept_ok.status_code == 200
    assert accept_ok.json()["status"] == "ACCEPTED"


@pytest.mark.asyncio
async def test_expired_draft_cannot_be_sent_and_quoted_trip_cannot_be_deleted(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    trip, _batch = await _seed_trip_and_batch(db_session, total_seats=10)
    _, ops_headers = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)
    _, super_headers = await _make_admin(db_session, AdminRoleSlug.SUPER_ADMIN)
    created = await client.post(
        "/api/admin/quotations",
        json={
            "customerName": "Meera",
            "tripId": str(trip.id),
            "seatCount": 2,
            "items": [{"label": "Trek fee", "quantity": 2, "unitAmountInr": 75000}],
            "validUntil": str(today_ist() - timedelta(days=1)),
        },
        headers=ops_headers,
    )
    quote_id = created.json()["id"]
    sent = await client.post(
        f"/api/admin/quotations/{quote_id}/status", json={"status": "SENT"}, headers=ops_headers
    )
    assert sent.status_code == 409

    deleted = await client.delete(f"/api/admin/trips/{trip.id}", headers=super_headers)
    assert deleted.status_code == 409
    assert "Unpublish" in deleted.text
