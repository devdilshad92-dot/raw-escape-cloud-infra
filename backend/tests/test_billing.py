"""Comprehensive tests for Task 23: invoices, receipts, optional GST, RBAC, P&L, share links."""

import io
import re
import uuid
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from typing import Any
from unittest.mock import patch

import openpyxl
import pytest
from alembic.config import Config
from alembic.script import ScriptDirectory
from httpx import AsyncClient
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.clock import BUSINESS_TZ, today_ist
from app.models import (
    AdminRoleSlug,
    Batch,
    BillingDocument,
    Booking,
    BookingStatus,
    FinanceApprovalStatus,
    FinanceEntry,
    FinanceEntryKind,
    Payment,
    PaymentPurpose,
    Refund,
    SiteSettings,
    StaffCapability,
)
from app.services.billing import fy_label, fy_start_year_for
from app.services.billing_pdf import render_billing_document_html
from app.services.finance import get_batch_finance, get_finance_pnl
from tests.test_carousel_image_upload import _image_bytes
from tests.test_gst import make_test_gstin
from tests.test_offline_bookings_and_exports import _seed_trip_and_batch
from tests.test_rbac_team import _make_admin

UNREG_LINE = "Supplier not registered under GST. No GST has been charged."


def _assert_no_forbidden_gst_words(html_text: str, *, allowed_line: str = UNREG_LINE) -> None:
    no_style = re.sub(r"<style>.*?</style>", "", html_text, flags=re.DOTALL)
    scrubbed = no_style.replace(allowed_line, "")
    assert "tax invoice" not in scrubbed.lower()
    assert "exempt" not in scrubbed.lower()
    assert re.search(r"\b0%", scrubbed) is None
    for word in ("GST", "CGST", "SGST", "IGST", "UTGST", "GSTIN", "SAC"):
        assert re.search(word, scrubbed, flags=re.IGNORECASE) is None, f"Found forbidden '{word}'"


async def _ensure_site_settings(db: AsyncSession) -> SiteSettings:
    row = await db.scalar(select(SiteSettings).order_by(SiteSettings.id.asc()).limit(1))
    if row is None:
        row = SiteSettings(
            site_title="Raw Escape",
            contact_email="hello@rawescape.in",
            contact_phone="+919800000001",
            logo_url=None,
        )
        db.add(row)
        await db.commit()
        await db.refresh(row)
    return row


async def _make_booking_with_payment(
    db: AsyncSession,
    batch: Batch,
    *,
    seat_count: int = 2,
    unit_price_inr: int = 3000,
    subtotal_inr: int | None = None,
    group_discount_inr: int = 0,
    group_discount_percent: int | None = None,
    promo_code: str | None = None,
    promo_discount_inr: int = 0,
    referral_discount_inr: int = 0,
    manual_discount_inr: int = 0,
    manual_discount_reason: str | None = None,
    gear_addons: list[dict] | None = None,
    status: str = BookingStatus.CONFIRMED.value,
    lead_name: str = "Anjali Nair",
    lead_phone: str = "+919845001122",
    payment_paise: int | None = None,
    payment_purpose: str = PaymentPurpose.BOOKING.value,
    payment_provider: str = "razorpay",
    captured_at: datetime | None = None,
) -> tuple[Booking, Payment | None]:
    sub = subtotal_inr if subtotal_inr is not None else seat_count * unit_price_inr
    addons_list = gear_addons or []
    addons_total = sum(int(item["line_total_inr"]) for item in addons_list)
    total = (
        sub
        - group_discount_inr
        - promo_discount_inr
        - referral_discount_inr
        - manual_discount_inr
        + addons_total
    )
    booking = Booking(
        public_reference=f"RE-{uuid.uuid4().hex[:8].upper()}",
        batch_id=batch.id,
        status=status,
        seat_count=seat_count,
        unit_price_inr=unit_price_inr,
        subtotal_inr=sub,
        group_discount_inr=group_discount_inr,
        group_discount_percent=group_discount_percent,
        promo_code=promo_code,
        promo_discount_inr=promo_discount_inr,
        referral_discount_inr=referral_discount_inr,
        manual_discount_inr=manual_discount_inr,
        manual_discount_reason=manual_discount_reason,
        gear_addons=addons_list,
        addons_total_inr=addons_total,
        total_amount_inr=total,
        upfront_amount_inr=total,
        balance_due_inr=0,
        lead_name=lead_name,
        lead_email="anjali@example.com",
        lead_phone=lead_phone,
        package_name="Ex-Bengaluru",
        confirmed_at=datetime.now(UTC) if status == BookingStatus.CONFIRMED.value else None,
    )
    db.add(booking)
    await db.flush()
    payment: Payment | None = None
    if payment_paise is not None:
        payment = Payment(
            booking_id=booking.id,
            purpose=payment_purpose,
            provider=payment_provider,
            provider_order_id=f"ord_{uuid.uuid4().hex[:10]}",
            provider_payment_id=f"pay_{uuid.uuid4().hex[:10]}",
            amount_paise=payment_paise,
            status="CAPTURED",
            captured_at=captured_at or datetime.now(UTC),
        )
        db.add(payment)
        await db.flush()
    await db.commit()
    await db.refresh(booking)
    if payment:
        await db.refresh(payment)
    return booking, payment


