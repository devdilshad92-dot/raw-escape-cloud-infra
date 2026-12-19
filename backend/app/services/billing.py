"""Invoicing settings, snapshot-based invoices/receipts, numbering, void/correct, share links.

This module never creates or modifies Bookings, Payments, Refunds, or FinanceEntries.
GST is strictly OFF by default; when OFF, no GST/CGST/SGST/IGST/GSTIN/SAC labels appear
except the fixed line "Supplier not registered under GST. No GST has been charged.".
"""

import hashlib
import secrets
import uuid
from datetime import UTC, date, datetime, timedelta
from typing import Any

from sqlalchemy import and_, case, delete, func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased, selectinload
from starlette.concurrency import run_in_threadpool

from app.core.clock import BUSINESS_TZ, today_ist
from app.core.config import get_settings
from app.core.exceptions import AppError, ConflictError, ForbiddenError, NotFoundError
from app.core.gst import (
    GST_STATES,
    UTGST_STATE_CODES,
    compute_tax,
    format_rate_percent,
    validate_gstin,
)
from app.core.rate_limit import document_open_rate_limiter
from app.core.search import like_pattern
from app.models import (
    AdminRoleSlug,
    AdminUser,
    AuditLog,
    Batch,
    BillingCounter,
    BillingDocument,
    BillingDocumentKind,
    BillingDocumentState,
    BillingImage,
    BillingImageKind,
    Booking,
    BookingStatus,
    Payment,
    PaymentPurpose,
    Refund,
    SiteSettings,
    Trip,
)
from app.schemas.billing import (
    BillingAuditHistoryRow,
    BillingDocumentDetailResponse,
    BillingDocumentItem,
    BillingDocumentSearchRequest,
    BillingImageResponse,
    BillingMetaResponse,
    BillingPaymentHistoryRow,
    BillingRefundHistoryRow,
    BillingSearchResponse,
    BillingSearchSummary,
    BookingDocumentsResponse,
    BookingEligiblePayment,
    BookingEligibleRefund,
    DocumentCorrectRequest,
    DocumentShareResponse,
    DocumentVoidRequest,
    GstStateOption,
    InvoiceIssueRequest,
    InvoiceOptionsMixin,
    InvoicingConfig,
    PaymentStatusLiteral,
)
from app.services.batch_access import ensure_batch_access, is_batch_scoped
from app.services.billing_pdf import (
    billing_pdf_filename,
    png_data_uri,
    render_billing_document_pdf,
)
from app.services.image_processing import to_small_png

BILLING_IMAGE_MAX_BYTES = 2 * 1024 * 1024
BILLING_IMAGE_MAX_PX = 800
UNREGISTERED_NOTE = "Supplier not registered under GST. No GST has been charged."
POST_REG_NON_GST_NOTE = "No GST has been charged on this invoice."
EXCLUSIVE_BLOCKED_MESSAGE = (
    "Checkout does not add tax on top of the price yet. Choose GST inclusive pricing."
)
UNCONFIRMED_GST_MESSAGE = (
    "Confirm the GST treatment with your accountant in Business & tax settings"
    " before issuing invoices."
)

SHARE_VALID_DAYS = 30
_INVOICE_ELIGIBLE_STATUSES: frozenset[str] = frozenset(
    {
        BookingStatus.CONFIRMED.value,
        BookingStatus.COMPLETED.value,
        BookingStatus.PARTIALLY_REFUNDED.value,
        BookingStatus.REFUND_PENDING.value,
        BookingStatus.REFUNDED.value,
    }
)
_OWES_BALANCE_STATUSES: frozenset[str] = frozenset(
    {
        BookingStatus.CONFIRMED.value,
        BookingStatus.COMPLETED.value,
        BookingStatus.PARTIALLY_REFUNDED.value,
    }
)
_INVOICE_BLOCKED_LABELS: dict[str, str] = {
    BookingStatus.PENDING.value: "Booking is still pending.",
    BookingStatus.RESERVED.value: "Booking is only a temporary hold.",
    BookingStatus.PAYMENT_PENDING.value: "Payment is still pending.",
    BookingStatus.PAYMENT_FAILED.value: "Payment failed for this booking.",
    BookingStatus.EXPIRED.value: "Seat reservation expired.",
    BookingStatus.CANCELLED.value: "Cancelled bookings cannot be invoiced.",
}


def fy_start_year_for(d: date) -> int:
    """Indian financial year runs April to March."""
    return d.year if d.month >= 4 else d.year - 1


def fy_label(fy_start: int) -> str:
    return f"{fy_start}-{str(fy_start + 1)[-2:]}"


def _as_utc(value: datetime | None) -> datetime:
    if value is None:
        return datetime.min.replace(tzinfo=UTC)
    return value.replace(tzinfo=UTC) if value.tzinfo is None else value.astimezone(UTC)


def _to_ist_date(value: datetime | None) -> date:
    return _as_utc(value).astimezone(BUSINESS_TZ).date()


def _hash_share_token(raw_token: str) -> str:
    return hashlib.sha256(raw_token.encode("utf-8")).hexdigest()


def _payment_method_label(provider: str) -> str:
    if provider == "razorpay":
        return "Online (Razorpay)"
    if provider.startswith("offline_"):
        key = provider.removeprefix("offline_").lower()
        labels = {
            "cash": "Cash",
            "upi": "UPI",
            "upi_direct": "UPI",
            "bank_transfer": "Bank transfer",
        }
        return labels.get(key, key.replace("_", " ").capitalize())
    return provider.replace("_", " ").title()


def _customer_reference(reference: str | None) -> str | None:
    """Provider reference worth printing; generated ids of offline records mean nothing."""
    return None if reference is None or reference.startswith("offline_") else reference


def _is_finance_or_super(admin: AdminUser) -> bool:
    return admin.role.slug in {
        AdminRoleSlug.SUPER_ADMIN.value,
        AdminRoleSlug.FINANCE_MANAGER.value,
    }


def _audit_doc(
    db: AsyncSession,
    *,
    admin: AdminUser,
    action: str,
    doc_id: uuid.UUID,
    kind: str,
    booking_id: uuid.UUID,
    number: str | None = None,
    reason: str | None = None,
    replaces_number: str | None = None,
) -> None:
    """Write a billing audit log without customer names, phones, or emails."""
    details: dict[str, Any] = {
        "kind": kind,
        "booking_id": str(booking_id),
        "number": number,
    }
    if reason is not None:
        details["reason"] = reason
    if replaces_number is not None:
        details["replaces_number"] = replaces_number
    db.add(
        AuditLog(
            actor_admin_id=admin.id,
            action=action,
            resource_type="billing_document",
            resource_id=str(doc_id),
            details=details,
        )
    )


# ---------------------------------------------------------------------------
# Settings & metadata
# ---------------------------------------------------------------------------


def default_invoicing_config() -> InvoicingConfig:
    return InvoicingConfig()


async def _load_site_settings(db: AsyncSession) -> SiteSettings | None:
    return await db.scalar(select(SiteSettings).order_by(SiteSettings.id.asc()).limit(1))


async def get_invoicing_config(db: AsyncSession) -> InvoicingConfig:
    row = await _load_site_settings(db)
    if row is None or not row.invoicing_config:
        return default_invoicing_config()
    return InvoicingConfig.model_validate(row.invoicing_config)


def _changed_config_fields(old_dump: dict[str, Any], new_dump: dict[str, Any]) -> list[str]:
    changed: list[str] = []
    for key in sorted(new_dump):
        if key == "gst":
            old_gst = old_dump.get("gst") or {}
            new_gst = new_dump.get("gst") or {}
            for gkey in sorted(new_gst):
                if new_gst.get(gkey) != old_gst.get(gkey):
                    changed.append(f"gst.{gkey}")
        elif new_dump.get(key) != old_dump.get(key):
            changed.append(key)
    return changed


async def update_invoicing_config(
    db: AsyncSession, payload: InvoicingConfig, *, admin: AdminUser
) -> InvoicingConfig:
    if payload.gst.tax_treatment_confirmed and payload.gst.pricing_method == "EXCLUSIVE":
        raise ConflictError(EXCLUSIVE_BLOCKED_MESSAGE)

    row = await _load_site_settings(db)
    if row is None:
        raise NotFoundError("Site settings row was not found.")
    old_cfg = (
        InvoicingConfig.model_validate(row.invoicing_config)
        if row.invoicing_config
        else default_invoicing_config()
    )
    for image_id, kind in (
        (payload.signature_image_id, BillingImageKind.SIGNATURE),
        (payload.stamp_image_id, BillingImageKind.STAMP),
    ):
        if image_id is None:
            continue
        image = await db.get(BillingImage, image_id)
        if image is None or image.kind != kind.value:
            raise NotFoundError(f"The {kind.value.lower()} image was not found. Upload it again.")
    old_dump = old_cfg.model_dump(mode="json")
    new_dump = payload.model_dump(mode="json")
    row.invoicing_config = new_dump

    db.add(
        AuditLog(
            actor_admin_id=admin.id,
            action="billing.settings_updated",
            resource_type="site_settings",
            resource_id=str(row.id),
            details={"fields": _changed_config_fields(old_dump, new_dump)},
        )
    )
    await db.commit()
    return payload


