"""Secure filtered Excel (.xlsx) and print-ready PDF Field Manifest exports for Admin Bookings."""

import html
import io
import uuid
from datetime import datetime

import openpyxl
from openpyxl.styles import Alignment, Font, PatternFill
from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.clock import BUSINESS_TZ
from app.core.search import like_pattern
from app.models import (
    TRAVELLING_STATUSES,
    Batch,
    Booking,
    BookingSource,
    BookingStatus,
    EnquiryLead,
    Organization,
    Traveler,
)

MAX_EXPORT_ROWS = 1000
_FORMULA_PREFIXES = ("=", "+", "-", "@", "\t", "\r")


def sanitize_excel_cell(value: object) -> str | int:
    """Neutralize spreadsheet formula injection on user-supplied text cells."""
    if value is None:
        return ""
    if isinstance(value, bool):
        return "Yes" if value else "No"
    if isinstance(value, int):
        return value
    text = str(value)
    if text.startswith(_FORMULA_PREFIXES):
        return f"'{text}"
    return text


def _gear_summary(booking: Booking) -> str:
    if not booking.gear_addons:
        return ""
    parts = [
        f"{line.get('mode', 'RENT')} {line.get('quantity', 1)}x {line.get('name', '')}".strip()
        for line in booking.gear_addons
    ]
    return ", ".join(parts)


def _amount_paid(booking: Booking) -> int:
    if (
        booking.status
        in {
            BookingStatus.CONFIRMED.value,
            BookingStatus.COMPLETED.value,
            BookingStatus.PARTIALLY_REFUNDED.value,
            BookingStatus.REFUND_PENDING.value,
            BookingStatus.REFUNDED.value,
        }
        or booking.booking_source != BookingSource.WEBSITE.value
    ):
        return max(0, booking.total_amount_inr - booking.balance_due_inr)
    return 0


async def load_export_bookings(
    db: AsyncSession,
    *,
    trip_id: uuid.UUID | None = None,
    batch_id: uuid.UUID | None = None,
    status_filter: str | None = None,
    source: str | None = None,
    search: str | None = None,
    travelling_only: bool = False,
) -> list[Booking]:
    """Load filtered bookings (capped at 1,000 rows) with batch, trip, and travelers.

    `travelling_only` drops cancelled, expired and refunded bookings when no status is chosen.
    """
    stmt = (
        select(Booking)
        .options(
            selectinload(Booking.batch).selectinload(Batch.trip),
            selectinload(Booking.travelers),
        )
        .order_by(Booking.created_at.desc())
        .limit(MAX_EXPORT_ROWS)
    )
    if trip_id is not None:
        stmt = stmt.where(Booking.batch.has(Batch.trip_id == trip_id))
    if batch_id is not None:
        stmt = stmt.where(Booking.batch_id == batch_id)
    if status_filter:
        normalized_status = status_filter.strip().upper()
        if normalized_status == "DROPPED":
            stmt = stmt.where(
                Booking.status.in_(
                    [BookingStatus.EXPIRED.value, BookingStatus.PAYMENT_FAILED.value]
                )
            )
        else:
            stmt = stmt.where(Booking.status == normalized_status)
    elif travelling_only:
        stmt = stmt.where(
            Booking.status.in_([*TRAVELLING_STATUSES, BookingStatus.COMPLETED.value])
        )
    if source:
        normalized_source = source.strip().upper()
        if normalized_source == "WEBSITE":
            stmt = stmt.where(Booking.booking_source == BookingSource.WEBSITE.value)
        elif normalized_source == "OFFLINE":
            stmt = stmt.where(Booking.booking_source != BookingSource.WEBSITE.value)
    if search:
        pattern = like_pattern(search.strip())
        stmt = stmt.where(
            or_(
                Booking.public_reference.ilike(pattern, escape="\\"),
                Booking.lead_name.ilike(pattern, escape="\\"),
                Booking.lead_email.ilike(pattern, escape="\\"),
                Booking.lead_phone.ilike(pattern, escape="\\"),
            )
        )
    result = await db.execute(stmt)
    return list(result.scalars().all())


EnquiryOrigin = tuple[str, str, str]  # channel, first contact (IST), organization