def _gst_settings_payload(
    *,
    enabled: bool = True,
    state: str = "32",
    effective_date: date | None = None,
    pricing_method: str = "INCLUSIVE",
    rate_bps: int = 1800,
    confirmed: bool = True,
    note: str | None = "Confirmed by CA Ravi",
    invoice_prefix: str = "RE-INV",
    receipt_prefix: str = "RE-RCP",
) -> dict:
    return {
        "businessName": "Raw Escape Tours",
        "businessAddress": "Kozhikode, Kerala",
        "businessEmail": "billing@rawescape.in",
        "businessPhone": "+919900001111",
        "invoicePrefix": invoice_prefix,
        "receiptPrefix": receipt_prefix,
        "invoiceFooter": "Safe trails ahead.",
        "terms": "Standard cancellation rules apply.",
        "paymentInstructions": "Pay via UPI rawescape@okaxis",
        "gst": {
            "enabled": enabled,
            "legalName": "Raw Escape Tours LLP",
            "gstin": make_test_gstin(state),
            "registeredAddress": "MG Road, Kozhikode, Kerala 673001",
            "registrationState": state,
            "effectiveDate": (effective_date or today_ist()).isoformat(),
            "sacCode": "998551",
            "rateBps": rate_bps,
            "pricingMethod": pricing_method,
            "taxTreatmentConfirmed": confirmed,
            "taxTreatmentConfirmedNote": note if confirmed else None,
        },
    }


def _mock_pdf_capture(captured_html: list[str]):
    async def _fake_to_pdf(html_text: str) -> bytes:
        captured_html.append(html_text)
        return b"%PDF-1.4 mock"

    return patch("app.services.billing_pdf._to_pdf", side_effect=_fake_to_pdf)


def test_single_alembic_head() -> None:
    alembic_dir = Path(__file__).resolve().parents[1]
    cfg = Config(str(alembic_dir / "alembic.ini"))
    cfg.set_main_option("script_location", str(alembic_dir / "alembic"))
    heads = ScriptDirectory.from_config(cfg).get_heads()
    assert len(heads) == 1


def test_fy_boundaries() -> None:
    assert fy_start_year_for(date(2026, 7, 14)) == 2026
    assert fy_label(2026) == "2026-27"
    assert fy_start_year_for(date(2027, 1, 10)) == 2026
    assert fy_start_year_for(date(2027, 3, 31)) == 2026
    assert fy_start_year_for(date(2027, 4, 1)) == 2027
    assert fy_label(2027) == "2027-28"


@pytest.mark.asyncio
async def test_defaults_no_leak_and_standard_invoice_has_no_gst_text(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    await _ensure_site_settings(db_session)
    _trip, batch = await _seed_trip_and_batch(db_session)
    _, super_headers = await _make_admin(db_session, AdminRoleSlug.SUPER_ADMIN)
    _, ops_headers = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)

    # Defaults via super admin
    res = await client.get("/api/admin/billing/settings", headers=super_headers)
    assert res.status_code == 200
    cfg = res.json()
    assert cfg["invoicePrefix"] == "RE-INV"
    assert cfg["receiptPrefix"] == "RE-RCP"
    assert cfg["gst"]["enabled"] is False
    assert cfg["gst"]["rateBps"] is None
    assert cfg["gst"]["sacCode"] is None

    # Must not leak in public or CMS settings
    pub = await client.get("/api/public/settings")
    assert pub.status_code == 200
    assert "invoicingConfig" not in pub.json()
    assert "gst" not in pub.json()

    # Booking with gear, discounts, and partial payment
    booking, _ = await _make_booking_with_payment(
        db_session,
        batch,
        seat_count=2,
        unit_price_inr=3000,
        group_discount_inr=600,
        group_discount_percent=10,
        promo_code="TREK500",
        promo_discount_inr=500,
        referral_discount_inr=250,
        manual_discount_inr=150,
        manual_discount_reason="Goodwill",
        gear_addons=[
            {
                "item_id": "gear-pole",
                "name": "Trekking Poles",
                "mode": "RENT",
                "quantity": 2,
                "unit_price_inr": 200,
                "line_total_inr": 400,
            }
        ],
        payment_paise=200000,
    )
    # 6000 - 600 - 500 - 250 - 150 + 400 = 4900
    assert booking.total_amount_inr == 4900

    issued = await client.post(
        f"/api/admin/billing/bookings/{booking.id}/invoice",
        headers=ops_headers,
        json={},
    )
    assert issued.status_code == 201, issued.text
    doc = issued.json()
    assert doc["isGst"] is False
    assert doc["amountPaise"] == 490000
    fy = fy_start_year_for(today_ist())
    assert doc["number"] == f"RE-INV-{fy}-0001"

    # Retry returns 200 and same document, creates no Payment
    payment_count_before = await db_session.scalar(select(func.count(Payment.id)))
    retry = await client.post(
        f"/api/admin/billing/bookings/{booking.id}/invoice",
        headers=ops_headers,
        json={},
    )
    assert retry.status_code == 200
    assert retry.json()["id"] == doc["id"]
    assert await db_session.scalar(select(func.count(Payment.id))) == payment_count_before

    # Render PDF html and verify zero GST words except fixed line
    captured: list[str] = []
    with _mock_pdf_capture(captured):
        pdf_res = await client.get(
            f"/api/admin/billing/documents/{doc['id']}/pdf", headers=ops_headers
        )
    assert pdf_res.status_code == 200
    assert pdf_res.headers["cache-control"] == "private, no-store"
    html_text = captured[0]
    assert UNREG_LINE in html_text
    assert "<h1 class=\"doc-title\">Invoice</h1>" in html_text
    assert "TREK500" in html_text
    assert "Trekking Poles (Rent)" in html_text
    assert "₹4,900" in html_text
    assert "₹2,000" in html_text
    assert "₹2,900" in html_text
    _assert_no_forbidden_gst_words(html_text)