async def add_billing_image(
    db: AsyncSession,
    kind: BillingImageKind,
    data: bytes,
    content_type: str | None,
    *,
    admin: AdminUser,
) -> BillingImageResponse:
    """Store a signature or stamp. It is printed only once the invoicing settings name it."""
    png = await run_in_threadpool(to_small_png, data, content_type, max_px=BILLING_IMAGE_MAX_PX)
    image = BillingImage(
        id=uuid.uuid4(), kind=kind.value, png_data=png, created_by_admin_id=admin.id
    )
    db.add(image)
    db.add(
        AuditLog(
            actor_admin_id=admin.id,
            action="billing.image_uploaded",
            resource_type="billing_image",
            resource_id=str(image.id),
            details={"kind": kind.value},
        )
    )
    await db.commit()
    return BillingImageResponse(id=image.id, kind=kind.value, data_uri=png_data_uri(png))


async def get_billing_image(db: AsyncSession, image_id: uuid.UUID) -> BillingImageResponse:
    image = await db.get(BillingImage, image_id)
    if image is None:
        raise NotFoundError("Image was not found.")
    return BillingImageResponse(
        id=image.id, kind=image.kind, data_uri=png_data_uri(image.png_data)
    )


async def get_billing_meta(db: AsyncSession) -> BillingMetaResponse:
    cfg = await get_invoicing_config(db)
    today = today_ist()
    gst = cfg.gst
    gst_active = bool(
        gst.enabled
        and gst.tax_treatment_confirmed
        and gst.effective_date is not None
        and today >= gst.effective_date
    )
    states = [
        GstStateOption(code=code, name=name, is_utgst=code in UTGST_STATE_CODES)
        for code, name in sorted(GST_STATES.items())
    ]
    return BillingMetaResponse(
        invoice_prefix=cfg.invoice_prefix,
        receipt_prefix=cfg.receipt_prefix,
        gst_enabled=gst.enabled,
        gst_active=gst_active,
        registration_state=gst.registration_state if gst.enabled else None,
        states=states,
    )


# ---------------------------------------------------------------------------
# Transactional counter allocation (always lock booking row BEFORE counter)
# ---------------------------------------------------------------------------