async def load_enquiry_origins(
    db: AsyncSession, bookings: list[Booking]
) -> dict[uuid.UUID, EnquiryOrigin]:
    """Where each booking's group first came from, so exports keep the original channel.

    The booking's own source is how it was made (website, WhatsApp desk, phone); the
    enquiry's channel is how the customer first reached us (Instagram, an ad, a link).
    """
    lead_ids = {b.enquiry_lead_id for b in bookings if b.enquiry_lead_id}
    org_ids = {b.organization_id for b in bookings if b.organization_id}
    leads = (
        {
            lead.id: lead
            for lead in (
                await db.execute(select(EnquiryLead).where(EnquiryLead.id.in_(lead_ids)))
            ).scalars()
        }
        if lead_ids
        else {}
    )
    orgs = (
        dict(
            (
                await db.execute(
                    select(Organization.id, Organization.name).where(Organization.id.in_(org_ids))
                )
            ).all()
        )
        if org_ids
        else {}
    )
    out: dict[uuid.UUID, EnquiryOrigin] = {}
    for b in bookings:
        lead = leads.get(b.enquiry_lead_id) if b.enquiry_lead_id else None
        org_name = orgs.get(b.organization_id, "") if b.organization_id else ""
        if lead is None and not org_name:
            continue
        first = (
            lead.created_at.astimezone(BUSINESS_TZ).strftime("%Y-%m-%d %H:%M")
            if lead is not None and lead.created_at
            else ""
        )
        out[b.id] = (lead.source_channel if lead is not None else "", first, org_name)
    return out


WAIVER_SIGNED = "Signed"
# The old tick box: one person accepted for everyone, and nobody signed.
WAIVER_TICKED = "Accepted online, not signed"
WAIVER_PENDING = "Pending"


def _waiver_label(booking: Booking, traveler: Traveler) -> str:
    if booking.batch and traveler.waiver_signed(booking.batch.start_date):
        return WAIVER_SIGNED
    return WAIVER_TICKED if booking.waiver_accepted_at else WAIVER_PENDING


def _booking_waiver_label(booking: Booking) -> str:
    """Signed only when every seat's traveller has signed."""
    labels = [_waiver_label(booking, t) for t in booking.travelers]
    if len(labels) >= booking.seat_count and all(x == WAIVER_SIGNED for x in labels):
        return WAIVER_SIGNED
    signed = labels.count(WAIVER_SIGNED)
    if signed:
        return f"{signed} of {booking.seat_count} signed"
    return WAIVER_TICKED if booking.waiver_accepted_at else WAIVER_PENDING


def _waiver_badge(label: str) -> str:
    css = "paid" if label == WAIVER_SIGNED else "due"
    return f"<span class='{css}'>Waiver: {label}</span>"


