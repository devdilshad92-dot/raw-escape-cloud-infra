"""Non-binding sales quotations: server-computed totals, transitions, expiry, and PDF."""

import html
import secrets
import uuid
from datetime import UTC, date, datetime

from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession
from starlette.concurrency import run_in_threadpool

from app.core.clock import today_ist
from app.core.exceptions import AppError, ConflictError, NotFoundError
from app.core.phone import to_e164
from app.models import (
    AdminUser,
    AuditLog,
    Batch,
    Customer,
    EnquiryLead,
    LeadStatus,
    Quotation,
    QuotationStatus,
    SiteSettings,
    Trip,
)
from app.schemas.quotations import (
    QuotationCreateRequest,
    QuotationItemSchema,
    QuotationResponse,
    QuotationStatusUpdateRequest,
    QuotationUpdateRequest,
)
from app.services.customers import resolve_active_customer
from app.services.public_catalog import format_inr

_LIST_LIMIT = 300
_BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"

_ALLOWED_TRANSITIONS: dict[QuotationStatus, set[QuotationStatus]] = {
    QuotationStatus.DRAFT: {QuotationStatus.SENT},
    QuotationStatus.SENT: {QuotationStatus.ACCEPTED, QuotationStatus.DECLINED},
    QuotationStatus.ACCEPTED: set(),
    QuotationStatus.DECLINED: set(),
}

_QUOTABLE_LEAD_STATUSES = (
    LeadStatus.NEW.value,
    LeadStatus.CONTACTED.value,
    LeadStatus.QUALIFIED.value,
)


def _generate_reference() -> str:
    return f"QT-{''.join(secrets.choice(_BASE32_ALPHABET) for _ in range(8))}"


def _compute_total(items: list[dict[str, object]], discount_inr: int) -> int:
    subtotal = sum(int(i["quantity"]) * int(i["unitAmountInr"]) for i in items)  # type: ignore[arg-type]
    total = subtotal - discount_inr
    if total < 0:
        raise AppError(
            "Discount cannot exceed the sum of quotation items.",
            status_code=422,
            code="negative_quotation_total",
        )
    return total


def _serialize_items(items: list[QuotationItemSchema]) -> list[dict[str, object]]:
    return [
        {
            "label": item.label,
            "quantity": item.quantity,
            "unitAmountInr": item.unit_amount_inr,
        }
        for item in items
    ]


def _is_expired(quotation: Quotation) -> bool:
    return quotation.status == QuotationStatus.SENT.value and quotation.valid_until < today_ist()


def _to_response(
    quotation: Quotation,
    *,
    trip: Trip,
    batch: Batch | None,
) -> QuotationResponse:
    items = [QuotationItemSchema.model_validate(item) for item in (quotation.items or [])]
    return QuotationResponse(
        id=quotation.id,
        reference=quotation.reference,
        lead_id=quotation.lead_id,
        customer_id=quotation.customer_id,
        customer_name=quotation.customer_name,
        customer_phone=quotation.customer_phone,
        trip_id=quotation.trip_id,
        trip_title=trip.title,
        batch_id=quotation.batch_id,
        batch_code=batch.batch_code if batch else None,
        batch_start_date=batch.start_date if batch else None,
        batch_end_date=batch.end_date if batch else None,
        seat_count=quotation.seat_count,
        items=items,
        discount_inr=quotation.discount_inr,
        total_inr=quotation.total_inr,
        valid_until=quotation.valid_until,
        status=quotation.status,  # type: ignore[arg-type]
        expired=_is_expired(quotation),
        note=quotation.note,
        sent_at=quotation.sent_at,
        created_by_admin_id=quotation.created_by_admin_id,
        created_at=quotation.created_at,
        updated_at=quotation.updated_at,
    )


