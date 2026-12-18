"""Tests for customer linking, search, profile lifetime value, tags, and safe merging."""

import uuid
from datetime import timedelta

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.clock import today_ist
from app.models import (
    AdminRoleSlug,
    AuditLog,
    Booking,
    BookingStatus,
    Customer,
    EnquiryLead,
    LeadScore,
    LeadSourceChannel,
    LeadStatus,
    Payment,
    Quotation,
    QuotationStatus,
    Refund,
)
from tests.test_offline_bookings_and_exports import _seed_trip_and_batch
from tests.test_rbac_team import _make_admin


@pytest.mark.asyncio
async def test_customers_rbac(client: AsyncClient, db_session: AsyncSession) -> None:
    _, ops_headers = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)
    _, super_headers = await _make_admin(db_session, AdminRoleSlug.SUPER_ADMIN)
    _, finance_headers = await _make_admin(db_session, AdminRoleSlug.FINANCE_MANAGER)
    _, content_headers = await _make_admin(db_session, AdminRoleSlug.CONTENT_MANAGER)
    _, leader_headers = await _make_admin(db_session, AdminRoleSlug.TREK_LEADER)

    for headers in (ops_headers, super_headers):
        res = await client.post("/api/admin/customers/search", json={}, headers=headers)
        assert res.status_code == 200
        tags = await client.get("/api/admin/customers/tags", headers=headers)
        assert tags.status_code == 200

    for headers in (finance_headers, content_headers, leader_headers):
        res = await client.post("/api/admin/customers/search", json={}, headers=headers)
        assert res.status_code == 403
        tags = await client.get("/api/admin/customers/tags", headers=headers)
        assert tags.status_code == 403


@pytest.mark.asyncio
async def test_booking_linking_online_offline_repeat_and_unusable_phone(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    trip, batch = await _seed_trip_and_batch(db_session, total_seats=20)
    trip.packages = []
    batch.start_date = today_ist() + timedelta(days=15)
    batch.end_date = today_ist() + timedelta(days=17)
    await db_session.commit()

    _, ops_headers = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)

    # Seed an open lead matching the phone.
    lead = EnquiryLead(
        full_name="Asha Menon",
        phone="+919845011223",
        interested_trip_slug=trip.slug,
        source_channel=LeadSourceChannel.WEBSITE_POPUP.value,
        lead_score=LeadScore.WARM.value,
        status=LeadStatus.NEW.value,
    )
    db_session.add(lead)
    await db_session.commit()

    # 1. Online reservation links customer & converts lead with customer_id.
    online_res = await client.post(
        "/api/public/bookings",
        json={
            "batchId": str(batch.id),
            "seatCount": 1,
            "leadName": "Asha Menon",
            "leadEmail": "asha@example.com",
            "leadPhone": "98450 11223",
            "whatsappOptIn": True,
        },
    )
    assert online_res.status_code == 201, online_res.text
    online_booking = await db_session.scalar(
        select(Booking).where(Booking.public_reference == online_res.json()["publicReference"])
    )
    assert online_booking is not None
    assert online_booking.customer_id is not None
    await db_session.refresh(lead)
    assert lead.status == LeadStatus.CONVERTED.value
    assert lead.customer_id == online_booking.customer_id

    customer = await db_session.get(Customer, online_booking.customer_id)
    assert customer is not None
    assert customer.phone == "+919845011223"
    assert customer.marketing_consent is False

    # 2. Desk/offline booking with same phone in another format links to the same customer.
    offline_res = await client.post(
        "/api/admin/bookings/offline",
        json={
            "batchId": str(batch.id),
            "seatCount": 1,
            "leadName": "Asha M.",
            "leadEmail": "asha@example.com",
            "leadPhone": "098450-11223",
            "bookingSource": "WHATSAPP",
            "amountPaidInr": 0,
            "paymentMethod": "UPI_DIRECT",
        },
        headers=ops_headers,
    )
    assert offline_res.status_code == 201, offline_res.text
    offline_booking = await db_session.scalar(
        select(Booking).where(Booking.public_reference == offline_res.json()["publicReference"])
    )
    assert offline_booking is not None
    assert offline_booking.customer_id == online_booking.customer_id

    # 3. Booking with an unusable phone succeeds with customer_id = None.
    bad_phone_res = await client.post(
        "/api/public/bookings",
        json={
            "batchId": str(batch.id),
            "seatCount": 1,
            "leadName": "No Phone",
            "leadEmail": "nophone@example.com",
            "leadPhone": "1234567",
        },
    )
    assert bad_phone_res.status_code == 201, bad_phone_res.text
    bad_booking = await db_session.scalar(
        select(Booking).where(Booking.public_reference == bad_phone_res.json()["publicReference"])
    )
    assert bad_booking is not None
    assert bad_booking.customer_id is None