@pytest.mark.asyncio
async def test_receipts_advance_balance_full_gear_and_refund(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    await _ensure_site_settings(db_session)
    _trip, batch = await _seed_trip_and_batch(db_session)
    _, ops_headers = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)

    # Booking total 5000 (4000 trip + 1000 gear)
    booking, adv_pay = await _make_booking_with_payment(
        db_session,
        batch,
        seat_count=1,
        unit_price_inr=4000,
        gear_addons=[
            {
                "item_id": "g1",
                "name": "Jacket",
                "mode": "BUY",
                "quantity": 1,
                "unit_price_inr": 1000,
                "line_total_inr": 1000,
            }
        ],
        payment_paise=150000,
        captured_at=datetime(2026, 7, 1, 10, 0, tzinfo=UTC),
    )
    assert adv_pay is not None
    bal_pay = Payment(
        booking_id=booking.id,
        purpose=PaymentPurpose.BALANCE.value,
        provider="offline_upi_direct",
        provider_order_id="off_bal_1",
        amount_paise=250000,
        status="CAPTURED",
        captured_at=datetime(2026, 7, 2, 10, 0, tzinfo=UTC),
    )
    gear_pay = Payment(
        booking_id=booking.id,
        purpose=PaymentPurpose.ADDONS.value,
        provider="razorpay",
        provider_order_id="ord_gear_1",
        provider_payment_id="pay_gear_1",
        amount_paise=100000,
        status="CAPTURED",
        captured_at=datetime(2026, 7, 3, 10, 0, tzinfo=UTC),
    )
    db_session.add_all([bal_pay, gear_pay])
    await db_session.flush()
    refund = Refund(
        booking_id=booking.id,
        payment_id=bal_pay.id,
        provider_refund_id="offline_ref_1",
        amount_paise=50000,
        status="PROCESSED",
        reason="Partial goodwill",
        processed_at=datetime(2026, 7, 4, 10, 0, tzinfo=UTC),
    )
    db_session.add(refund)
    await db_session.commit()

    # Payment receipts share receipt prefix
    r1 = await client.post(
        f"/api/admin/billing/payments/{adv_pay.id}/receipt", headers=ops_headers
    )
    r2 = await client.post(
        f"/api/admin/billing/payments/{bal_pay.id}/receipt", headers=ops_headers
    )
    r3 = await client.post(
        f"/api/admin/billing/payments/{gear_pay.id}/receipt", headers=ops_headers
    )
    rf = await client.post(
        f"/api/admin/billing/refunds/{refund.id}/receipt", headers=ops_headers
    )
    assert all(r.status_code == 201 for r in (r1, r2, r3, rf))

    # Full payment booking receipt
    _, full_pay = await _make_booking_with_payment(
        db_session, batch, seat_count=1, unit_price_inr=2000, payment_paise=200000
    )
    assert full_pay is not None
    r_full = await client.post(
        f"/api/admin/billing/payments/{full_pay.id}/receipt", headers=ops_headers
    )
    assert r_full.status_code == 201

    htmls: list[str] = []
    with _mock_pdf_capture(htmls):
        for r in (r1, r2, r3, rf, r_full):
            await client.get(
                f"/api/admin/billing/documents/{r.json()['id']}/pdf", headers=ops_headers
            )

    assert "Advance payment receipt" in htmls[0]
    assert "Balance payment receipt" in htmls[1]
    assert "Gear add-ons" in htmls[2]
    assert "Refund receipt" in htmls[3]
    assert "Partial goodwill" in htmls[3]
    assert "<h1 class=\"doc-title\">Payment receipt</h1>" in htmls[4]

    # Retry returns 200
    retry_r1 = await client.post(
        f"/api/admin/billing/payments/{adv_pay.id}/receipt", headers=ops_headers
    )
    assert retry_r1.status_code == 200
    assert retry_r1.json()["id"] == r1.json()["id"]