async def _next_document_number(db: AsyncSession, prefix: str, fy_start: int) -> str:
    dialect_name = db.get_bind().dialect.name
    if dialect_name == "postgresql":
        from sqlalchemy.dialects.postgresql import insert as pg_insert

        await db.execute(
            pg_insert(BillingCounter)
            .values(prefix=prefix, fy_start_year=fy_start, last_number=0)
            .on_conflict_do_nothing(index_elements=["prefix", "fy_start_year"])
        )
    else:
        from sqlalchemy.dialects.sqlite import insert as sqlite_insert

        await db.execute(
            sqlite_insert(BillingCounter)
            .values(prefix=prefix, fy_start_year=fy_start, last_number=0)
            .on_conflict_do_nothing(index_elements=["prefix", "fy_start_year"])
        )
    counter = (
        await db.execute(
            select(BillingCounter)
            .where(BillingCounter.prefix == prefix, BillingCounter.fy_start_year == fy_start)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
    ).scalar_one()
    counter.last_number += 1
    await db.flush()
    return f"{prefix}-{fy_start}-{counter.last_number:04d}"


# ---------------------------------------------------------------------------
# Snapshot builders
# ---------------------------------------------------------------------------


def _signatory_snapshot(cfg: InvoicingConfig) -> dict[str, Any] | None:
    """The signature block as it is now; null when nothing is set."""
    block = {
        "name": cfg.signatory_name,
        "title": cfg.signatory_title,
        "signature_image_id": str(cfg.signature_image_id) if cfg.signature_image_id else None,
        "stamp_image_id": str(cfg.stamp_image_id) if cfg.stamp_image_id else None,
    }
    return block if any(block.values()) else None


async def _signatory_images(db: AsyncSession, snapshot: dict[str, Any]) -> dict[str, str]:
    """Data URIs for the images an issued document was signed with."""
    signatory = (snapshot.get("business") or {}).get("signatory") or {}
    images: dict[str, str] = {}
    for key in ("signature_image_id", "stamp_image_id"):
        image = (
            await db.get(BillingImage, uuid.UUID(signatory[key])) if signatory.get(key) else None
        )
        if image is not None:
            images[key] = png_data_uri(image.png_data)
    return images


def _business_snapshot(cfg: InvoicingConfig, site: SiteSettings | None) -> dict[str, Any]:
    return {
        "name": cfg.business_name or (site.site_title if site else "Raw Escape"),
        "address": cfg.business_address,
        "email": cfg.business_email or (site.contact_email if site else None),
        "phone": cfg.business_phone or (site.contact_phone if site else None),
        "logo_url": cfg.logo_url or (site.logo_url if site else None),
        "footer": cfg.invoice_footer,
        "terms": cfg.terms,
        "payment_instructions": cfg.payment_instructions,
        "signatory": _signatory_snapshot(cfg),
    }


def _booking_totals(
    booking: Booking, *, issue_date: date
) -> tuple[dict[str, Any], list[Payment], list[Refund]]:
    captured = sorted(
        (p for p in booking.payments if p.status == "CAPTURED"),
        key=lambda p: (_as_utc(p.captured_at or p.created_at), str(p.id)),
    )
    processed = sorted(
        (r for r in booking.refunds if r.status == "PROCESSED"),
        key=lambda r: (_as_utc(r.processed_at or r.created_at), str(r.id)),
    )
    total_paise = booking.total_amount_inr * 100
    paid_paise = sum(p.amount_paise for p in captured)
    refunded_paise = sum(r.amount_paise for r in processed)
    owes = booking.status in _OWES_BALANCE_STATUSES
    # Travel credit and payments moved with their seats settle the price without being paid here.
    credit_paise = (
        booking.credit_applied_paise
        + booking.moved_in_paise
        - booking.credit_issued_paise
        - booking.moved_out_paise
    )
    balance_paise = max(0, total_paise - paid_paise - credit_paise) if owes else 0
    totals = {
        "total_paise": total_paise,
        "paid_paise": paid_paise,
        "refunded_paise": refunded_paise,
        "balance_paise": balance_paise,
        "credit_paise": credit_paise,
        "as_on_date": issue_date.isoformat(),
    }
    return totals, captured, processed


def _trip_snapshot(booking: Booking) -> dict[str, Any]:
    batch = booking.batch
    trip = batch.trip
    return {
        "title": trip.title,
        "batch_code": batch.batch_code,
        "start_date": batch.start_date.isoformat(),
        "end_date": batch.end_date.isoformat(),
        "package_name": booking.package_name,
        "seat_count": booking.seat_count,
    }


def _invoice_lines_and_discounts(
    booking: Booking,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    batch = booking.batch
    trip = batch.trip
    trek_desc = f"{trip.title} — {booking.package_name}" if booking.package_name else trip.title
    date_detail = (
        f"Departure: {batch.start_date.day} {batch.start_date:%b %Y} – "
        f"{batch.end_date.day} {batch.end_date:%b %Y}"
        if batch.start_date != batch.end_date
        else f"Departure: {batch.start_date.day} {batch.start_date:%b %Y}"
    )
    exact_unit = booking.subtotal_inr == booking.seat_count * booking.unit_price_inr
    lines: list[dict[str, Any]] = [
        {
            "description": trek_desc,
            "detail": date_detail,
            "quantity": booking.seat_count,
            "unit_paise": booking.unit_price_inr * 100 if exact_unit else None,
            "amount_paise": booking.subtotal_inr * 100,
        }
    ]
    for addon in booking.gear_addons or []:
        mode_label = "Rent" if addon.get("mode") == "RENT" else "Buy"
        qty = int(addon.get("quantity", 1))
        total_inr = int(addon.get("line_total_inr", 0))
        unit_inr = addon.get("unit_price_inr")
        unit_exact = unit_inr is not None and qty * int(unit_inr) == total_inr
        lines.append(
            {
                "description": f"{addon.get('name', 'Gear')} ({mode_label})",
                "detail": None,
                "quantity": qty,
                "unit_paise": int(unit_inr) * 100 if unit_exact else None,
                "amount_paise": total_inr * 100,
            }
        )

    if booking.cancellation_charges_inr > 0:
        lines.append(
            {
                "description": "Cancellation charges",
                "detail": None,
                "quantity": 1,
                "unit_paise": booking.cancellation_charges_inr * 100,
                "amount_paise": booking.cancellation_charges_inr * 100,
            }
        )

    discounts: list[dict[str, Any]] = []
    if booking.group_discount_inr > 0:
        label = (
            f"Group discount ({booking.group_discount_percent}%)"
            if booking.group_discount_percent
            else "Group discount"
        )
        discounts.append({"label": label, "amount_paise": booking.group_discount_inr * 100})
    if booking.promo_discount_inr > 0:
        label = (
            f"Promo discount ({booking.promo_code})"
            if booking.promo_code
            else "Promo discount"
        )
        discounts.append({"label": label, "amount_paise": booking.promo_discount_inr * 100})
    if booking.referral_discount_inr > 0:
        discounts.append(
            {"label": "Referral discount", "amount_paise": booking.referral_discount_inr * 100}
        )
    if booking.manual_discount_inr > 0:
        label = (
            f"Discount ({booking.manual_discount_reason})"
            if booking.manual_discount_reason
            else "Manual discount"
        )
        discounts.append({"label": label, "amount_paise": booking.manual_discount_inr * 100})

    lines_sum = sum(line["amount_paise"] for line in lines)
    disc_sum = sum(d["amount_paise"] for d in discounts)
    expected = booking.total_amount_inr * 100
    if lines_sum - disc_sum != expected:
        raise ConflictError(
            "Booking pricing breakdown does not match the booking total; cannot issue invoice."
        )
    return lines, discounts


def _resolve_invoice_tax(
    *,
    cfg: InvoicingConfig,
    booking: Booking,
    captured: list[Payment],
    issue_date: date,
    options: InvoiceOptionsMixin,
) -> tuple[bool, str, str | None, dict[str, Any] | None, int, int, int, int, int]:
    """Return (is_gst, title, tax_note_line, tax_block, taxable, cgst, sgst, igst, total)."""
    gst = cfg.gst
    total_paise = booking.total_amount_inr * 100

    # Pre-registration or disabled GST
    if not gst.enabled or gst.effective_date is None or issue_date < gst.effective_date:
        if options.customer_gstin:
            raise AppError(
                "Customer GSTIN cannot be provided when GST does not apply.", status_code=422
            )
        if options.tax_treatment is not None:
            raise AppError(
                "taxTreatment is only allowed for bookings that need accounting review.",
                status_code=422,
            )
        return False, "Invoice", UNREGISTERED_NOTE, None, 0, 0, 0, 0, total_paise

    # Enabled & effective on issue_date
    if not gst.tax_treatment_confirmed:
        raise ConflictError(UNCONFIRMED_GST_MESSAGE)

    batch_ended_before = booking.batch.end_date < gst.effective_date
    any_payment_before = any(
        _to_ist_date(p.captured_at or p.created_at) < gst.effective_date for p in captured
    )
    needs_review = batch_ended_before or any_payment_before

    if needs_review:
        if options.tax_treatment is None or not options.tax_note:
            raise ConflictError(
                "This booking straddles the GST effective date and needs accounting review. "
                "Specify taxTreatment (GST or NON_GST) and a taxNote."
            )
        apply_gst = options.tax_treatment == "GST"
    else:
        if options.tax_treatment is not None:
            raise AppError(
                "taxTreatment is only allowed for bookings that need accounting review.",
                status_code=422,
            )
        apply_gst = True

    if not apply_gst:
        if options.customer_gstin:
            raise AppError(
                "Customer GSTIN cannot be provided when GST does not apply.", status_code=422
            )
        return False, "Invoice", POST_REG_NON_GST_NOTE, None, 0, 0, 0, 0, total_paise

    # GST applies
    if not options.place_of_supply or options.place_of_supply not in GST_STATES:
        raise AppError(
            "Select a valid 2-digit placeOfSupply state code to issue a GST invoice.",
            status_code=422,
        )
    customer_gstin: str | None = None
    if options.customer_gstin:
        try:
            customer_gstin = validate_gstin(options.customer_gstin)
        except ValueError as exc:
            raise AppError(str(exc), status_code=422) from exc

    assert gst.registration_state is not None
    assert gst.rate_bps is not None
    assert gst.pricing_method is not None
    assert gst.gstin is not None
    assert gst.legal_name is not None
    assert gst.registered_address is not None
    assert gst.sac_code is not None

    if gst.pricing_method == "EXCLUSIVE":
        raise ConflictError(EXCLUSIVE_BLOCKED_MESSAGE)

    intra_state = options.place_of_supply == gst.registration_state
    breakdown = compute_tax(total_paise, gst.rate_bps, gst.pricing_method, intra_state)
    sgst_label = (
        "UTGST" if (intra_state and options.place_of_supply in UTGST_STATE_CODES) else "SGST"
    )
    tax_block: dict[str, Any] = {
        "legal_name": gst.legal_name,
        "gstin": gst.gstin,
        "registered_address": gst.registered_address,
        "registration_state": gst.registration_state,
        "registration_state_name": GST_STATES[gst.registration_state],
        "place_of_supply": options.place_of_supply,
        "place_of_supply_name": GST_STATES[options.place_of_supply],
        "sac_code": gst.sac_code,
        "rate_bps": gst.rate_bps,
        "rate_label": format_rate_percent(gst.rate_bps),
        "half_rate_label": format_rate_percent(gst.rate_bps // 2)
        if gst.rate_bps % 2 == 0
        else f"{gst.rate_bps / 200:g}%",
        "pricing_method": gst.pricing_method,
        "intra_state": intra_state,
        "sgst_label": sgst_label,
        "taxable_paise": breakdown.taxable_paise,
        "cgst_paise": breakdown.cgst_paise,
        "sgst_paise": breakdown.sgst_paise,
        "igst_paise": breakdown.igst_paise,
        "total_paise": breakdown.total_paise,
        "customer_gstin": customer_gstin,
        "customer_legal_name": options.customer_legal_name,
        "customer_address": options.customer_address,
        "tax_treatment_note": options.tax_note if needs_review else None,
    }
    return (
        True,
        "Tax Invoice",
        None,
        tax_block,
        breakdown.taxable_paise,
        breakdown.cgst_paise,
        breakdown.sgst_paise,
        breakdown.igst_paise,
        breakdown.total_paise,
    )


def _options_to_dict(options: InvoiceOptionsMixin) -> dict[str, Any]:
    return options.model_dump(mode="json")


def _build_invoice_snapshot(
    *,
    booking: Booking,
    cfg: InvoicingConfig,
    site: SiteSettings | None,
    issue_date: date,
    options: InvoiceOptionsMixin,
    replaces_number: str | None = None,
) -> tuple[dict[str, Any], bool, int, int, int, int, int]:
    if booking.status not in _INVOICE_ELIGIBLE_STATUSES:
        reason = _INVOICE_BLOCKED_LABELS.get(
            booking.status, f"Booking in status {booking.status} cannot be invoiced."
        )
        raise ConflictError(reason)

    totals, captured, _ = _booking_totals(booking, issue_date=issue_date)
    lines, discounts = _invoice_lines_and_discounts(booking)
    is_gst, title, tax_note_line, tax_block, taxable, cgst, sgst, igst, total_paise = (
        _resolve_invoice_tax(
            cfg=cfg,
            booking=booking,
            captured=captured,
            issue_date=issue_date,
            options=options,
        )
    )
    customer = {
        "name": booking.lead_name,
        "phone": booking.lead_phone,
        "email": booking.lead_email,
        "gstin": tax_block["customer_gstin"] if tax_block else None,
        "legal_name": options.customer_legal_name,
        "address": options.customer_address,
    }
    fy_start = fy_start_year_for(issue_date)
    snapshot: dict[str, Any] = {
        "schema_version": 1,
        "title": title,
        "subtitle": None,
        "business": _business_snapshot(cfg, site),
        "customer": customer,
        "booking_reference": booking.public_reference,
        "trip": _trip_snapshot(booking),
        "lines": lines,
        "discounts": discounts,
        "totals": totals,
        "tax": tax_block,
        "tax_note_line": tax_note_line,
        "fy_label": fy_label(fy_start),
        "replaces_number": replaces_number,
        "notes": None,
    }
    return snapshot, is_gst, taxable, cgst, sgst, igst, total_paise


def _build_payment_receipt_snapshot(
    *,
    booking: Booking,
    payment: Payment,
    cfg: InvoicingConfig,
    site: SiteSettings | None,
    issue_date: date,
    replaces_number: str | None = None,
) -> dict[str, Any]:
    if payment.status != "CAPTURED":
        raise ConflictError("Receipts can only be issued for captured payments.")

    totals, captured, _ = _booking_totals(booking, issue_date=issue_date)
    subtitle: str | None = None
    description: str | None = None

    if payment.purpose == PaymentPurpose.ADDONS.value:
        title = "Payment receipt"
        subtitle = "Gear add-ons"
        description = "Gear add-ons"
    else:
        non_addons = [p for p in captured if p.purpose != PaymentPurpose.ADDONS.value]
        captured_addons_paise = sum(
            p.amount_paise for p in captured if p.purpose == PaymentPurpose.ADDONS.value
        )
        trip_amount_paise = max(0, booking.total_amount_inr * 100 - captured_addons_paise)
        first_id = non_addons[0].id if non_addons else payment.id
        if payment.id == first_id:
            if payment.amount_paise < trip_amount_paise:
                title = "Advance payment receipt"
            else:
                title = "Payment receipt"
        else:
            title = "Balance payment receipt"

    fy_start = fy_start_year_for(issue_date)
    return {
        "schema_version": 1,
        "title": title,
        "subtitle": subtitle,
        "business": _business_snapshot(cfg, site),
        "customer": {
            "name": booking.lead_name,
            "phone": booking.lead_phone,
            "email": booking.lead_email,
            "gstin": None,
            "legal_name": None,
            "address": None,
        },
        "booking_reference": booking.public_reference,
        "trip": _trip_snapshot(booking),
        "lines": [],
        "discounts": [],
        "totals": totals,
        "tax": None,
        "tax_note_line": None,
        "fy_label": fy_label(fy_start),
        "replaces_number": replaces_number,
        "notes": None,
        "receipt": {
            "amount_paise": payment.amount_paise,
            "date_received": _to_ist_date(payment.captured_at or payment.created_at).isoformat(),
            "method_label": _payment_method_label(payment.provider),
            "reference": _customer_reference(
                payment.provider_payment_id or payment.provider_order_id
            ),
            "description": description,
        },
    }


def _build_refund_receipt_snapshot(
    *,
    booking: Booking,
    refund: Refund,
    cfg: InvoicingConfig,
    site: SiteSettings | None,
    issue_date: date,
    replaces_number: str | None = None,
) -> dict[str, Any]:
    if refund.status != "PROCESSED":
        raise ConflictError("Refund receipts can only be issued for processed refunds.")
    orig_payment = next((p for p in booking.payments if p.id == refund.payment_id), None)
    totals, _, _ = _booking_totals(booking, issue_date=issue_date)
    fy_start = fy_start_year_for(issue_date)
    return {
        "schema_version": 1,
        "title": "Refund receipt",
        "subtitle": None,
        "business": _business_snapshot(cfg, site),
        "customer": {
            "name": booking.lead_name,
            "phone": booking.lead_phone,
            "email": booking.lead_email,
            "gstin": None,
            "legal_name": None,
            "address": None,
        },
        "booking_reference": booking.public_reference,
        "trip": _trip_snapshot(booking),
        "lines": [],
        "discounts": [],
        "totals": totals,
        "tax": None,
        "tax_note_line": None,
        "fy_label": fy_label(fy_start),
        "replaces_number": replaces_number,
        "notes": None,
        "refund": {
            "amount_paise": refund.amount_paise,
            "date_processed": _to_ist_date(refund.processed_at or refund.created_at).isoformat(),
            "original_method_label": (
                _payment_method_label(orig_payment.provider) if orig_payment else "Original method"
            ),
            # Set when staff returned the money themselves instead of through Razorpay.
            "paid_by_label": (
                _payment_method_label(f"offline_{refund.method.lower()}") if refund.method else None
            ),
            "reference": _customer_reference(refund.provider_refund_id),
            "reason": refund.reason,
        },
    }


# ---------------------------------------------------------------------------
# Helpers for loading bookings & mapping items
# ---------------------------------------------------------------------------


async def _lock_booking_full(db: AsyncSession, booking_id: uuid.UUID) -> Booking:
    booking = (
        await db.execute(
            select(Booking)
            .options(
                selectinload(Booking.batch).selectinload(Batch.trip),
                selectinload(Booking.payments),
                selectinload(Booking.refunds),
            )
            .where(Booking.id == booking_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
    ).scalar_one_or_none()
    if booking is None:
        raise NotFoundError("Booking was not found.")
    return booking


async def _live_invoice_for_booking(
    db: AsyncSession, booking_id: uuid.UUID
) -> BillingDocument | None:
    return await db.scalar(
        select(BillingDocument).where(
            BillingDocument.booking_id == booking_id,
            BillingDocument.kind == BillingDocumentKind.INVOICE.value,
            BillingDocument.state != BillingDocumentState.VOID.value,
        )
    )


async def _latest_void_for_subject(
    db: AsyncSession,
    *,
    booking_id: uuid.UUID,
    kind: str,
    payment_id: uuid.UUID | None = None,
    refund_id: uuid.UUID | None = None,
) -> BillingDocument | None:
    stmt = select(BillingDocument).where(
        BillingDocument.booking_id == booking_id,
        BillingDocument.kind == kind,
        BillingDocument.state == BillingDocumentState.VOID.value,
    )
    if payment_id is not None:
        stmt = stmt.where(BillingDocument.payment_id == payment_id)
    if refund_id is not None:
        stmt = stmt.where(BillingDocument.refund_id == refund_id)
    return await db.scalar(
        stmt.order_by(BillingDocument.voided_at.desc(), BillingDocument.created_at.desc()).limit(1)
    )


def _compute_payment_status_value(
    *, total_paise: int, paid_paise: int, refunded_paise: int
) -> PaymentStatusLiteral:
    if refunded_paise > 0 and refunded_paise >= paid_paise:
        return "REFUNDED"
    if refunded_paise > 0:
        return "PARTIALLY_REFUNDED"
    if paid_paise <= 0:
        return "UNPAID"
    if paid_paise < total_paise:
        return "PARTIALLY_PAID"
    return "PAID"


async def _hydrate_document_items(
    db: AsyncSession, docs: list[BillingDocument]
) -> list[BillingDocumentItem]:
    if not docs:
        return []
    booking_ids = list({d.booking_id for d in docs})
    doc_ids = [d.id for d in docs]
    replaces_ids = list({d.replaces_document_id for d in docs if d.replaces_document_id})

    meta_rows = (
        await db.execute(
            select(
                Booking.id,
                Booking.public_reference,
                Booking.lead_name,
                Booking.total_amount_inr,
                Batch.batch_code,
                Trip.title,
                Booking.seat_count,
                Booking.status,
            )
            .join(Batch, Batch.id == Booking.batch_id)
            .join(Trip, Trip.id == Batch.trip_id)
            .where(Booking.id.in_(booking_ids))
        )
    ).all()
    booking_meta = {
        bid: (ref, name, int(total_inr) * 100, bcode, ttitle, seats, bstatus)
        for bid, ref, name, total_inr, bcode, ttitle, seats, bstatus in meta_rows
    }

    paid_rows = (
        await db.execute(
            select(Payment.booking_id, func.coalesce(func.sum(Payment.amount_paise), 0))
            .where(Payment.booking_id.in_(booking_ids), Payment.status == "CAPTURED")
            .group_by(Payment.booking_id)
        )
    ).all()
    paid_map = {bid: int(amt) for bid, amt in paid_rows}

    ref_rows = (
        await db.execute(
            select(Refund.booking_id, func.coalesce(func.sum(Refund.amount_paise), 0))
            .where(Refund.booking_id.in_(booking_ids), Refund.status == "PROCESSED")
            .group_by(Refund.booking_id)
        )
    ).all()
    ref_map = {bid: int(amt) for bid, amt in ref_rows}

    credit_rows = await db.execute(
        select(
            Booking.id,
            Booking.credit_applied_paise
            + Booking.moved_in_paise
            - Booking.credit_issued_paise
            - Booking.moved_out_paise,
        ).where(Booking.id.in_(booking_ids))
    )
    credit_map = {bid: int(amt) for bid, amt in credit_rows.all()}

    replaces_numbers: dict[uuid.UUID, str] = {}
    if replaces_ids:
        rrows = (
            await db.execute(
                select(BillingDocument.id, BillingDocument.number).where(
                    BillingDocument.id.in_(replaces_ids)
                )
            )
        ).all()
        replaces_numbers = {rid: num for rid, num in rrows if num}

    replaced_by_rows = (
        await db.execute(
            select(BillingDocument.replaces_document_id, BillingDocument.number).where(
                BillingDocument.replaces_document_id.in_(doc_ids),
                BillingDocument.number.is_not(None),
            )
        )
    ).all()
    replaced_by_map = {
        old_id: num for old_id, num in replaced_by_rows if old_id is not None and num is not None
    }

    now = datetime.now(UTC)
    items: list[BillingDocumentItem] = []
    for doc in docs:
        ref, cname, booking_total_paise, bcode, ttitle, seats, bstatus = booking_meta[
            doc.booking_id
        ]
        paid = paid_map.get(doc.booking_id, 0) + credit_map.get(doc.booking_id, 0)
        refunded = ref_map.get(doc.booking_id, 0)
        pstatus = _compute_payment_status_value(
            total_paise=booking_total_paise, paid_paise=paid, refunded_paise=refunded
        )
        # The booking was repriced, transferred, resized or cancelled after the invoice was issued.
        issued_trip = (doc.snapshot or {}).get("trip") or {}
        is_outdated = (
            doc.kind == BillingDocumentKind.INVOICE.value
            and doc.state == BillingDocumentState.ISSUED.value
            and (
                doc.amount_paise != booking_total_paise
                or issued_trip.get("batch_code") != bcode
                or issued_trip.get("seat_count") != seats
                or bstatus not in _INVOICE_ELIGIBLE_STATUSES
            )
        )
        is_shared = bool(
            doc.share_token_hash
            and doc.state == BillingDocumentState.ISSUED.value
            and doc.share_expires_at is not None
            and _as_utc(doc.share_expires_at) > now
        )
        items.append(
            BillingDocumentItem(
                id=doc.id,
                kind=doc.kind,
                state=doc.state,
                number=doc.number,
                fy_start_year=doc.fy_start_year,
                booking_id=doc.booking_id,
                payment_id=doc.payment_id,
                refund_id=doc.refund_id,
                amount_paise=doc.amount_paise,
                taxable_paise=doc.taxable_paise,
                cgst_paise=doc.cgst_paise,
                sgst_paise=doc.sgst_paise,
                igst_paise=doc.igst_paise,
                is_gst=doc.is_gst,
                issue_date=doc.issue_date,
                issued_at=doc.issued_at,
                void_reason=doc.void_reason,
                voided_at=doc.voided_at,
                replaces_document_id=doc.replaces_document_id,
                replaces_number=(
                    replaces_numbers.get(doc.replaces_document_id)
                    if doc.replaces_document_id
                    else None
                ),
                replaced_by_number=replaced_by_map.get(doc.id),
                is_shared=is_shared,
                share_expires_at=doc.share_expires_at if is_shared else None,
                created_at=doc.created_at,
                booking_reference=ref,
                customer_name=cname,
                trip_title=ttitle,
                batch_code=bcode,
                payment_status=pstatus,
                is_outdated=is_outdated,
            )
        )
    return items


async def _hydrate_one(db: AsyncSession, doc: BillingDocument) -> BillingDocumentItem:
    return (await _hydrate_document_items(db, [doc]))[0]


# ---------------------------------------------------------------------------
# Issuing / Drafting / Preview / Void / Correct
# ---------------------------------------------------------------------------


async def preview_booking_invoice_pdf(
    db: AsyncSession,
    booking_id: uuid.UUID,
    payload: InvoiceIssueRequest,
    *,
    admin: AdminUser,
) -> tuple[bytes, str]:
    if payload.tax_treatment is not None and not _is_finance_or_super(admin):
        raise ForbiddenError("Only finance managers may set taxTreatment.")
    booking = (
        await db.execute(
            select(Booking)
            .options(
                selectinload(Booking.batch).selectinload(Batch.trip),
                selectinload(Booking.payments),
                selectinload(Booking.refunds),
            )
            .where(Booking.id == booking_id)
        )
    ).scalar_one_or_none()
    if booking is None:
        raise NotFoundError("Booking was not found.")
    cfg = await get_invoicing_config(db)
    site = await _load_site_settings(db)
    issue_date = today_ist()
    snapshot, _, _, _, _, _, _ = _build_invoice_snapshot(
        booking=booking,
        cfg=cfg,
        site=site,
        issue_date=issue_date,
        options=payload,
    )
    pdf = await render_billing_document_pdf(
        kind=BillingDocumentKind.INVOICE.value,
        state=BillingDocumentState.DRAFT.value,
        doc_number=None,
        issue_date=issue_date,
        void_reason=None,
        snapshot=snapshot,
    )
    return pdf, "draft.pdf"


async def create_or_get_booking_invoice(
    db: AsyncSession,
    booking_id: uuid.UUID,
    payload: InvoiceIssueRequest,
    *,
    admin: AdminUser,
) -> tuple[BillingDocumentItem, bool]:
    """Issue (or save draft) invoice for a booking. Returns (item, created_new)."""
    if payload.tax_treatment is not None and not _is_finance_or_super(admin):
        raise ForbiddenError("Only finance managers may set taxTreatment.")

    booking = await _lock_booking_full(db, booking_id)
    existing = await _live_invoice_for_booking(db, booking.id)
    if existing is not None:
        if existing.state == BillingDocumentState.DRAFT.value and not payload.as_draft:
            raise ConflictError(
                "A draft invoice already exists for this booking. Issue or delete the draft."
            )
        return await _hydrate_one(db, existing), False

    if booking.status not in _INVOICE_ELIGIBLE_STATUSES:
        reason = _INVOICE_BLOCKED_LABELS.get(
            booking.status, f"Booking in status {booking.status} cannot be invoiced."
        )
        raise ConflictError(reason)

    cfg = await get_invoicing_config(db)
    site = await _load_site_settings(db)
    prev_void = await _latest_void_for_subject(
        db, booking_id=booking.id, kind=BillingDocumentKind.INVOICE.value
    )
    issue_date = today_ist()

    if payload.as_draft:
        doc = BillingDocument(
            kind=BillingDocumentKind.INVOICE.value,
            state=BillingDocumentState.DRAFT.value,
            number=None,
            fy_start_year=None,
            booking_id=booking.id,
            amount_paise=booking.total_amount_inr * 100,
            is_gst=False,
            snapshot={"schema_version": 1, "options": _options_to_dict(payload)},
            replaces_document_id=prev_void.id if prev_void else None,
        )
        db.add(doc)
        try:
            await db.flush()
            _audit_doc(
                db,
                admin=admin,
                action="billing.document_drafted",
                doc_id=doc.id,
                kind=doc.kind,
                booking_id=booking.id,
            )
            await db.commit()
        except IntegrityError:
            await db.rollback()
            existing = await _live_invoice_for_booking(db, booking_id)
            if existing is None:
                raise
            return await _hydrate_one(db, existing), False
        await db.refresh(doc)
        return await _hydrate_one(db, doc), True

    # Issue immediately
    snapshot, is_gst, taxable, cgst, sgst, igst, total_paise = _build_invoice_snapshot(
        booking=booking,
        cfg=cfg,
        site=site,
        issue_date=issue_date,
        options=payload,
        replaces_number=prev_void.number if prev_void else None,
    )
    fy_start = fy_start_year_for(issue_date)
    try:
        number = await _next_document_number(db, cfg.invoice_prefix, fy_start)
        doc = BillingDocument(
            kind=BillingDocumentKind.INVOICE.value,
            state=BillingDocumentState.ISSUED.value,
            number=number,
            fy_start_year=fy_start,
            booking_id=booking.id,
            amount_paise=total_paise,
            taxable_paise=taxable,
            cgst_paise=cgst,
            sgst_paise=sgst,
            igst_paise=igst,
            is_gst=is_gst,
            snapshot=snapshot,
            issue_date=issue_date,
            issued_at=datetime.now(UTC),
            issued_by_admin_id=admin.id,
            replaces_document_id=prev_void.id if prev_void else None,
        )
        db.add(doc)
        await db.flush()
        _audit_doc(
            db,
            admin=admin,
            action="billing.document_issued",
            doc_id=doc.id,
            kind=doc.kind,
            booking_id=booking.id,
            number=doc.number,
            replaces_number=prev_void.number if prev_void else None,
        )
        await db.commit()
    except IntegrityError:
        await db.rollback()
        existing = await _live_invoice_for_booking(db, booking_id)
        if existing is None:
            raise
        return await _hydrate_one(db, existing), False

    await db.refresh(doc)
    return await _hydrate_one(db, doc), True


async def issue_draft_document(
    db: AsyncSession, doc_id: uuid.UUID, *, admin: AdminUser
) -> BillingDocumentItem:
    booking_id = await db.scalar(
        select(BillingDocument.booking_id).where(BillingDocument.id == doc_id)
    )
    if booking_id is None:
        raise NotFoundError("Document was not found.")

    booking = await _lock_booking_full(db, booking_id)
    doc = (
        await db.execute(
            select(BillingDocument)
            .where(BillingDocument.id == doc_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
    ).scalar_one_or_none()
    if doc is None:
        raise NotFoundError("Document was not found.")
    if doc.state != BillingDocumentState.DRAFT.value:
        raise ConflictError("Only draft invoices can be issued.")

    raw_opts = (doc.snapshot or {}).get("options") or {}
    options = InvoiceOptionsMixin.model_validate(raw_opts)
    replaces_number: str | None = None
    if doc.replaces_document_id is not None:
        replaces_number = await db.scalar(
            select(BillingDocument.number).where(BillingDocument.id == doc.replaces_document_id)
        )

    cfg = await get_invoicing_config(db)
    site = await _load_site_settings(db)
    issue_date = today_ist()
    snapshot, is_gst, taxable, cgst, sgst, igst, total_paise = _build_invoice_snapshot(
        booking=booking,
        cfg=cfg,
        site=site,
        issue_date=issue_date,
        options=options,
        replaces_number=replaces_number,
    )
    fy_start = fy_start_year_for(issue_date)
    number = await _next_document_number(db, cfg.invoice_prefix, fy_start)

    doc.state = BillingDocumentState.ISSUED.value
    doc.number = number
    doc.fy_start_year = fy_start
    doc.amount_paise = total_paise
    doc.taxable_paise = taxable
    doc.cgst_paise = cgst
    doc.sgst_paise = sgst
    doc.igst_paise = igst
    doc.is_gst = is_gst
    doc.snapshot = snapshot
    doc.issue_date = issue_date
    doc.issued_at = datetime.now(UTC)
    doc.issued_by_admin_id = admin.id

    _audit_doc(
        db,
        admin=admin,
        action="billing.document_issued",
        doc_id=doc.id,
        kind=doc.kind,
        booking_id=booking.id,
        number=doc.number,
        replaces_number=replaces_number,
    )
    await db.commit()
    await db.refresh(doc)
    return await _hydrate_one(db, doc)


async def delete_draft_document(
    db: AsyncSession, doc_id: uuid.UUID, *, admin: AdminUser
) -> None:
    doc = (
        await db.execute(
            select(BillingDocument)
            .where(BillingDocument.id == doc_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
    ).scalar_one_or_none()
    if doc is None:
        raise NotFoundError("Document was not found.")
    if doc.state != BillingDocumentState.DRAFT.value:
        raise ConflictError("Only draft invoices can be deleted. Issued documents must be voided.")
    _audit_doc(
        db,
        admin=admin,
        action="billing.document_draft_deleted",
        doc_id=doc.id,
        kind=doc.kind,
        booking_id=doc.booking_id,
    )
    await db.execute(delete(BillingDocument).where(BillingDocument.id == doc.id))
    await db.commit()


async def void_document(
    db: AsyncSession,
    doc_id: uuid.UUID,
    payload: DocumentVoidRequest,
    *,
    admin: AdminUser,
) -> BillingDocumentItem:
    doc = (
        await db.execute(
            select(BillingDocument)
            .where(BillingDocument.id == doc_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
    ).scalar_one_or_none()
    if doc is None:
        raise NotFoundError("Document was not found.")
    if doc.state != BillingDocumentState.ISSUED.value:
        raise ConflictError("Only issued documents can be voided.")

    doc.state = BillingDocumentState.VOID.value
    doc.void_reason = payload.reason
    doc.voided_at = datetime.now(UTC)
    doc.voided_by_admin_id = admin.id
    doc.share_token_hash = None
    doc.share_expires_at = None

    _audit_doc(
        db,
        admin=admin,
        action="billing.document_voided",
        doc_id=doc.id,
        kind=doc.kind,
        booking_id=doc.booking_id,
        number=doc.number,
        reason=payload.reason,
    )
    await db.commit()
    await db.refresh(doc)
    return await _hydrate_one(db, doc)


async def correct_invoice(
    db: AsyncSession,
    doc_id: uuid.UUID,
    payload: DocumentCorrectRequest,
    *,
    admin: AdminUser,
) -> BillingDocumentItem:
    booking_id = await db.scalar(
        select(BillingDocument.booking_id).where(BillingDocument.id == doc_id)
    )
    if booking_id is None:
        raise NotFoundError("Document was not found.")

    booking = await _lock_booking_full(db, booking_id)
    old_doc = (
        await db.execute(
            select(BillingDocument)
            .where(BillingDocument.id == doc_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
    ).scalar_one_or_none()
    if old_doc is None:
        raise NotFoundError("Document was not found.")
    if old_doc.kind != BillingDocumentKind.INVOICE.value:
        raise ConflictError("Only invoices can be corrected.")
    if old_doc.state != BillingDocumentState.ISSUED.value:
        raise ConflictError("Only issued invoices can be corrected.")

    # Validate & build the replacement snapshot BEFORE mutating old_doc.
    cfg = await get_invoicing_config(db)
    site = await _load_site_settings(db)
    issue_date = today_ist()
    snapshot, is_gst, taxable, cgst, sgst, igst, total_paise = _build_invoice_snapshot(
        booking=booking,
        cfg=cfg,
        site=site,
        issue_date=issue_date,
        options=payload,
        replaces_number=old_doc.number,
    )

    now = datetime.now(UTC)
    old_doc.state = BillingDocumentState.VOID.value
    old_doc.void_reason = payload.reason
    old_doc.voided_at = now
    old_doc.voided_by_admin_id = admin.id
    old_doc.share_token_hash = None
    old_doc.share_expires_at = None
    await db.flush()

    fy_start = fy_start_year_for(issue_date)
    new_number = await _next_document_number(db, cfg.invoice_prefix, fy_start)
    new_doc = BillingDocument(
        kind=BillingDocumentKind.INVOICE.value,
        state=BillingDocumentState.ISSUED.value,
        number=new_number,
        fy_start_year=fy_start,
        booking_id=booking.id,
        amount_paise=total_paise,
        taxable_paise=taxable,
        cgst_paise=cgst,
        sgst_paise=sgst,
        igst_paise=igst,
        is_gst=is_gst,
        snapshot=snapshot,
        issue_date=issue_date,
        issued_at=now,
        issued_by_admin_id=admin.id,
        replaces_document_id=old_doc.id,
    )
    db.add(new_doc)
    await db.flush()

    _audit_doc(
        db,
        admin=admin,
        action="billing.document_voided",
        doc_id=old_doc.id,
        kind=old_doc.kind,
        booking_id=booking.id,
        number=old_doc.number,
        reason=payload.reason,
    )
    _audit_doc(
        db,
        admin=admin,
        action="billing.document_corrected",
        doc_id=new_doc.id,
        kind=new_doc.kind,
        booking_id=booking.id,
        number=new_doc.number,
        reason=payload.reason,
        replaces_number=old_doc.number,
    )
    await db.commit()
    await db.refresh(new_doc)
    return await _hydrate_one(db, new_doc)


# ---------------------------------------------------------------------------
# Payment & refund receipts
# ---------------------------------------------------------------------------


async def create_or_get_payment_receipt(
    db: AsyncSession, payment_id: uuid.UUID, *, admin: AdminUser
) -> tuple[BillingDocumentItem, bool]:
    booking_id = await db.scalar(select(Payment.booking_id).where(Payment.id == payment_id))
    if booking_id is None:
        raise NotFoundError("Payment was not found.")

    booking = await _lock_booking_full(db, booking_id)
    existing = await db.scalar(
        select(BillingDocument).where(
            BillingDocument.payment_id == payment_id,
            BillingDocument.state != BillingDocumentState.VOID.value,
        )
    )
    if existing is not None:
        return await _hydrate_one(db, existing), False

    payment = next((p for p in booking.payments if p.id == payment_id), None)
    if payment is None:
        raise NotFoundError("Payment was not found.")

    cfg = await get_invoicing_config(db)
    site = await _load_site_settings(db)
    prev_void = await _latest_void_for_subject(
        db,
        booking_id=booking.id,
        kind=BillingDocumentKind.PAYMENT_RECEIPT.value,
        payment_id=payment.id,
    )
    issue_date = today_ist()
    snapshot = _build_payment_receipt_snapshot(
        booking=booking,
        payment=payment,
        cfg=cfg,
        site=site,
        issue_date=issue_date,
        replaces_number=prev_void.number if prev_void else None,
    )
    fy_start = fy_start_year_for(issue_date)
    try:
        number = await _next_document_number(db, cfg.receipt_prefix, fy_start)
        doc = BillingDocument(
            kind=BillingDocumentKind.PAYMENT_RECEIPT.value,
            state=BillingDocumentState.ISSUED.value,
            number=number,
            fy_start_year=fy_start,
            booking_id=booking.id,
            payment_id=payment.id,
            amount_paise=payment.amount_paise,
            is_gst=False,
            snapshot=snapshot,
            issue_date=issue_date,
            issued_at=datetime.now(UTC),
            issued_by_admin_id=admin.id,
            replaces_document_id=prev_void.id if prev_void else None,
        )
        db.add(doc)
        await db.flush()
        _audit_doc(
            db,
            admin=admin,
            action="billing.document_issued",
            doc_id=doc.id,
            kind=doc.kind,
            booking_id=booking.id,
            number=doc.number,
            replaces_number=prev_void.number if prev_void else None,
        )
        await db.commit()
    except IntegrityError:
        await db.rollback()
        existing = await db.scalar(
            select(BillingDocument).where(
                BillingDocument.payment_id == payment_id,
                BillingDocument.state != BillingDocumentState.VOID.value,
            )
        )
        if existing is None:
            raise
        return await _hydrate_one(db, existing), False

    await db.refresh(doc)
    return await _hydrate_one(db, doc), True


async def create_or_get_refund_receipt(
    db: AsyncSession, refund_id: uuid.UUID, *, admin: AdminUser
) -> tuple[BillingDocumentItem, bool]:
    booking_id = await db.scalar(select(Refund.booking_id).where(Refund.id == refund_id))
    if booking_id is None:
        raise NotFoundError("Refund was not found.")

    booking = await _lock_booking_full(db, booking_id)
    existing = await db.scalar(
        select(BillingDocument).where(
            BillingDocument.refund_id == refund_id,
            BillingDocument.state != BillingDocumentState.VOID.value,
        )
    )
    if existing is not None:
        return await _hydrate_one(db, existing), False

    refund = next((r for r in booking.refunds if r.id == refund_id), None)
    if refund is None:
        raise NotFoundError("Refund was not found.")

    cfg = await get_invoicing_config(db)
    site = await _load_site_settings(db)
    prev_void = await _latest_void_for_subject(
        db,
        booking_id=booking.id,
        kind=BillingDocumentKind.REFUND_RECEIPT.value,
        refund_id=refund.id,
    )
    issue_date = today_ist()
    snapshot = _build_refund_receipt_snapshot(
        booking=booking,
        refund=refund,
        cfg=cfg,
        site=site,
        issue_date=issue_date,
        replaces_number=prev_void.number if prev_void else None,
    )
    fy_start = fy_start_year_for(issue_date)
    try:
        number = await _next_document_number(db, cfg.receipt_prefix, fy_start)
        doc = BillingDocument(
            kind=BillingDocumentKind.REFUND_RECEIPT.value,
            state=BillingDocumentState.ISSUED.value,
            number=number,
            fy_start_year=fy_start,
            booking_id=booking.id,
            refund_id=refund.id,
            amount_paise=refund.amount_paise,
            is_gst=False,
            snapshot=snapshot,
            issue_date=issue_date,
            issued_at=datetime.now(UTC),
            issued_by_admin_id=admin.id,
            replaces_document_id=prev_void.id if prev_void else None,
        )
        db.add(doc)
        await db.flush()
        _audit_doc(
            db,
            admin=admin,
            action="billing.document_issued",
            doc_id=doc.id,
            kind=doc.kind,
            booking_id=booking.id,
            number=doc.number,
            replaces_number=prev_void.number if prev_void else None,
        )
        await db.commit()
    except IntegrityError:
        await db.rollback()
        existing = await db.scalar(
            select(BillingDocument).where(
                BillingDocument.refund_id == refund_id,
                BillingDocument.state != BillingDocumentState.VOID.value,
            )
        )
        if existing is None:
            raise
        return await _hydrate_one(db, existing), False

    await db.refresh(doc)
    return await _hydrate_one(db, doc), True


# ---------------------------------------------------------------------------
# Search, detail, booking docs, PDF, share
# ---------------------------------------------------------------------------


def _build_search_query(payload: BillingDocumentSearchRequest):
    paid_sub = (
        select(
            Payment.booking_id.label("booking_id"),
            func.coalesce(func.sum(Payment.amount_paise), 0).label("paid_paise"),
        )
        .where(Payment.status == "CAPTURED")
        .group_by(Payment.booking_id)
        .subquery()
    )
    refund_sub = (
        select(
            Refund.booking_id.label("booking_id"),
            func.coalesce(func.sum(Refund.amount_paise), 0).label("refunded_paise"),
        )
        .where(Refund.status == "PROCESSED")
        .group_by(Refund.booking_id)
        .subquery()
    )
    paid_expr = func.coalesce(paid_sub.c.paid_paise, 0)
    refunded_expr = func.coalesce(refund_sub.c.refunded_paise, 0)
    total_paise_expr = Booking.total_amount_inr * 100

    live_payment_status = case(
        (and_(refunded_expr > 0, refunded_expr >= paid_expr), "REFUNDED"),
        (refunded_expr > 0, "PARTIALLY_REFUNDED"),
        (paid_expr <= 0, "UNPAID"),
        (paid_expr < total_paise_expr, "PARTIALLY_PAID"),
        else_="PAID",
    )

    stmt = (
        select(BillingDocument)
        .join(Booking, Booking.id == BillingDocument.booking_id)
        .join(Batch, Batch.id == Booking.batch_id)
        .join(Trip, Trip.id == Batch.trip_id)
        .outerjoin(paid_sub, paid_sub.c.booking_id == Booking.id)
        .outerjoin(refund_sub, refund_sub.c.booking_id == Booking.id)
    )
    if payload.q:
        pattern = like_pattern(payload.q)
        stmt = stmt.where(
            or_(
                BillingDocument.number.ilike(pattern, escape="\\"),
                Booking.public_reference.ilike(pattern, escape="\\"),
                Booking.lead_name.ilike(pattern, escape="\\"),
                Booking.lead_phone.ilike(pattern, escape="\\"),
            )
        )
    if payload.kind:
        stmt = stmt.where(BillingDocument.kind == payload.kind)
    if payload.state:
        stmt = stmt.where(BillingDocument.state == payload.state)
    if payload.payment_status:
        stmt = stmt.where(live_payment_status == payload.payment_status)
    if payload.date_from:
        stmt = stmt.where(BillingDocument.issue_date >= payload.date_from)
    if payload.date_to:
        stmt = stmt.where(BillingDocument.issue_date <= payload.date_to)
    if payload.trip_id:
        stmt = stmt.where(Batch.trip_id == payload.trip_id)
    if payload.batch_id:
        stmt = stmt.where(Booking.batch_id == payload.batch_id)
    if payload.booking_id:
        stmt = stmt.where(BillingDocument.booking_id == payload.booking_id)
    return stmt


async def search_billing_documents(
    db: AsyncSession, payload: BillingDocumentSearchRequest
) -> BillingSearchResponse:
    base = _build_search_query(payload)
    sub = base.subquery()
    doc_alias = aliased(BillingDocument, sub)

    summary_row = (
        await db.execute(
            select(
                func.count(doc_alias.id),
                func.coalesce(
                    func.sum(
                        case(
                            (
                                and_(
                                    doc_alias.kind == BillingDocumentKind.INVOICE.value,
                                    doc_alias.state == BillingDocumentState.ISSUED.value,
                                ),
                                doc_alias.amount_paise,
                            ),
                            else_=0,
                        )
                    ),
                    0,
                ),
                func.coalesce(
                    func.sum(
                        case(
                            (
                                and_(
                                    doc_alias.kind == BillingDocumentKind.PAYMENT_RECEIPT.value,
                                    doc_alias.state == BillingDocumentState.ISSUED.value,
                                ),
                                doc_alias.amount_paise,
                            ),
                            else_=0,
                        )
                    ),
                    0,
                ),
                func.coalesce(
                    func.sum(
                        case(
                            (
                                and_(
                                    doc_alias.kind == BillingDocumentKind.REFUND_RECEIPT.value,
                                    doc_alias.state == BillingDocumentState.ISSUED.value,
                                ),
                                doc_alias.amount_paise,
                            ),
                            else_=0,
                        )
                    ),
                    0,
                ),
                func.coalesce(
                    func.sum(
                        case(
                            (
                                and_(
                                    doc_alias.kind == BillingDocumentKind.INVOICE.value,
                                    doc_alias.state == BillingDocumentState.ISSUED.value,
                                    doc_alias.is_gst.is_(True),
                                ),
                                doc_alias.cgst_paise + doc_alias.sgst_paise + doc_alias.igst_paise,
                            ),
                            else_=0,
                        )
                    ),
                    0,
                ),
            )
        )
    ).one()

    total = int(summary_row[0] or 0)
    summary = BillingSearchSummary(
        invoiced_paise=int(summary_row[1] or 0),
        received_paise=int(summary_row[2] or 0),
        refunded_paise=int(summary_row[3] or 0),
        tax_paise=int(summary_row[4] or 0),
    )

    offset = (payload.page - 1) * payload.page_size
    docs = list(
        (
            await db.execute(
                base.order_by(BillingDocument.created_at.desc(), BillingDocument.id.desc())
                .offset(offset)
                .limit(payload.page_size)
            )
        ).scalars()
    )
    items = await _hydrate_document_items(db, docs)
    return BillingSearchResponse(
        items=items,
        total=total,
        page=payload.page,
        page_size=payload.page_size,
        summary=summary,
    )


async def export_billing_documents_items(
    db: AsyncSession, payload: BillingDocumentSearchRequest
) -> list[BillingDocumentItem]:
    base = _build_search_query(payload).order_by(
        BillingDocument.issue_date.desc(), BillingDocument.created_at.desc()
    )
    docs = list((await db.execute(base)).scalars())
    return await _hydrate_document_items(db, docs)


async def get_document_detail(
    db: AsyncSession, doc_id: uuid.UUID
) -> BillingDocumentDetailResponse:
    doc = await db.get(BillingDocument, doc_id)
    if doc is None:
        raise NotFoundError("Document was not found.")
    item = await _hydrate_one(db, doc)

    payments = list(
        (
            await db.execute(
                select(Payment)
                .where(Payment.booking_id == doc.booking_id, Payment.status == "CAPTURED")
                .order_by(Payment.captured_at.asc(), Payment.created_at.asc())
            )
        ).scalars()
    )
    refunds = list(
        (
            await db.execute(
                select(Refund)
                .where(Refund.booking_id == doc.booking_id, Refund.status == "PROCESSED")
                .order_by(Refund.processed_at.asc(), Refund.created_at.asc())
            )
        ).scalars()
    )
    audits = list(
        (
            await db.execute(
                select(AuditLog)
                .where(
                    AuditLog.resource_type == "billing_document",
                    AuditLog.resource_id == str(doc.id),
                )
                .order_by(AuditLog.created_at.desc())
            )
        ).scalars()
    )
    admin_ids = {a.actor_admin_id for a in audits if a.actor_admin_id is not None}
    admin_names: dict[uuid.UUID, str] = {}
    if admin_ids:
        rows = (
            await db.execute(
                select(AdminUser.id, AdminUser.full_name).where(AdminUser.id.in_(admin_ids))
            )
        ).all()
        admin_names = {aid: name for aid, name in rows}

    return BillingDocumentDetailResponse(
        item=item,
        snapshot=doc.snapshot,
        payments=[
            BillingPaymentHistoryRow(
                id=p.id,
                purpose=p.purpose,
                method=_payment_method_label(p.provider),
                reference=p.provider_payment_id or p.provider_order_id,
                amount_paise=p.amount_paise,
                captured_at=p.captured_at or p.created_at,
            )
            for p in payments
        ],
        refunds=[
            BillingRefundHistoryRow(
                id=r.id,
                payment_id=r.payment_id,
                reference=r.provider_refund_id,
                reason=r.reason,
                amount_paise=r.amount_paise,
                processed_at=r.processed_at or r.created_at,
            )
            for r in refunds
        ],
        audit_history=[
            BillingAuditHistoryRow(
                action=a.action,
                at=a.created_at,
                admin_name=admin_names.get(a.actor_admin_id) if a.actor_admin_id else None,
                reason=(a.details or {}).get("reason"),
            )
            for a in audits
        ],
    )


async def get_booking_documents(
    db: AsyncSession, booking_id: uuid.UUID, *, admin: AdminUser
) -> BookingDocumentsResponse:
    booking = (
        await db.execute(
            select(Booking)
            .options(selectinload(Booking.payments), selectinload(Booking.refunds))
            .where(Booking.id == booking_id)
        )
    ).scalar_one_or_none()
    if booking is None:
        raise NotFoundError("Booking was not found.")
    await ensure_batch_access(db, admin, booking.batch_id)

    leader_view = is_batch_scoped(admin)
    stmt = select(BillingDocument).where(BillingDocument.booking_id == booking.id)
    if leader_view:
        stmt = stmt.where(
            BillingDocument.kind == BillingDocumentKind.PAYMENT_RECEIPT.value,
            BillingDocument.state == BillingDocumentState.ISSUED.value,
        )
    docs = list(
        (
            await db.execute(
                stmt.order_by(BillingDocument.created_at.desc(), BillingDocument.id.desc())
            )
        ).scalars()
    )
    items = await _hydrate_document_items(db, docs)

    live_by_payment: dict[uuid.UUID, uuid.UUID] = {}
    live_by_refund: dict[uuid.UUID, uuid.UUID] = {}
    has_live_invoice = False
    for d in docs:
        if d.state != BillingDocumentState.VOID.value:
            if d.kind == BillingDocumentKind.INVOICE.value:
                has_live_invoice = True
            elif d.payment_id is not None:
                live_by_payment[d.payment_id] = d.id
            elif d.refund_id is not None:
                live_by_refund[d.refund_id] = d.id

    eligible_payments = [
        BookingEligiblePayment(
            id=p.id,
            purpose=p.purpose,
            method=_payment_method_label(p.provider),
            reference=p.provider_payment_id or p.provider_order_id,
            amount_paise=p.amount_paise,
            captured_at=p.captured_at or p.created_at,
            live_document_id=live_by_payment.get(p.id),
        )
        for p in sorted(
            (p for p in booking.payments if p.status == "CAPTURED"),
            key=lambda p: (_as_utc(p.captured_at or p.created_at), str(p.id)),
        )
    ]
    eligible_refunds: list[BookingEligibleRefund] = []
    if not leader_view:
        eligible_refunds = [
            BookingEligibleRefund(
                id=r.id,
                payment_id=r.payment_id,
                reference=r.provider_refund_id,
                reason=r.reason,
                amount_paise=r.amount_paise,
                processed_at=r.processed_at or r.created_at,
                live_document_id=live_by_refund.get(r.id),
            )
            for r in sorted(
                (r for r in booking.refunds if r.status == "PROCESSED"),
                key=lambda r: (_as_utc(r.processed_at or r.created_at), str(r.id)),
            )
        ]

    if leader_view:
        can_invoice = False
        reason: str | None = "Your role cannot issue invoices."
    elif has_live_invoice:
        can_invoice = False
        reason = "An invoice already exists for this booking."
    elif booking.status not in _INVOICE_ELIGIBLE_STATUSES:
        can_invoice = False
        reason = _INVOICE_BLOCKED_LABELS.get(
            booking.status, f"Booking in status {booking.status} cannot be invoiced."
        )
    else:
        can_invoice = True
        reason = None

    return BookingDocumentsResponse(
        documents=items,
        payments=eligible_payments,
        refunds=eligible_refunds,
        can_invoice=can_invoice,
        cannot_invoice_reason=reason,
    )


async def get_document_pdf(
    db: AsyncSession, doc_id: uuid.UUID, *, admin: AdminUser
) -> tuple[bytes, str]:
    doc = await db.get(BillingDocument, doc_id)
    if doc is None:
        raise NotFoundError("Document was not found.")

    if is_batch_scoped(admin):
        if (
            doc.kind != BillingDocumentKind.PAYMENT_RECEIPT.value
            or doc.state != BillingDocumentState.ISSUED.value
        ):
            raise NotFoundError("Document was not found.")
        batch_id = await db.scalar(
            select(Booking.batch_id).where(Booking.id == doc.booking_id)
        )
        if batch_id is None:
            raise NotFoundError("Document was not found.")
        await ensure_batch_access(db, admin, batch_id, message="Document was not found.")

    if doc.state == BillingDocumentState.DRAFT.value:
        booking = (
            await db.execute(
                select(Booking)
                .options(
                    selectinload(Booking.batch).selectinload(Batch.trip),
                    selectinload(Booking.payments),
                    selectinload(Booking.refunds),
                )
                .where(Booking.id == doc.booking_id)
            )
        ).scalar_one()
        raw_opts = (doc.snapshot or {}).get("options") or {}
        options = InvoiceOptionsMixin.model_validate(raw_opts)
        replaces_number: str | None = None
        if doc.replaces_document_id is not None:
            replaces_number = await db.scalar(
                select(BillingDocument.number).where(
                    BillingDocument.id == doc.replaces_document_id
                )
            )
        cfg = await get_invoicing_config(db)
        site = await _load_site_settings(db)
        issue_date = today_ist()
        # Built live. When the invoice could not be issued as saved, say why instead of
        # showing a draft that differs from the final document.
        snapshot, _, _, _, _, _, _ = _build_invoice_snapshot(
            booking=booking,
            cfg=cfg,
            site=site,
            issue_date=issue_date,
            options=options,
            replaces_number=replaces_number,
        )
        pdf = await render_billing_document_pdf(
            kind=doc.kind,
            state=doc.state,
            doc_number=None,
            issue_date=issue_date,
            void_reason=None,
            snapshot=snapshot,
        )
        return pdf, billing_pdf_filename(None, doc.kind)

    # ISSUED or VOID: rendered strictly from the stored snapshot!
    pdf = await render_billing_document_pdf(
        kind=doc.kind,
        state=doc.state,
        doc_number=doc.number,
        issue_date=doc.issue_date,
        void_reason=doc.void_reason,
        snapshot=doc.snapshot or {},
        images=await _signatory_images(db, doc.snapshot or {}),
    )
    return pdf, billing_pdf_filename(doc.number, doc.kind)


async def share_document(
    db: AsyncSession, doc_id: uuid.UUID, *, admin: AdminUser
) -> DocumentShareResponse:
    doc = (
        await db.execute(
            select(BillingDocument)
            .where(BillingDocument.id == doc_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
    ).scalar_one_or_none()
    if doc is None:
        raise NotFoundError("Document was not found.")
    if doc.state != BillingDocumentState.ISSUED.value:
        raise ConflictError("Only issued documents can be shared.")

    raw_token = secrets.token_urlsafe(32)
    expires_at = datetime.now(UTC) + timedelta(days=SHARE_VALID_DAYS)
    doc.share_token_hash = _hash_share_token(raw_token)
    doc.share_expires_at = expires_at

    _audit_doc(
        db,
        admin=admin,
        action="billing.document_shared",
        doc_id=doc.id,
        kind=doc.kind,
        booking_id=doc.booking_id,
        number=doc.number,
    )
    await db.commit()
    return DocumentShareResponse(path=f"/document#{raw_token}", expires_at=expires_at)


async def unshare_document(
    db: AsyncSession, doc_id: uuid.UUID, *, admin: AdminUser
) -> None:
    doc = (
        await db.execute(
            select(BillingDocument)
            .where(BillingDocument.id == doc_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
    ).scalar_one_or_none()
    if doc is None:
        raise NotFoundError("Document was not found.")
    if doc.share_token_hash is None:
        return
    doc.share_token_hash = None
    doc.share_expires_at = None
    _audit_doc(
        db,
        admin=admin,
        action="billing.document_unshared",
        doc_id=doc.id,
        kind=doc.kind,
        booking_id=doc.booking_id,
        number=doc.number,
    )
    await db.commit()


async def open_shared_document_pdf(
    db: AsyncSession, raw_token: str, *, client_ip: str | None
) -> tuple[bytes, str]:
    settings = get_settings()
    document_open_rate_limiter.check(
        f"doc_open:{client_ip or 'unknown'}",
        max_attempts=settings.document_open_rate_limit_max_attempts,
        window_seconds=settings.document_open_rate_limit_window_seconds,
    )
    token_hash = _hash_share_token(raw_token)
    doc = await db.scalar(
        select(BillingDocument).where(BillingDocument.share_token_hash == token_hash)
    )
    now = datetime.now(UTC)
    if (
        doc is None
        or doc.state != BillingDocumentState.ISSUED.value
        or doc.share_expires_at is None
        or _as_utc(doc.share_expires_at) <= now
    ):
        raise NotFoundError("Document link is invalid or has expired.")

    pdf = await render_billing_document_pdf(
        kind=doc.kind,
        state=doc.state,
        doc_number=doc.number,
        issue_date=doc.issue_date,
        void_reason=None,
        snapshot=doc.snapshot or {},
        images=await _signatory_images(db, doc.snapshot or {}),
    )
    return pdf, billing_pdf_filename(doc.number, doc.kind)