@pytest.mark.asyncio
async def test_customer_search_detail_ltv_patch_and_merge(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    trip, batch = await _seed_trip_and_batch(db_session, total_seats=20)
    trip.packages = []
    batch.start_date = today_ist() + timedelta(days=10)
    batch.end_date = today_ist() + timedelta(days=12)
    _, ops_headers = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)

    c1 = Customer(
        phone="+919800001001",
        full_name="Karthik Nair",
        email="karthik@example.com",
        tags=["VIP"],
        notes="Prefers window seat.",
        marketing_consent=True,
    )
    c2 = Customer(
        phone="+919800001002",
        full_name="karthik  nair",
        email="KARTHIK@example.com",
        tags=["vip", "Goa"],
        notes="Vegetarian meals.",
        marketing_consent=False,
    )
    db_session.add_all([c1, c2])
    await db_session.flush()

    b1 = Booking(
        public_reference=f"RE-{uuid.uuid4().hex[:8].upper()}",
        batch_id=batch.id,
        status=BookingStatus.CONFIRMED.value,
        seat_count=2,
        unit_price_inr=3000,
        subtotal_inr=6000,
        total_amount_inr=6000,
        upfront_amount_inr=6000,
        balance_due_inr=0,
        lead_name="Karthik Nair",
        lead_email="karthik@example.com",
        lead_phone=c1.phone,
        customer_id=c1.id,
    )
    b2 = Booking(
        public_reference=f"RE-{uuid.uuid4().hex[:8].upper()}",
        batch_id=batch.id,
        status=BookingStatus.COMPLETED.value,
        seat_count=1,
        unit_price_inr=4000,
        subtotal_inr=4000,
        total_amount_inr=4000,
        upfront_amount_inr=3000,
        balance_due_inr=1000,
        lead_name="Karthik Nair",
        lead_email="karthik@example.com",
        lead_phone=c2.phone,
        customer_id=c2.id,
    )
    lead2 = EnquiryLead(
        full_name="Karthik Nair",
        phone=c2.phone,
        interested_trip_slug=trip.slug,
        source_channel=LeadSourceChannel.WHATSAPP.value,
        lead_score=LeadScore.HOT.value,
        status=LeadStatus.CONTACTED.value,
        customer_id=c2.id,
    )
    quote2 = Quotation(
        reference=f"QT-{uuid.uuid4().hex[:8].upper()}",
        customer_id=c2.id,
        customer_name="Karthik Nair",
        customer_phone=c2.phone,
        trip_id=trip.id,
        batch_id=batch.id,
        seat_count=2,
        items=[{"label": "Trek fee", "quantity": 2, "unitAmountInr": 3000}],
        discount_inr=0,
        total_inr=6000,
        valid_until=today_ist() + timedelta(days=7),
        status=QuotationStatus.DRAFT.value,
    )
    db_session.add_all([b1, b2, lead2, quote2])
    await db_session.flush()

    # Payments & refunds: captured 500000 paise (5000 INR), refunded 120000 paise (1200 INR)
    # -> net LTV = 380000 paise (3800 INR), NOT booking totals (10000 INR).
    p1 = Payment(
        booking_id=b1.id,
        provider="razorpay",
        provider_order_id=f"ord_{uuid.uuid4().hex[:10]}",
        amount_paise=500000,
        currency="INR",
        status="CAPTURED",
    )
    p_unpaid = Payment(
        booking_id=b2.id,
        provider="razorpay",
        provider_order_id=f"ord_{uuid.uuid4().hex[:10]}",
        amount_paise=400000,
        currency="INR",
        status="CREATED",
    )
    db_session.add_all([p1, p_unpaid])
    await db_session.flush()
    db_session.add(
        Refund(
            booking_id=b1.id,
            payment_id=p1.id,
            amount_paise=120000,
            status="PROCESSED",
            reason="Partial adjustment",
        )
    )
    await db_session.commit()

    # Search by phone digits and escaped LIKE wildcards.
    res = await client.post(
        "/api/admin/customers/search",
        json={"query": "9800 001001"},
        headers=ops_headers,
    )
    assert res.status_code == 200
    body = res.json()
    assert body["total"] == 1
    assert body["items"][0]["id"] == str(c1.id)
    assert body["items"][0]["bookingsCount"] == 1

    # Wildcard % should not match everything.
    wild = await client.post(
        "/api/admin/customers/search",
        json={"query": "%"},
        headers=ops_headers,
    )
    assert wild.status_code == 200
    assert wild.json()["total"] == 0

    # Merge candidates finds c2.
    cand_res = await client.get(
        f"/api/admin/customers/{c1.id}/merge-candidates", headers=ops_headers
    )
    assert cand_res.status_code == 200
    assert [c["id"] for c in cand_res.json()] == [str(c2.id)]

    # Self-merge returns 409.
    self_merge = await client.post(
        f"/api/admin/customers/{c1.id}/merge",
        json={"duplicateId": str(c1.id), "reason": "self"},
        headers=ops_headers,
    )
    assert self_merge.status_code == 409

    # Valid merge moves bookings, leads, quotes; unions tags; appends notes; ANDs consent.
    merge_res = await client.post(
        f"/api/admin/customers/{c1.id}/merge",
        json={"duplicateId": str(c2.id), "reason": "Duplicate profile"},
        headers=ops_headers,
    )
    assert merge_res.status_code == 200
    merged = merge_res.json()
    assert merged["bookingsMoved"] == 1
    assert merged["leadsMoved"] == 1
    assert merged["quotationsMoved"] == 1
    assert merged["marketingConsent"] is False
    assert merged["tags"] == ["VIP", "Goa"]

    # Already-merged row returns 409.
    again = await client.post(
        f"/api/admin/customers/{c1.id}/merge",
        json={"duplicateId": str(c2.id), "reason": "retry"},
        headers=ops_headers,
    )
    assert again.status_code == 409

    # Duplicate is hidden from search and retains its phone.
    search_after = await client.post(
        "/api/admin/customers/search", json={"query": "Karthik"}, headers=ops_headers
    )
    assert search_after.json()["total"] == 1
    assert search_after.json()["items"][0]["bookingsCount"] == 2
    assert search_after.json()["items"][0]["tripsCompleted"] == 1
    assert search_after.json()["items"][0]["outstandingBalanceInr"] == 1000

    await db_session.refresh(c2)
    assert c2.phone == "+919800001002"
    assert c2.merged_into_id == c1.id

    # Detail LTV uses captured minus refunded payments, not booking totals.
    detail_res = await client.get(f"/api/admin/customers/{c1.id}", headers=ops_headers)
    assert detail_res.status_code == 200
    detail = detail_res.json()
    assert detail["lifetimeCapturedPaise"] == 500000
    assert detail["lifetimeRefundedPaise"] == 120000
    assert detail["lifetimeNetPaise"] == 380000
    assert "Prefers window seat." in detail["notes"]
    assert "Vegetarian meals." in detail["notes"]
    assert len(detail["bookings"]) == 2
    assert len(detail["leads"]) == 1
    assert len(detail["quotations"]) == 1
    assert "idPhotoObjectKey" not in str(detail["bookings"])
    assert "medicalNotes" not in str(detail["bookings"])

    # Later booking with the duplicate's phone follows merged_into_id to the survivor.
    new_booking_res = await client.post(
        "/api/public/bookings",
        json={
            "batchId": str(batch.id),
            "seatCount": 1,
            "leadName": "Karthik",
            "leadEmail": "karthik@example.com",
            "leadPhone": "+919800001002",
        },
    )
    assert new_booking_res.status_code == 201
    new_booking = await db_session.scalar(
        select(Booking).where(Booking.public_reference == new_booking_res.json()["publicReference"])
    )
    assert new_booking is not None
    assert new_booking.customer_id == c1.id

    # PATCH updates tags & marketingConsent stamp; phone is not editable.
    patch_res = await client.patch(
        f"/api/admin/customers/{c1.id}",
        json={
            "tags": ["VIP", "vip", "Repeat"],
            "marketingConsent": True,
            "phone": "+919999999999",
        },
        headers=ops_headers,
    )
    assert patch_res.status_code == 200
    patched = patch_res.json()
    assert patched["phone"] == "+919800001001"
    assert patched["tags"] == ["VIP", "Repeat"]
    assert patched["marketingConsent"] is True
    assert patched["marketingConsentSource"] == "ADMIN"
    assert patched["marketingConsentAt"] is not None

    # Tags endpoint returns distinct tags.
    tags_res = await client.get("/api/admin/customers/tags", headers=ops_headers)
    assert tags_res.status_code == 200
    assert "VIP" in tags_res.json()
    assert "Repeat" in tags_res.json()

    # Audit log has no PII (no name, phone, email, or notes).
    audits = list(
        (
            await db_session.scalars(
                select(AuditLog).where(AuditLog.resource_type == "customer")
            )
        ).all()
    )
    assert audits
    for audit in audits:
        blob = str(audit.details)
        assert "Karthik" not in blob
        assert "9800001001" not in blob
        assert "karthik@example.com" not in blob
        assert "window seat" not in blob