@pytest.mark.asyncio
async def test_prefix_change_void_correct_immutability_and_snapshot_stability(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    await _ensure_site_settings(db_session)
    _trip, batch = await _seed_trip_and_batch(db_session)
    _, super_headers = await _make_admin(db_session, AdminRoleSlug.SUPER_ADMIN)
    _, fin_headers = await _make_admin(db_session, AdminRoleSlug.FINANCE_MANAGER)
    _, ops_headers = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)

    # Custom prefix validation
    bad_same = await client.put(
        "/api/admin/billing/settings",
        headers=super_headers,
        json={"invoicePrefix": "INV1", "receiptPrefix": "INV1"},
    )
    assert bad_same.status_code == 422

    ok_cfg = await client.put(
        "/api/admin/billing/settings",
        headers=super_headers,
        json={"businessName": "Original Name", "invoicePrefix": "RX-IN", "receiptPrefix": "RX-RC"},
    )
    assert ok_cfg.status_code == 200

    booking, _ = await _make_booking_with_payment(
        db_session, batch, seat_count=1, unit_price_inr=3000, payment_paise=300000
    )
    inv_res = await client.post(
        f"/api/admin/billing/bookings/{booking.id}/invoice", headers=ops_headers, json={}
    )
    assert inv_res.status_code == 201
    inv1 = inv_res.json()
    assert inv1["number"].startswith("RX-IN-")

    # Capture original HTML
    before_html = render_billing_document_html(
        kind="INVOICE",
        state="ISSUED",
        doc_number=inv1["number"],
        issue_date=date.fromisoformat(inv1["issueDate"]),
        void_reason=None,
        snapshot=(
            await client.get(f"/api/admin/billing/documents/{inv1['id']}", headers=ops_headers)
        ).json()["snapshot"],
        for_pdf=False,
    )

    # Mutate settings, GST, and booking
    await client.put(
        "/api/admin/billing/settings",
        headers=super_headers,
        json={
            **_gst_settings_payload(enabled=True, confirmed=True),
            "businessName": "Completely Changed Name",
        },
    )
    booking.lead_name = "Changed Traveller"
    await db_session.commit()

    after_html = render_billing_document_html(
        kind="INVOICE",
        state="ISSUED",
        doc_number=inv1["number"],
        issue_date=date.fromisoformat(inv1["issueDate"]),
        void_reason=None,
        snapshot=(
            await client.get(f"/api/admin/billing/documents/{inv1['id']}", headers=ops_headers)
        ).json()["snapshot"],
        for_pdf=False,
    )
    assert before_html == after_html
    assert "Original Name" in after_html
    assert "Completely Changed Name" not in after_html
    assert "Changed Traveller" not in after_html

    # ORM immutability listener blocks changes on ISSUED row
    orm_doc = await db_session.get(BillingDocument, uuid.UUID(inv1["id"]))
    assert orm_doc is not None
    orm_doc.amount_paise = 123
    with pytest.raises(ValueError, match="Cannot modify"):
        await db_session.flush()
    await db_session.rollback()

    # Correct invoice (FIN only)
    corr_res = await client.post(
        f"/api/admin/billing/documents/{inv1['id']}/correct",
        headers=fin_headers,
        json={"reason": "Customer requested GST invoice", "placeOfSupply": "32"},
    )
    assert corr_res.status_code == 200, corr_res.text
    inv2 = corr_res.json()
    assert inv2["replacesDocumentId"] == inv1["id"]
    assert inv2["replacesNumber"] == inv1["number"]
    assert inv2["isGst"] is True

    old_after = await client.get(
        f"/api/admin/billing/documents/{inv1['id']}", headers=fin_headers
    )
    assert old_after.json()["item"]["state"] == "VOID"
    assert old_after.json()["item"]["replacedByNumber"] == inv2["number"]

    # Voided document PDF prints VOID and reason; replacement prints Replaces
    htmls: list[str] = []
    with _mock_pdf_capture(htmls):
        await client.get(
            f"/api/admin/billing/documents/{inv1['id']}/pdf", headers=fin_headers
        )
        await client.get(
            f"/api/admin/billing/documents/{inv2['id']}/pdf", headers=fin_headers
        )
    assert "VOID" in htmls[0]
    assert "Customer requested GST invoice" in htmls[0]
    assert f"Replaces {inv1['number']}" in htmls[1]


@pytest.mark.asyncio
async def test_drafts_lifecycle(client: AsyncClient, db_session: AsyncSession) -> None:
    await _ensure_site_settings(db_session)
    _trip, batch = await _seed_trip_and_batch(db_session)
    _, ops_headers = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)
    booking, _ = await _make_booking_with_payment(
        db_session, batch, seat_count=1, unit_price_inr=3000, payment_paise=300000
    )

    # Preview stores nothing
    captured: list[str] = []
    with _mock_pdf_capture(captured):
        prev = await client.post(
            f"/api/admin/billing/bookings/{booking.id}/invoice/preview",
            headers=ops_headers,
            json={},
        )
    assert prev.status_code == 200
    assert "DRAFT - not issued" in captured[0]
    assert await db_session.scalar(select(func.count(BillingDocument.id))) == 0

    # Save draft
    d_res = await client.post(
        f"/api/admin/billing/bookings/{booking.id}/invoice",
        headers=ops_headers,
        json={"asDraft": True},
    )
    assert d_res.status_code == 201
    draft = d_res.json()
    assert draft["state"] == "DRAFT"
    assert draft["number"] is None

    # Delete draft
    del_res = await client.delete(
        f"/api/admin/billing/documents/{draft['id']}", headers=ops_headers
    )
    assert del_res.status_code == 204

    # Create & issue draft
    d2 = (
        await client.post(
            f"/api/admin/billing/bookings/{booking.id}/invoice",
            headers=ops_headers,
            json={"asDraft": True},
        )
    ).json()
    iss = await client.post(
        f"/api/admin/billing/documents/{d2['id']}/issue", headers=ops_headers
    )
    assert iss.status_code == 200
    assert iss.json()["state"] == "ISSUED"
    assert iss.json()["number"] is not None

    # Issued cannot be deleted
    del_issued = await client.delete(
        f"/api/admin/billing/documents/{d2['id']}", headers=ops_headers
    )
    assert del_issued.status_code == 409