async def _resolve_customer_id(
    db: AsyncSession,
    *,
    lead: EnquiryLead | None,
    phone: str | None,
) -> uuid.UUID | None:
    if lead is not None and lead.customer_id is not None:
        cust = await db.get(Customer, lead.customer_id)
        if cust is not None:
            return (await resolve_active_customer(db, cust)).id
    e164 = to_e164(phone or "")
    if e164 is not None:
        cust = await db.scalar(select(Customer).where(Customer.phone == e164))
        if cust is not None:
            return (await resolve_active_customer(db, cust)).id
    return None


async def _validate_trip_and_batch(
    db: AsyncSession, trip_id: uuid.UUID, batch_id: uuid.UUID | None
) -> tuple[Trip, Batch | None]:
    trip = await db.get(Trip, trip_id)
    if trip is None:
        raise NotFoundError("Trip was not found.")
    batch = None
    if batch_id is not None:
        batch = await db.get(Batch, batch_id)
        if batch is None:
            raise NotFoundError("Batch was not found.")
        if batch.trip_id != trip.id:
            raise AppError(
                "Selected batch does not belong to the selected trip.",
                status_code=422,
                code="batch_trip_mismatch",
            )
    return trip, batch


async def _unique_reference(db: AsyncSession) -> str:
    for _ in range(5):
        candidate = _generate_reference()
        exists = await db.scalar(
            select(Quotation.id).where(Quotation.reference == candidate).limit(1)
        )
        if exists is None:
            return candidate
    raise ConflictError("Could not generate a unique quotation reference.")


async def create_quotation(
    db: AsyncSession,
    payload: QuotationCreateRequest,
    *,
    admin: AdminUser,
) -> QuotationResponse:
    trip, batch = await _validate_trip_and_batch(db, payload.trip_id, payload.batch_id)

    lead = None
    if payload.lead_id is not None:
        lead = await db.get(EnquiryLead, payload.lead_id)
        if lead is None:
            raise NotFoundError("Lead was not found.")

    serialized_items = _serialize_items(payload.items)
    total_inr = _compute_total(serialized_items, payload.discount_inr)
    customer_id = await _resolve_customer_id(db, lead=lead, phone=payload.customer_phone)

    quotation = Quotation(
        reference=await _unique_reference(db),
        lead_id=lead.id if lead else None,
        customer_id=customer_id,
        customer_name=payload.customer_name,
        customer_phone=payload.customer_phone,
        trip_id=trip.id,
        batch_id=batch.id if batch else None,
        seat_count=payload.seat_count,
        items=serialized_items,
        discount_inr=payload.discount_inr,
        total_inr=total_inr,
        valid_until=payload.valid_until,
        status=QuotationStatus.DRAFT.value,
        note=payload.note,
        created_by_admin_id=admin.id,
    )
    db.add(quotation)
    await db.flush()
    db.add(
        AuditLog(
            actor_admin_id=admin.id,
            action="quotation.created",
            resource_type="quotation",
            resource_id=str(quotation.id),
            details={"reference": quotation.reference, "lead_id": str(lead.id) if lead else None},
        )
    )
    await db.commit()
    await db.refresh(quotation)
    return _to_response(quotation, trip=trip, batch=batch)


async def list_quotations(
    db: AsyncSession,
    *,
    lead_id: uuid.UUID | None = None,
    status: str | None = None,
) -> list[QuotationResponse]:
    stmt = (
        select(Quotation, Trip, Batch)
        .join(Trip, Trip.id == Quotation.trip_id)
        .outerjoin(Batch, Batch.id == Quotation.batch_id)
        .order_by(Quotation.created_at.desc(), Quotation.id.desc())
        .limit(_LIST_LIMIT)
    )
    if lead_id is not None:
        stmt = stmt.where(Quotation.lead_id == lead_id)
    if status is not None:
        stmt = stmt.where(Quotation.status == status)
    rows = (await db.execute(stmt)).all()
    return [_to_response(q, trip=trip, batch=batch) for q, trip, batch in rows]