def build_bookings_xlsx(
    bookings: list[Booking], origins: dict[uuid.UUID, EnquiryOrigin] | None = None
) -> bytes:
    """Build a 2-sheet Excel workbook (`Bookings & Revenue` + `Traveller Manifest`)."""
    wb = openpyxl.Workbook()
    header_fill = PatternFill(start_color="1B3B2B", end_color="1B3B2B", fill_type="solid")
    header_font = Font(color="FFFFFF", bold=True)

    ws1 = wb.active
    assert ws1 is not None
    ws1.title = "Bookings & Revenue"

    headers1 = [
        "Reference",
        "Source",
        "Enquiry Channel",
        "First Contact (IST)",
        "Organization",
        "Status",
        "Trip",
        "Batch",
        "Dates",
        "Lead Name",
        "Lead Phone",
        "Lead Email",
        "Seats",
        "Package",
        "Gear Add-ons",
        "Manual Discount (INR)",
        "Total (INR)",
        "Collected (INR)",
        "Balance Due (INR)",
        "Checked In",
        "Blood Group",
        "Waiver Status",
        "Medical Notes",
        "Notes",
    ]
    ws1.append(headers1)
    for cell in ws1[1]:
        cell.fill = header_fill
        cell.font = header_font
        cell.alignment = Alignment(horizontal="left", vertical="center")

    total_collected = 0
    total_pending_balance = 0

    for b in bookings:
        trip_title = b.batch.trip.title if b.batch and b.batch.trip else ""
        batch_code = b.batch.batch_code if b.batch else ""
        dates = f"{b.batch.start_date} to {b.batch.end_date}" if b.batch else ""
        paid = _amount_paid(b)
        if b.status in TRAVELLING_STATUSES | {BookingStatus.COMPLETED.value}:
            total_collected += paid
            total_pending_balance += b.balance_due_inr

        ws1.append(
            [
                sanitize_excel_cell(b.public_reference),
                sanitize_excel_cell(b.booking_source),
                sanitize_excel_cell((origins or {}).get(b.id, ("", "", ""))[0]),
                sanitize_excel_cell((origins or {}).get(b.id, ("", "", ""))[1]),
                sanitize_excel_cell((origins or {}).get(b.id, ("", "", ""))[2]),
                sanitize_excel_cell(b.status),
                sanitize_excel_cell(trip_title),
                sanitize_excel_cell(batch_code),
                sanitize_excel_cell(dates),
                sanitize_excel_cell(b.lead_name),
                sanitize_excel_cell(b.lead_phone),
                sanitize_excel_cell(b.lead_email),
                b.seat_count,
                sanitize_excel_cell(b.package_name or ""),
                sanitize_excel_cell(_gear_summary(b)),
                b.manual_discount_inr,
                b.total_amount_inr,
                paid,
                b.balance_due_inr,
                "Yes" if b.checked_in_at else "No",
                sanitize_excel_cell(b.blood_group or ""),
                _booking_waiver_label(b),
                sanitize_excel_cell(b.medical_notes or ""),
                sanitize_excel_cell(b.offline_payment_note or b.notes or ""),
            ]
        )

    # Money columns, found by header so adding a column never shifts them silently.
    money_cols = [
        headers1.index(name) + 1
        for name in (
            "Manual Discount (INR)",
            "Total (INR)",
            "Collected (INR)",
            "Balance Due (INR)",
        )
    ]
    label_col = headers1.index("Total (INR)") + 1
    value_col = headers1.index("Collected (INR)") + 1
    for row in ws1.iter_rows(min_row=2, max_row=ws1.max_row):
        for col_idx in money_cols:
            row[col_idx - 1].number_format = "#,##0"

    ws1.append([])
    summary_start = ws1.max_row + 1
    for first, label, value in (
        ("Summary", "Collected Revenue", total_collected),
        ("", "Pending Balance", total_pending_balance),
    ):
        line: list[object] = [""] * value_col
        line[0] = first
        line[label_col - 1] = label
        line[value_col - 1] = value
        ws1.append(line)
    for r in range(summary_start, ws1.max_row + 1):
        ws1.cell(row=r, column=label_col).font = Font(bold=True)
        c = ws1.cell(row=r, column=value_col)
        c.font = Font(bold=True)
        c.number_format = "#,##0"

    for col in ws1.columns:
        col_letter = col[0].column_letter
        max_len = max((len(str(cell.value or "")) for cell in col), default=10)
        ws1.column_dimensions[col_letter].width = min(max(max_len + 3, 12), 40)

    ws2 = wb.create_sheet(title="Traveller Manifest")
    headers2 = [
        "Reference",
        "Trip",
        "Batch",
        "Traveller Name",
        "Age",
        "Gender",
        "Phone",
        "Emergency Contact",
        "Emergency Phone",
        "Emergency Relationship",
        "Blood Group",
        "Medical Notes",
        "Waiver Status",
        "Pickup Point",
        "Gear Rentals",
        "Balance Due (INR)",
        "Checked In",
    ]
    ws2.append(headers2)
    for cell in ws2[1]:
        cell.fill = header_fill
        cell.font = header_font

    for b in bookings:
        trip_title = b.batch.trip.title if b.batch and b.batch.trip else ""
        batch_code = b.batch.batch_code if b.batch else ""
        gear_text = _gear_summary(b)
        travelers = b.travelers or []
        blood_group = sanitize_excel_cell(b.blood_group or "")
        booking_medical = sanitize_excel_cell(b.medical_notes or "")
        if not travelers:
            ws2.append(
                [
                    sanitize_excel_cell(b.public_reference),
                    sanitize_excel_cell(trip_title),
                    sanitize_excel_cell(batch_code),
                    sanitize_excel_cell(b.lead_name),
                    "",
                    "",
                    sanitize_excel_cell(b.lead_phone),
                    "",
                    "",
                    "",
                    blood_group,
                    booking_medical,
                    _booking_waiver_label(b),
                    sanitize_excel_cell(b.pickup_point or ""),
                    sanitize_excel_cell(gear_text),
                    b.balance_due_inr,
                    "Yes" if b.checked_in_at else "No",
                ]
            )
            continue

        for t in travelers:
            ws2.append(
                [
                    sanitize_excel_cell(b.public_reference),
                    sanitize_excel_cell(trip_title),
                    sanitize_excel_cell(batch_code),
                    sanitize_excel_cell(t.full_name),
                    t.age if t.age is not None else "",
                    sanitize_excel_cell(t.gender or ""),
                    sanitize_excel_cell(t.phone or b.lead_phone),
                    sanitize_excel_cell(t.emergency_contact_name or ""),
                    sanitize_excel_cell(t.emergency_contact_phone or ""),
                    sanitize_excel_cell(t.emergency_contact_relationship or ""),
                    blood_group,
                    sanitize_excel_cell(t.medical_notes or b.medical_notes or ""),
                    _waiver_label(b, t),
                    sanitize_excel_cell(b.pickup_point or ""),
                    sanitize_excel_cell(gear_text),
                    b.balance_due_inr,
                    "Yes" if b.checked_in_at else "No",
                ]
            )

    for col in ws2.columns:
        col_letter = col[0].column_letter
        max_len = max((len(str(cell.value or "")) for cell in col), default=10)
        ws2.column_dimensions[col_letter].width = min(max(max_len + 3, 12), 36)

    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def build_manifest_pdf(bookings: list[Booking]) -> bytes:
    """Render a print-ready A4 Trip Leader Field Manifest PDF via WeasyPrint."""
    import weasyprint

    rows_html: list[str] = []
    for b in bookings:
        trip_title = html.escape(b.batch.trip.title if b.batch and b.batch.trip else "Trek")
        batch_code = html.escape(b.batch.batch_code if b.batch else "-")
        ref = html.escape(b.public_reference)
        source = html.escape(b.booking_source)
        pickup = html.escape(b.pickup_point or "TBA")
        gear = html.escape(_gear_summary(b) or "—")
        checked_box = "&#9745; Checked In" if b.checked_in_at else "&#9744; Check-In"

        if b.balance_due_inr > 0:
            balance_badge = f'<span class="due">Balance Due: &#8377;{b.balance_due_inr:,}</span>'
        else:
            balance_badge = '<span class="paid">Paid</span>'

        blood_text = html.escape(b.blood_group or "—")
        medical_text = html.escape(b.medical_notes or "")

        traveler_lines = []
        for idx, t in enumerate(b.travelers or []):
            ec_name = html.escape(t.emergency_contact_name or "Missing")
            ec_phone = html.escape(t.emergency_contact_phone or "—")
            if t.emergency_contact_relationship:
                ec_name += f" ({html.escape(t.emergency_contact_relationship)})"
            t_name = html.escape(t.full_name)
            t_age = f", {t.age}y" if t.age else ""
            t_phone = html.escape(t.phone or b.lead_phone)
            role_tag = "Lead" if idx == 0 else f"Co-Traveler {idx + 1}"
            traveler_lines.append(
                f"<div><strong>{t_name}{t_age}</strong> "
                f"<small>[{role_tag}]</small> ({t_phone})<br/>"
                f"<small>EC: {ec_name} · {ec_phone}<br/>"
                f"{_waiver_badge(_waiver_label(b, t))}</small></div>"
            )
        if not traveler_lines:
            traveler_lines.append(
                f"<div><strong>{html.escape(b.lead_name)}</strong> "
                f"({html.escape(b.lead_phone)})</div>"
            )
        traveler_lines.append(
            f"<div style='margin-top:3px'><small>Blood: <strong>{blood_text}</strong>"
            f"</small></div>"
        )
        if medical_text:
            traveler_lines.append(f"<div><small>Medical: {medical_text}</small></div>")

        rows_html.append(
            f"<tr>"
            f"<td><div class='check'>{checked_box}</div>"
            f"<strong>{ref}</strong><br/><small>{source} · {html.escape(b.status)}</small></td>"
            f"<td><strong>{trip_title}</strong><br/><small>{batch_code}</small></td>"
            f"<td>{''.join(traveler_lines)}</td>"
            f"<td>{pickup}<br/><small>Gear: {gear}</small></td>"
            f"<td>{balance_badge}</td>"
            f"</tr>"
        )

    if not rows_html:
        rows_html.append(
            "<tr><td colspan='5' style='text-align:center;padding:18px;'>"
            "No bookings match the selected filters.</td></tr>"
        )

    generated_at = datetime.now(BUSINESS_TZ).strftime("%d %b %Y %H:%M")
    document_html = f"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<style>
  @page {{ size: A4; margin: 12mm; }}
  body {{ font-family: sans-serif; color: #191C1B; font-size: 10.5px; line-height: 1.35; }}
  header {{
    background: #1B3B2B;
    color: #F8F7F4;
    padding: 12px 14px;
    border-radius: 6px;
    margin-bottom: 12px;
  }}
  header h1 {{ margin: 0; font-size: 16px; }}
  header p {{ margin: 3px 0 0; font-size: 10px; opacity: 0.9; }}
  table {{ width: 100%; border-collapse: collapse; }}
  th {{
    background: #EEF2EE;
    color: #1B3B2B;
    text-align: left;
    padding: 6px 8px;
    border-bottom: 1.5px solid #1B3B2B;
    font-size: 10px;
  }}
  td {{ padding: 7px 8px; border-bottom: 1px solid #D8DDD8; vertical-align: top; }}
  .check {{ font-weight: 700; margin-bottom: 3px; }}
  .due {{
    display: inline-block;
    background: #FEE2E2;
    color: #991B1B;
    padding: 2px 6px;
    border-radius: 4px;
    font-weight: 700;
  }}
  .paid {{
    display: inline-block;
    background: #DCFCE7;
    color: #166534;
    padding: 2px 6px;
    border-radius: 4px;
    font-weight: 700;
  }}
</style>
</head>
<body>
  <header>
    <h1>Raw Escape — Trip Leader Field Manifest</h1>
    <p>
      Generated {html.escape(generated_at)} · {len(bookings)} booking(s) (max {MAX_EXPORT_ROWS})
    </p>
  </header>
  <table>
    <thead>
      <tr>
        <th style="width:18%">Check-In / Ref</th>
        <th style="width:18%">Trip &amp; Batch</th>
        <th style="width:28%">Travellers &amp; Emergency Contacts</th>
        <th style="width:22%">Pickup &amp; Gear</th>
        <th style="width:14%">Payment</th>
      </tr>
    </thead>
    <tbody>
      {"".join(rows_html)}
    </tbody>
  </table>
</body>
</html>"""

    return bytes(weasyprint.HTML(string=document_html).write_pdf())


def build_leads_xlsx(leads: list[EnquiryLead]) -> bytes:
    """One-sheet Excel export of enquiry leads; every text cell is formula-sanitised."""
    wb = openpyxl.Workbook()
    ws = wb.active
    assert ws is not None
    ws.title = "Enquiry Leads"
    headers = [
        "Received (UTC)",
        "Name",
        "Phone",
        "Trek",
        "Preferred Month",
        "Group Size",
        "Source",
        "Source Page",
        "Score",
        "Status",
        "Notes",
        "Synced to Sheets",
        "Organization",
        "Organization type",
        "Headcount",
    ]
    ws.append(headers)
    for cell in ws[1]:
        cell.fill = PatternFill(start_color="143326", end_color="143326", fill_type="solid")
        cell.font = Font(color="FFFFFF", bold=True)
    for lead in leads:
        ws.append(
            [
                sanitize_excel_cell(
                    lead.created_at.strftime("%Y-%m-%d %H:%M") if lead.created_at else ""
                ),
                sanitize_excel_cell(lead.full_name),
                # Validated E.164 (+ and digits only), so safe and readable unescaped.
                lead.phone,
                sanitize_excel_cell(lead.interested_trip_slug or ""),
                lead.preferred_month or "",
                sanitize_excel_cell(lead.group_size or ""),
                sanitize_excel_cell(lead.source_channel),
                sanitize_excel_cell(lead.source_page or ""),
                sanitize_excel_cell(lead.lead_score),
                sanitize_excel_cell(lead.status),
                sanitize_excel_cell(lead.agent_notes or ""),
                "Yes" if lead.google_sheet_synced_at else "No",
                sanitize_excel_cell(lead.organization or ""),
                lead.organization_type or "",
                lead.headcount or "",
            ]
        )
    for column, width in zip(
        "ABCDEFGHIJKL", (18, 24, 16, 24, 10, 10, 16, 30, 8, 12, 40, 10), strict=True
    ):
        ws.column_dimensions[column].width = width
    buffer = io.BytesIO()
    wb.save(buffer)
    return buffer.getvalue()