@pytest.mark.asyncio
async def test_gst_validation_confirmation_gate_straddle_and_splits(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    await _ensure_site_settings(db_session)
    _trip, batch = await _seed_trip_and_batch(db_session)
    _, super_headers = await _make_admin(db_session, AdminRoleSlug.SUPER_ADMIN)
    _, fin_headers = await _make_admin(db_session, AdminRoleSlug.FINANCE_MANAGER)
    _, ops_headers = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)

    # Missing fields when enabling GST
    bad_missing = await client.put(
        "/api/admin/billing/settings",
        headers=super_headers,
        json={"gst": {"enabled": True, "rateBps": 1800}},
    )
    assert bad_missing.status_code == 422
    assert "legalName" in str(bad_missing.json())

    # Bad GSTIN check digit
    payload_bad_cd = _gst_settings_payload()
    g = payload_bad_cd["gst"]["gstin"]
    payload_bad_cd["gst"]["gstin"] = g[:14] + ("0" if g[14] != "0" else "1")
    assert (
        await client.put(
            "/api/admin/billing/settings", headers=super_headers, json=payload_bad_cd
        )
    ).status_code == 422

    # Exclusive confirm -> 409
    excl = await client.put(
        "/api/admin/billing/settings",
        headers=super_headers,
        json=_gst_settings_payload(pricing_method="EXCLUSIVE", confirmed=True),
    )
    assert excl.status_code == 409
    assert "inclusive pricing" in excl.json()["error"]["message"].lower()

    # Enable GST unconfirmed -> invoices 409, receipts still work
    unconf = await client.put(
        "/api/admin/billing/settings",
        headers=super_headers,
        json=_gst_settings_payload(confirmed=False),
    )
    assert unconf.status_code == 200
    booking, payment = await _make_booking_with_payment(
        db_session, batch, seat_count=1, unit_price_inr=1180, payment_paise=118000
    )
    assert payment is not None
    blocked_inv = await client.post(
        f"/api/admin/billing/bookings/{booking.id}/invoice",
        headers=ops_headers,
        json={"placeOfSupply": "32"},
    )
    assert blocked_inv.status_code == 409
    assert "Confirm the GST treatment" in blocked_inv.json()["error"]["message"]
    rcp_ok = await client.post(
        f"/api/admin/billing/payments/{payment.id}/receipt", headers=ops_headers
    )
    assert rcp_ok.status_code == 201

    # Confirm GST effective today
    eff = today_ist()
    await client.put(
        "/api/admin/billing/settings",
        headers=super_headers,
        json=_gst_settings_payload(state="32", effective_date=eff, confirmed=True),
    )

    # placeOfSupply required
    no_pos = await client.post(
        f"/api/admin/billing/bookings/{booking.id}/invoice",
        headers=ops_headers,
        json={},
    )
    assert no_pos.status_code == 422

    # Sending taxTreatment when no review needed -> 422
    unneeded = await client.post(
        f"/api/admin/billing/bookings/{booking.id}/invoice",
        headers=fin_headers,
        json={"placeOfSupply": "32", "taxTreatment": "GST", "taxNote": "Not needed"},
    )
    assert unneeded.status_code == 422

    # Intra-state GST invoice (32 == 32 -> CGST + SGST)
    intra = await client.post(
        f"/api/admin/billing/bookings/{booking.id}/invoice",
        headers=ops_headers,
        json={"placeOfSupply": "32", "customerGstin": make_test_gstin("29")},
    )
    assert intra.status_code == 201, intra.text
    intra_doc = intra.json()
    assert intra_doc["taxablePaise"] == 100000
    assert intra_doc["cgstPaise"] == 9000
    assert intra_doc["sgstPaise"] == 9000
    assert intra_doc["igstPaise"] == 0

    # Inter-state GST invoice (29 != 32 -> IGST)
    b2, _ = await _make_booking_with_payment(
        db_session, batch, seat_count=1, unit_price_inr=1180, payment_paise=118000
    )
    inter = await client.post(
        f"/api/admin/billing/bookings/{b2.id}/invoice",
        headers=ops_headers,
        json={"placeOfSupply": "29"},
    )
    assert inter.status_code == 201
    assert inter.json()["igstPaise"] == 18000

    # Straddle booking (payment captured yesterday)
    yesterday_utc = datetime.combine(
        eff - timedelta(days=1), datetime.min.time(), tzinfo=BUSINESS_TZ
    ).astimezone(UTC)
    b3, _ = await _make_booking_with_payment(
        db_session,
        batch,
        seat_count=1,
        unit_price_inr=2000,
        payment_paise=200000,
        captured_at=yesterday_utc,
    )
    need_rev = await client.post(
        f"/api/admin/billing/bookings/{b3.id}/invoice",
        headers=fin_headers,
        json={"placeOfSupply": "32"},
    )
    assert need_rev.status_code == 409

    # OPS cannot pass taxTreatment -> 403
    assert (
        await client.post(
            f"/api/admin/billing/bookings/{b3.id}/invoice",
            headers=ops_headers,
            json={"taxTreatment": "NON_GST", "taxNote": "Paid before registration"},
        )
    ).status_code == 403

    # FIN chooses NON_GST for straddle
    non_gst = await client.post(
        f"/api/admin/billing/bookings/{b3.id}/invoice",
        headers=fin_headers,
        json={"taxTreatment": "NON_GST", "taxNote": "Paid before registration"},
    )
    assert non_gst.status_code == 201
    captured: list[str] = []
    with _mock_pdf_capture(captured):
        await client.get(
            f"/api/admin/billing/documents/{non_gst.json()['id']}/pdf", headers=fin_headers
        )
    assert "No GST has been charged on this invoice." in captured[0]
    assert UNREG_LINE not in captured[0]

    # UT registration state shows UTGST
    await client.put(
        "/api/admin/billing/settings",
        headers=super_headers,
        json=_gst_settings_payload(state="35", effective_date=eff, confirmed=True),
    )
    b4, _ = await _make_booking_with_payment(
        db_session, batch, seat_count=1, unit_price_inr=1180, payment_paise=118000
    )
    ut_inv = await client.post(
        f"/api/admin/billing/bookings/{b4.id}/invoice",
        headers=ops_headers,
        json={"placeOfSupply": "35"},
    )
    assert ut_inv.status_code == 201
    ut_html: list[str] = []
    with _mock_pdf_capture(ut_html):
        await client.get(
            f"/api/admin/billing/documents/{ut_inv.json()['id']}/pdf", headers=ops_headers
        )
    assert "UTGST" in ut_html[0]