@pytest.mark.asyncio
async def test_merge_keeps_old_numbers_enquiries_and_flattens_chains(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _, ops_headers = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)
    a = Customer(phone="+919700000001", full_name="Anu A", tags=["കേരളം"])
    b = Customer(phone="+919700000002", full_name="Anu B", tags=[])
    c = Customer(phone="+919700000003", full_name="Anu C", tags=[], marketing_consent=True)
    db_session.add_all([a, b, c])
    # An open enquiry from the oldest number, never linked to a profile.
    db_session.add(
        EnquiryLead(
            full_name="Anu",
            phone="+919700000001",
            source_channel=LeadSourceChannel.WHATSAPP.value,
            lead_score=LeadScore.HOT.value,
            status=LeadStatus.NEW.value,
        )
    )
    await db_session.commit()
    a_id, b_id, c_id = a.id, b.id, c.id

    found = await client.post(
        "/api/admin/customers/search", json={"tag": "കേരളം"}, headers=ops_headers
    )
    assert [i["id"] for i in found.json()["items"]] == [str(a_id)]

    for survivor, duplicate in ((b_id, a_id), (c_id, b_id)):
        res = await client.post(
            f"/api/admin/customers/{survivor}/merge",
            json={"duplicateId": str(duplicate), "reason": "Same person"},
            headers=ops_headers,
        )
        assert res.status_code == 200

    await db_session.refresh(a)
    await db_session.refresh(c)
    assert a.merged_into_id == c_id
    assert c.marketing_consent is False
    assert c.marketing_consent_source == "MERGE"
    detail = (await client.get(f"/api/admin/customers/{c_id}", headers=ops_headers)).json()
    assert len(detail["leads"]) == 1
    audit = await db_session.scalar(select(AuditLog).where(AuditLog.action == "customer.merged"))
    assert audit is not None and audit.details["reason"] == "Same person"