async def get_quotation(
    db: AsyncSession, quotation_id: uuid.UUID
) -> QuotationResponse:
    row = (
        await db.execute(
            select(Quotation, Trip, Batch)
            .join(Trip, Trip.id == Quotation.trip_id)
            .outerjoin(Batch, Batch.id == Quotation.batch_id)
            .where(Quotation.id == quotation_id)
        )
    ).first()
    if row is None:
        raise NotFoundError("Quotation was not found.")
    q, trip, batch = row
    return _to_response(q, trip=trip, batch=batch)


async def update_quotation(
    db: AsyncSession,
    quotation_id: uuid.UUID,
    payload: QuotationUpdateRequest,
    *,
    admin: AdminUser,
) -> QuotationResponse:
    # Locked so an edit cannot slip in after the quote has been sent.
    quotation = (
        await db.execute(
            select(Quotation)
            .where(Quotation.id == quotation_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
    ).scalar_one_or_none()
    if quotation is None:
        raise NotFoundError("Quotation was not found.")
    if quotation.status != QuotationStatus.DRAFT.value:
        raise ConflictError("Only DRAFT quotations can be edited.")

    changes = payload.model_dump(exclude_unset=True)
    target_trip_id = changes.get("trip_id") or quotation.trip_id
    target_batch_id = changes.get("batch_id", quotation.batch_id)
    trip, batch = await _validate_trip_and_batch(db, target_trip_id, target_batch_id)

    if "customer_name" in changes and changes["customer_name"] is not None:
        quotation.customer_name = changes["customer_name"]
    if "customer_phone" in changes:
        quotation.customer_phone = changes["customer_phone"]
        lead = await db.get(EnquiryLead, quotation.lead_id) if quotation.lead_id else None
        quotation.customer_id = await _resolve_customer_id(
            db, lead=lead, phone=quotation.customer_phone
        )
    if "trip_id" in changes and changes["trip_id"] is not None:
        quotation.trip_id = trip.id
    if "batch_id" in changes:
        quotation.batch_id = batch.id if batch else None
    if "seat_count" in changes and changes["seat_count"] is not None:
        quotation.seat_count = changes["seat_count"]
    if "valid_until" in changes and changes["valid_until"] is not None:
        quotation.valid_until = changes["valid_until"]
    if "note" in changes:
        quotation.note = changes["note"]

    items = (
        _serialize_items(payload.items)
        if "items" in changes and payload.items is not None
        else list(quotation.items or [])
    )
    discount_inr = (
        changes["discount_inr"]
        if "discount_inr" in changes and changes["discount_inr"] is not None
        else quotation.discount_inr
    )
    quotation.items = items
    quotation.discount_inr = discount_inr
    quotation.total_inr = _compute_total(items, discount_inr)

    db.add(
        AuditLog(
            actor_admin_id=admin.id,
            action="quotation.updated",
            resource_type="quotation",
            resource_id=str(quotation.id),
            # Field names only: never names, phones, or note text.
            details={"fields": sorted(changes)},
        )
    )
    await db.commit()
    await db.refresh(quotation)
    return _to_response(quotation, trip=trip, batch=batch)


async def transition_quotation_status(
    db: AsyncSession,
    quotation_id: uuid.UUID,
    payload: QuotationStatusUpdateRequest,
    *,
    admin: AdminUser,
) -> QuotationResponse:
    quotation = (
        await db.execute(
            select(Quotation)
            .where(Quotation.id == quotation_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
    ).scalar_one_or_none()
    if quotation is None:
        raise NotFoundError("Quotation was not found.")

    current = QuotationStatus(quotation.status)
    target = QuotationStatus(payload.status)
    if target not in _ALLOWED_TRANSITIONS[current]:
        raise ConflictError(
            f"Cannot transition quotation from {current.value} to {target.value}."
        )
    if target == QuotationStatus.ACCEPTED and _is_expired(quotation):
        raise ConflictError("Expired quotations cannot be accepted.")

    if target == QuotationStatus.SENT and quotation.valid_until < today_ist():
        raise ConflictError("Set a valid-until date of today or later before sending.")

    quotation.status = target.value
    if target == QuotationStatus.SENT:
        quotation.sent_at = datetime.now(UTC)
        if quotation.lead_id is not None:
            await db.execute(
                update(EnquiryLead)
                .where(
                    EnquiryLead.id == quotation.lead_id,
                    EnquiryLead.status.in_(_QUOTABLE_LEAD_STATUSES),
                )
                .values(status=LeadStatus.QUOTED.value, updated_at=datetime.now(UTC))
            )

    db.add(
        AuditLog(
            actor_admin_id=admin.id,
            action="quotation.status_updated",
            resource_type="quotation",
            resource_id=str(quotation.id),
            details={"from": current.value, "to": target.value},
        )
    )
    await db.commit()
    return await get_quotation(db, quotation.id)


async def build_quotation_pdf(
    db: AsyncSession, quotation_id: uuid.UUID
) -> tuple[bytes, str]:
    """Render a WeasyPrint Quotation PDF (no GST wording, escapes all dynamic text)."""
    import weasyprint

    row = (
        await db.execute(
            select(Quotation, Trip, Batch)
            .join(Trip, Trip.id == Quotation.trip_id)
            .outerjoin(Batch, Batch.id == Quotation.batch_id)
            .where(Quotation.id == quotation_id)
        )
    ).first()
    if row is None:
        raise NotFoundError("Quotation was not found.")
    quotation, trip, batch = row

    site = await db.scalar(select(SiteSettings).order_by(SiteSettings.id.asc()).limit(1))
    company_name = html.escape(site.site_title if site and site.site_title else "Raw Escape")
    company_email = html.escape(site.contact_email) if site and site.contact_email else "—"
    company_phone = html.escape(site.contact_phone) if site and site.contact_phone else "—"

    def _day(value: date) -> str:
        return value.strftime("%d %b %Y")

    ref = html.escape(quotation.reference)
    customer_name = html.escape(quotation.customer_name)
    customer_phone = html.escape(quotation.customer_phone) if quotation.customer_phone else "—"
    trip_title = html.escape(trip.title)
    dates = (
        f"{_day(batch.start_date)} to {_day(batch.end_date)}"
        if batch
        else "To be scheduled"
    )
    valid_until = _day(quotation.valid_until)

    # Only a draft is marked; a sent quote should not show internal status words.
    draft_label = "<strong>DRAFT</strong>" if quotation.status == "DRAFT" else ""

    item_rows = []
    for item in quotation.items or []:
        label = html.escape(str(item.get("label", "")))
        qty = int(item.get("quantity", 0))
        unit = int(item.get("unitAmountInr", 0))
        line_total = qty * unit
        item_rows.append(
            f"<tr>"
            f"<td>{label}</td>"
            f"<td style='text-align:right'>{qty}</td>"
            f"<td style='text-align:right'>{format_inr(unit)}</td>"
            f"<td style='text-align:right'>{format_inr(line_total)}</td>"
            f"</tr>"
        )
    items_html = "".join(item_rows)

    discount_row = (
        "<tr><td>Discount</td>"
        f"<td style='text-align:right'>-{format_inr(quotation.discount_inr)}</td></tr>"
        if quotation.discount_inr > 0
        else ""
    )
    note_section = (
        f"<div class='note'><strong>Notes:</strong> {html.escape(quotation.note)}</div>"
        if quotation.note
        else ""
    )

    cancellation_section = ""
    policy = site.brochure_cancellation_policy if site else None
    if isinstance(policy, dict) and (policy.get("intro") or policy.get("items")):
        intro = html.escape(str(policy.get("intro") or ""))
        policy_items = "".join(
            f"<li>{html.escape(str(line))}</li>" for line in (policy.get("items") or [])
        )
        intro_html = f"<p>{intro}</p>" if intro else ""
        list_html = f"<ul>{policy_items}</ul>" if policy_items else ""
        cancellation_section = (
            f"<h2>Cancellation policy</h2><div class='policy'>{intro_html}{list_html}</div>"
        )

    document_html = f"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<style>
  @page {{ size: A4; margin: 16mm; }}
  body {{ font-family: sans-serif; color: #191C1B; font-size: 11px; line-height: 1.45; }}
  header {{
    background: #0B1F17;
    color: #F6F3EC;
    padding: 16px 18px;
    border-radius: 6px;
    margin-bottom: 18px;
  }}
  header h1 {{ margin: 0; font-size: 20px; }}
  header p {{ margin: 4px 0 0; font-size: 10.5px; opacity: 0.9; }}
  h2 {{ font-size: 13px; color: #0B1F17; margin: 16px 0 6px; }}
  table {{ width: 100%; border-collapse: collapse; margin-bottom: 10px; }}
  th {{
    background: #F6F3EC;
    color: #0B1F17;
    text-align: left;
    padding: 6px 8px;
    border-bottom: 1.5px solid #B8894A;
    font-size: 10px;
  }}
  td {{ padding: 6px 8px; border-bottom: 1px solid #E5E1D8; }}
  .summary {{ width: 48%; margin-left: auto; margin-top: 12px; }}
  .summary td {{ padding: 4px 8px; border-bottom: 1px solid #E5E1D8; }}
  .summary tr.total td {{ font-weight: 700; border-top: 1.5px solid #0B1F17; }}
  .notice {{
    margin-top: 16px;
    padding: 8px 12px;
    background: #F6F3EC;
    border-left: 3px solid #B8894A;
    font-size: 10.5px;
  }}
  .note {{ margin-top: 12px; font-size: 10.5px; }}
  .policy {{ font-size: 10px; color: #444; }}
  .policy ul {{ margin: 4px 0 0 18px; padding: 0; }}
</style>
</head>
<body>
  <header>
    <h1>Quotation</h1>
    <p>{company_name} · {company_email} · {company_phone}</p>
  </header>
  <table>
    <tbody>
      <tr><td><strong>Reference</strong></td><td>{ref}</td>
          <td><strong>Prepared for</strong></td><td>{customer_name}</td></tr>
      <tr><td><strong>Trip</strong></td><td>{trip_title}</td>
          <td><strong>Phone</strong></td><td>{customer_phone}</td></tr>
      <tr><td><strong>Dates</strong></td><td>{dates}</td>
          <td><strong>Seats</strong></td><td>{quotation.seat_count}</td></tr>
      <tr><td><strong>Valid until</strong></td><td>{valid_until}</td>
          <td>{draft_label}</td><td></td></tr>
    </tbody>
  </table>
  <h2>Price breakdown</h2>
  <table>
    <thead>
      <tr>
        <th>Description</th>
        <th style='text-align:right'>Qty</th>
        <th style='text-align:right'>Unit price</th>
        <th style='text-align:right'>Amount</th>
      </tr>
    </thead>
    <tbody>{items_html}</tbody>
  </table>
  <table class="summary">
    <tbody>
      {discount_row}
      <tr class="total">
        <td>Total</td><td style="text-align:right">{format_inr(quotation.total_inr)}</td>
      </tr>
    </tbody>
  </table>
  {note_section}
  <div class="notice">
    This quotation does not reserve seats. Prices and availability are confirmed only upon booking.
  </div>
  {cancellation_section}
</body>
</html>"""
    # Rendering is slow CPU work, so it must not hold up every other request.
    pdf_bytes = await run_in_threadpool(weasyprint.HTML(string=document_html).write_pdf)
    return pdf_bytes, quotation.reference