@pytest.mark.asyncio
async def test_roles_leader_scope_search_export_share_and_pnl(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    await _ensure_site_settings(db_session)
    _trip, batch = await _seed_trip_and_batch(db_session)
    _, super_headers = await _make_admin(db_session, AdminRoleSlug.SUPER_ADMIN)
    _, ops_headers = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)
    _, fin_headers = await _make_admin(db_session, AdminRoleSlug.FINANCE_MANAGER)
    _, content_headers = await _make_admin(db_session, AdminRoleSlug.CONTENT_MANAGER)
    leader, leader_headers = await _make_admin(db_session, AdminRoleSlug.TREK_LEADER)
    other_leader, other_leader_headers = await _make_admin(db_session, AdminRoleSlug.TREK_LEADER)
    batch.coordinator_admin_id = leader.id
    await db_session.commit()

    # Settings: super admin only
    assert (await client.get("/api/admin/billing/settings", headers=fin_headers)).status_code == 403
    assert (await client.get("/api/admin/billing/settings", headers=ops_headers)).status_code == 403
    assert (
        await client.get("/api/admin/billing/meta", headers=content_headers)
    ).status_code == 403
    assert (await client.get("/api/admin/billing/meta", headers=leader_headers)).status_code == 403

    # Booking with expense
    booking, pay = await _make_booking_with_payment(
        db_session, batch, seat_count=1, unit_price_inr=1180, payment_paise=118000
    )
    assert pay is not None
    db_session.add(
        FinanceEntry(
            kind=FinanceEntryKind.EXPENSE.value,
            category="OTHER",
            batch_id=batch.id,
            amount_paise=20000,
            entry_date=today_ist(),
            approval_status=FinanceApprovalStatus.APPROVED.value,
        )
    )
    await db_session.commit()

    # P&L before GST invoice: 1180 - 200 = 980
    pnl_before = await get_batch_finance(db_session, batch.id)
    assert pnl_before.pnl.tax_collected_paise == 0
    assert pnl_before.pnl.net_profit_paise == 98000

    # Issue standard invoice & payment receipt
    inv = (
        await client.post(
            f"/api/admin/billing/bookings/{booking.id}/invoice", headers=ops_headers, json={}
        )
    ).json()
    rcp = (
        await client.post(
            f"/api/admin/billing/payments/{pay.id}/receipt", headers=ops_headers
        )
    ).json()

    # Leader can see own batch ISSUED PAYMENT_RECEIPT only, NOT invoice, NOT other leader
    bdocs = await client.get(
        f"/api/admin/billing/bookings/{booking.id}/documents", headers=leader_headers
    )
    assert bdocs.status_code == 200
    assert [d["id"] for d in bdocs.json()["documents"]] == [rcp["id"]]
    assert bdocs.json()["canInvoice"] is False
    assert (
        await client.get(
            f"/api/admin/billing/bookings/{booking.id}/documents", headers=other_leader_headers
        )
    ).status_code == 404

    with _mock_pdf_capture([]):
        assert (
            await client.get(
                f"/api/admin/billing/documents/{rcp['id']}/pdf", headers=leader_headers
            )
        ).status_code == 200
        assert (
            await client.get(
                f"/api/admin/billing/documents/{inv['id']}/pdf", headers=leader_headers
            )
        ).status_code == 404
        assert (
            await client.get(
                f"/api/admin/billing/documents/{rcp['id']}/pdf", headers=other_leader_headers
            )
        ).status_code == 404

    # Search & export (no GST columns when no row is GST)
    search_res = await client.post(
        "/api/admin/billing/documents/search",
        headers=ops_headers,
        json={"q": "Anjali", "paymentStatus": "PAID"},
    )
    assert search_res.status_code == 200
    assert search_res.json()["total"] == 2
    assert search_res.json()["summary"]["invoicedPaise"] == 118000
    assert search_res.json()["summary"]["receivedPaise"] == 118000
    assert search_res.json()["summary"]["taxPaise"] == 0

    assert (
        await client.post(
            "/api/admin/billing/documents/export.xlsx", headers=ops_headers, json={}
        )
    ).status_code == 403
    xlsx_res = await client.post(
        "/api/admin/billing/documents/export.xlsx", headers=fin_headers, json={}
    )
    assert xlsx_res.status_code == 200
    wb = openpyxl.load_workbook(io.BytesIO(xlsx_res.content))
    headers = [c.value for c in wb.active[1]]
    assert "CGST (INR)" not in headers

    # GST report 409 when off
    gst_rep_off = await client.post(
        "/api/admin/billing/gst-report",
        headers=fin_headers,
        json={"dateFrom": today_ist().isoformat(), "dateTo": today_ist().isoformat()},
    )
    assert gst_rep_off.status_code == 409

    # Share link -> open publicly -> void kills link
    share = await client.post(
        f"/api/admin/billing/documents/{inv['id']}/share", headers=ops_headers
    )
    assert share.status_code == 200
    token = share.json()["path"].split("#", 1)[1]
    assert share.json()["path"].startswith("/document#")

    with _mock_pdf_capture([]):
        opened = await client.post("/api/documents/open", json={"token": token})
    assert opened.status_code == 200

    # Void (OPS denied, FIN allowed)
    assert (
        await client.post(
            f"/api/admin/billing/documents/{inv['id']}/void",
            headers=ops_headers,
            json={"reason": "Wrong details"},
        )
    ).status_code == 403
    void_res = await client.post(
        f"/api/admin/billing/documents/{inv['id']}/void",
        headers=fin_headers,
        json={"reason": "Switching to GST invoice"},
    )
    assert void_res.status_code == 200
    assert (await client.post("/api/documents/open", json={"token": token})).status_code == 404

    # Enable GST and issue replacement -> P&L subtracts tax share
    await client.put(
        "/api/admin/billing/settings",
        headers=super_headers,
        json=_gst_settings_payload(state="32", effective_date=today_ist(), confirmed=True),
    )
    gst_inv = (
        await client.post(
            f"/api/admin/billing/bookings/{booking.id}/invoice",
            headers=ops_headers,
            json={"placeOfSupply": "32"},
        )
    ).json()
    assert gst_inv["isGst"] is True

    pnl_after = await get_batch_finance(db_session, batch.id)
    assert pnl_after.pnl.tax_collected_paise == 18000
    assert pnl_after.pnl.net_profit_paise == 80000

    monthly = await get_finance_pnl(db_session, month=today_ist().strftime("%Y-%m"))
    assert monthly.summary.tax_collected_paise == 18000
    assert monthly.summary.net_profit_paise == 80000

    # Export now includes tax columns
    xlsx_gst = await client.post(
        "/api/admin/billing/documents/export.xlsx", headers=fin_headers, json={}
    )
    wb_gst = openpyxl.load_workbook(io.BytesIO(xlsx_gst.content))
    headers_gst = [c.value for c in wb_gst.active[1]]
    assert "CGST (INR)" in headers_gst

    # GST report works
    rep = await client.post(
        "/api/admin/billing/gst-report",
        headers=fin_headers,
        json={"dateFrom": today_ist().isoformat(), "dateTo": today_ist().isoformat()},
    )
    assert rep.status_code == 200
    assert rep.json()["totals"]["cgstPaise"] == 9000
    assert rep.json()["totals"]["sgstPaise"] == 9000

    # Capability overrides do not bypass leader/billing guards
    leader.permission_overrides = {StaffCapability.MANAGE_EXPENSES.value: True}
    await db_session.commit()
    assert (
        await client.get(
            f"/api/admin/billing/bookings/{booking.id}/documents", headers=other_leader_headers
        )
    ).status_code == 404
    assert (
        await client.post(
            f"/api/admin/billing/documents/{gst_inv['id']}/void",
            headers=leader_headers,
            json={"reason": "Should fail"},
        )
    ).status_code == 403

    # Expired share token returns 404
    share_gst = await client.post(
        f"/api/admin/billing/documents/{gst_inv['id']}/share", headers=ops_headers
    )
    assert share_gst.status_code == 200
    exp_token = share_gst.json()["path"].split("#", 1)[1]
    orm_gst = await db_session.get(BillingDocument, uuid.UUID(gst_inv["id"]))
    assert orm_gst is not None
    orm_gst.share_expires_at = datetime.now(UTC) - timedelta(minutes=1)
    await db_session.commit()
    assert (await client.post("/api/documents/open", json={"token": exp_token})).status_code == 404

    # Partial refund reduces tax share proportionally in P&L
    db_session.add(
        Refund(
            booking_id=booking.id,
            payment_id=pay.id,
            provider_refund_id="ref_partial_gst",
            amount_paise=59000,
            status="PROCESSED",
            processed_at=datetime.now(UTC),
        )
    )
    await db_session.commit()
    pnl_partial = await get_batch_finance(db_session, batch.id)
    # Net cash = 118000 - 59000 = 59000 -> half the tax = 9000
    assert pnl_partial.pnl.tax_collected_paise == 9000
    assert pnl_partial.pnl.net_profit_paise == (59000 - 9000 - 20000)


@pytest.mark.asyncio
async def test_unit_rate_mismatch_omits_unit_and_outdated_flag(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    await _ensure_site_settings(db_session)
    _trip, batch = await _seed_trip_and_batch(db_session)
    _, ops_headers = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)

    # subtotal 5500 != 2 * 3000 -> unit rate omitted in snapshot
    booking, _ = await _make_booking_with_payment(
        db_session,
        batch,
        seat_count=2,
        unit_price_inr=3000,
        subtotal_inr=5500,
        payment_paise=550000,
    )
    res = await client.post(
        f"/api/admin/billing/bookings/{booking.id}/invoice", headers=ops_headers, json={}
    )
    assert res.status_code == 201
    doc_id = res.json()["id"]
    detail = (
        await client.get(f"/api/admin/billing/documents/{doc_id}", headers=ops_headers)
    ).json()
    assert detail["snapshot"]["lines"][0]["unit_paise"] is None
    assert detail["item"]["isOutdated"] is False

    # Change booking total -> isOutdated becomes True
    booking.subtotal_inr = 6000
    booking.total_amount_inr = 6000
    await db_session.commit()

    detail2 = (
        await client.get(f"/api/admin/billing/documents/{doc_id}", headers=ops_headers)
    ).json()
    assert detail2["item"]["isOutdated"] is True


@pytest.mark.asyncio
async def test_refund_in_a_later_month_gives_the_tax_share_back(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    """Payment in one month, full refund in the next: the months must net to zero tax."""
    await _ensure_site_settings(db_session)
    _trip, batch = await _seed_trip_and_batch(db_session)
    _, super_headers = await _make_admin(db_session, AdminRoleSlug.SUPER_ADMIN)
    first_of_month = today_ist().replace(day=1)
    paid_at = datetime.combine(
        first_of_month - timedelta(days=2), datetime.min.time(), tzinfo=BUSINESS_TZ
    )
    settings = _gst_settings_payload(effective_date=paid_at.date() - timedelta(days=30))
    assert (
        await client.put("/api/admin/billing/settings", headers=super_headers, json=settings)
    ).status_code == 200
    booking, pay = await _make_booking_with_payment(
        db_session,
        batch,
        seat_count=1,
        unit_price_inr=1180,
        payment_paise=118000,
        captured_at=paid_at.astimezone(UTC),
    )
    assert pay is not None
    issued = await client.post(
        f"/api/admin/billing/bookings/{booking.id}/invoice",
        headers=super_headers,
        json={"placeOfSupply": "32"},
    )
    assert issued.status_code == 201, issued.text
    db_session.add(
        Refund(
            booking_id=booking.id,
            payment_id=pay.id,
            provider_refund_id="ref_next_month",
            amount_paise=118000,
            status="PROCESSED",
            processed_at=datetime.now(UTC),
        )
    )
    await db_session.commit()

    before = (await get_finance_pnl(db_session, month=paid_at.strftime("%Y-%m"))).summary
    after = (await get_finance_pnl(db_session, month=first_of_month.strftime("%Y-%m"))).summary
    assert (before.tax_collected_paise, before.net_profit_paise) == (18000, 100000)
    assert (after.tax_collected_paise, after.net_profit_paise) == (-18000, -100000)


@pytest.mark.asyncio
async def test_draft_is_never_returned_as_issued_nor_counted(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    await _ensure_site_settings(db_session)
    _trip, batch = await _seed_trip_and_batch(db_session)
    _, ops_headers = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)
    booking, _ = await _make_booking_with_payment(db_session, batch, payment_paise=600000)
    url = f"/api/admin/billing/bookings/{booking.id}/invoice"
    assert (
        await client.post(url, headers=ops_headers, json={"asDraft": True})
    ).status_code == 201
    clash = await client.post(url, headers=ops_headers, json={})
    assert clash.status_code == 409
    assert "draft" in clash.json()["error"]["message"].lower()
    found = await client.post(
        "/api/admin/billing/documents/search", headers=ops_headers, json={}
    )
    assert found.json()["total"] == 1
    assert found.json()["summary"]["invoicedPaise"] == 0


@pytest.mark.asyncio
async def test_cancelled_booking_flags_invoice_and_unshare_is_audited(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    await _ensure_site_settings(db_session)
    _trip, batch = await _seed_trip_and_batch(db_session)
    _, ops_headers = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)
    booking, _ = await _make_booking_with_payment(db_session, batch, payment_paise=600000)
    doc = (
        await client.post(
            f"/api/admin/billing/bookings/{booking.id}/invoice", headers=ops_headers, json={}
        )
    ).json()
    assert doc["isOutdated"] is False
    path = f"/api/admin/billing/documents/{doc['id']}"
    token = (
        (await client.post(f"{path}/share", headers=ops_headers)).json()["path"].split("#", 1)[1]
    )
    assert (await client.post(f"{path}/unshare", headers=ops_headers)).status_code == 204
    assert (await client.post("/api/documents/open", json={"token": token})).status_code == 404

    booking.status = BookingStatus.CANCELLED.value
    await db_session.commit()
    detail = (await client.get(path, headers=ops_headers)).json()
    assert detail["item"]["isOutdated"] is True
    assert "billing.document_unshared" in [row["action"] for row in detail["auditHistory"]]


@pytest.mark.asyncio
async def test_signature_is_private_and_only_on_documents_issued_after_it(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    await _ensure_site_settings(db_session)
    _trip, batch = await _seed_trip_and_batch(db_session)
    _, super_headers = await _make_admin(db_session, AdminRoleSlug.SUPER_ADMIN)
    _, fin_headers = await _make_admin(db_session, AdminRoleSlug.FINANCE_MANAGER)
    first, _ = await _make_booking_with_payment(db_session, batch)
    second, _ = await _make_booking_with_payment(db_session, batch)
    base = "/api/admin/billing"
    png = _image_bytes("PNG", (1600, 400))

    async def upload(kind: str, headers: dict[str, str], data: bytes = png) -> Any:
        return await client.post(
            f"{base}/images/{kind}", headers=headers, files={"file": ("s.png", data, "image/png")}
        )

    async def invoice(booking_id: uuid.UUID) -> str:
        res = await client.post(
            f"{base}/bookings/{booking_id}/invoice", headers=fin_headers, json={}
        )
        assert res.status_code in (200, 201), res.text
        return str(res.json()["id"])

    async def html_of(doc_id: str) -> str:
        pages: list[str] = []
        with _mock_pdf_capture(pages):
            res = await client.get(f"{base}/documents/{doc_id}/pdf", headers=fin_headers)
        assert res.status_code == 200, res.text
        return pages[0]

    before = await invoice(first.id)
    assert (await upload("SIGNATURE", fin_headers)).status_code == 403
    assert (await upload("SIGNATURE", super_headers, b"not an image")).status_code == 415
    sign = (await upload("SIGNATURE", super_headers)).json()
    stamp = (await upload("STAMP", super_headers)).json()
    url = f"{base}/images/{sign['id']}"
    assert (await client.get(url)).status_code == 401
    assert (await client.get(url, headers=fin_headers)).status_code == 403
    assert (await client.get(url, headers=super_headers)).json() == sign

    settings = (await client.get(f"{base}/settings", headers=super_headers)).json()
    swapped = {**settings, "signatureImageId": stamp["id"]}
    res = await client.put(f"{base}/settings", headers=super_headers, json=swapped)
    assert res.status_code == 404
    settings |= {
        "signatureImageId": sign["id"],
        "stampImageId": stamp["id"],
        "signatoryName": "Asha <Menon>",
    }
    res = await client.put(f"{base}/settings", headers=super_headers, json=settings)
    assert res.status_code == 200, res.text

    after = await invoice(second.id)
    signed = await html_of(after)
    assert sign["dataUri"] in signed and stamp["dataUri"] in signed
    assert "Asha &lt;Menon&gt;" in signed
    assert "signatory-for" not in await html_of(before)

    # Taking the signature off the settings leaves the issued document as it was.
    settings |= {"signatureImageId": None, "stampImageId": None, "signatoryName": None}
    await client.put(f"{base}/settings", headers=super_headers, json=settings)
    assert sign["dataUri"] in await html_of(after)
