"""Receivables aging and internal captured-payment reconciliation.

Note: reconciliation compares internal payment rows against booking balances ONLY.
No Razorpay API call is made; `provider_checked` is always False. Human finance review
must still compare these rows against actual Razorpay settlement reports.
"""

import io
import uuid
from collections import defaultdict
from datetime import UTC, date, datetime, timedelta
from typing import Literal

import openpyxl
from openpyxl.styles import Font, PatternFill
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.clock import BUSINESS_TZ, today_ist
from app.core.exceptions import AppError, ConflictError, NotFoundError
from app.models import (
    AdminUser,
    AuditLog,
    Batch,
    Booking,
    BookingStatus,
    Payment,
    Trip,
    WebhookEvent,
)
from app.schemas.reconciliation import (
    ReceivableBucketName,
    ReceivableBucketSummary,
    ReceivableRow,
    ReceivablesResponse,
    ReconciliationListResponse,
    ReconciliationMarkRequest,
    ReconciliationMarkResponse,
    ReconciliationRow,
    WebhookEventSummary,
    WebhookHistoryResponse,
)
from app.services.booking_exports import sanitize_excel_cell
from app.services.payment_schedule import schedule_dues

_BUCKET_ORDER: tuple[ReceivableBucketName, ...] = ("overdue", "0-3", "4-7", "8-30", "later")
_RECEIVABLE_STATUSES = (
    BookingStatus.CONFIRMED.value,
    # A finished trip can still have money owed.
    BookingStatus.COMPLETED.value,
    BookingStatus.PARTIALLY_REFUNDED.value,
)
_UNCONFIRMED_BOOKING_STATUSES = {
    BookingStatus.EXPIRED.value,
    BookingStatus.PAYMENT_FAILED.value,
    BookingStatus.CANCELLED.value,
}


def _bucket_for_days(days_to_departure: int) -> ReceivableBucketName:
    if days_to_departure < 0:
        return "overdue"
    if days_to_departure <= 3:
        return "0-3"
    if days_to_departure <= 7:
        return "4-7"
    if days_to_departure <= 30:
        return "8-30"
    return "later"


async def get_receivables(db: AsyncSession) -> ReceivablesResponse:
    """List live and finished bookings with money owed, bucketed by IST departure date."""
    today = today_ist()
    stmt = (
        select(Booking, Batch, Trip.title)
        .join(Batch, Batch.id == Booking.batch_id)
        .join(Trip, Trip.id == Batch.trip_id)
        .where(
            Booking.status.in_(_RECEIVABLE_STATUSES),
            Booking.balance_due_inr > 0,
        )
        .order_by(Batch.start_date.asc(), Booking.public_reference.asc())
    )
    items = (await db.execute(stmt)).all()
    dues = await schedule_dues(db, [(booking, batch.start_date) for booking, batch, _ in items])

    bucket_counts: dict[ReceivableBucketName, int] = defaultdict(int)
    bucket_totals: dict[ReceivableBucketName, int] = defaultdict(int)
    rows: list[ReceivableRow] = []

    for booking, batch, trip_title in items:
        days = (batch.start_date - today).days
        bucket = _bucket_for_days(days)
        total_paise = booking.total_amount_inr * 100
        balance_paise = booking.balance_due_inr * 100
        paid_paise = max(0, total_paise - balance_paise)
        bucket_counts[bucket] += 1
        bucket_totals[bucket] += balance_paise
        next_due_on, next_due_paise, overdue_paise = dues.get(booking.id, (None, 0, 0))
        rows.append(
            ReceivableRow(
                booking_id=booking.id,
                reference=booking.public_reference,
                lead_name=booking.lead_name,
                phone=booking.lead_phone,
                trip_title=trip_title,
                batch_code=batch.batch_code,
                start_date=batch.start_date,
                days_to_departure=days,
                bucket=bucket,
                total_paise=total_paise,
                paid_paise=paid_paise,
                balance_paise=balance_paise,
                next_due_on=next_due_on,
                next_due_paise=next_due_paise,
                overdue_paise=overdue_paise,
            )
        )

    buckets = [
        ReceivableBucketSummary(
            bucket=name,
            count=bucket_counts[name],
            total_balance_paise=bucket_totals[name],
        )
        for name in _BUCKET_ORDER
    ]
    return ReceivablesResponse(
        as_of_date=today,
        total_balance_paise=sum(b.total_balance_paise for b in buckets),
        buckets=buckets,
        rows=rows,
    )


def build_receivables_xlsx(report: ReceivablesResponse) -> bytes:
    """Export receivables aging report to Excel with formula-injection sanitization."""
    wb = openpyxl.Workbook()
    ws = wb.active
    assert ws is not None
    ws.title = "Receivables"
    header_fill = PatternFill(start_color="143326", end_color="143326", fill_type="solid")
    header_font = Font(color="FFFFFF", bold=True)

    ws.append(["As of (IST)", report.as_of_date.isoformat()])
    ws.append(["Total Balance Due (INR)", report.total_balance_paise / 100])
    ws.append([])

    ws.append(["Bucket", "Bookings", "Balance Due (INR)"])
    for cell in ws[ws.max_row]:
        cell.fill = header_fill
        cell.font = header_font
    for b in report.buckets:
        ws.append([b.bucket, b.count, b.total_balance_paise / 100])

    ws.append([])
    headers = [
        "Reference",
        "Lead Name",
        "Phone",
        "Trip",
        "Batch",
        "Start Date",
        "Days to Departure",
        "Bucket",
        "Total (INR)",
        "Paid (INR)",
        "Balance (INR)",
        "Next Instalment Due",
        "Next Instalment (INR)",
        "Overdue Instalments (INR)",
    ]
    ws.append(headers)
    for cell in ws[ws.max_row]:
        cell.fill = header_fill
        cell.font = header_font

    for row in report.rows:
        ws.append(
            [
                sanitize_excel_cell(row.reference),
                sanitize_excel_cell(row.lead_name),
                sanitize_excel_cell(row.phone),
                sanitize_excel_cell(row.trip_title),
                sanitize_excel_cell(row.batch_code),
                row.start_date.isoformat(),
                row.days_to_departure,
                row.bucket,
                row.total_paise / 100,
                row.paid_paise / 100,
                row.balance_paise / 100,
                row.next_due_on.isoformat() if row.next_due_on else "",
                row.next_due_paise / 100,
                row.overdue_paise / 100,
            ]
        )

    for col_letter, width in zip(
        "ABCDEFGHIJKLMN", (16, 22, 16, 24, 16, 12, 14, 10, 14, 14, 14, 14, 14, 16), strict=True
    ):
        ws.column_dimensions[col_letter].width = width

    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


async def list_reconciliation_payments(
    db: AsyncSession,
    *,
    from_date: date | None = None,
    to_date: date | None = None,
    state: Literal["open", "done", "all"] = "open",
) -> ReconciliationListResponse:
    """List captured payments with internal consistency flags. Never calls Razorpay."""
    if from_date is not None and to_date is not None and from_date > to_date:
        raise AppError("from date cannot be after to date.", status_code=422)

    stmt = (
        select(Payment, Booking)
        .join(Booking, Booking.id == Payment.booking_id)
        .where(Payment.status == "CAPTURED")
        .order_by(Payment.captured_at.desc().nullslast(), Payment.created_at.desc())
    )
    if state == "open":
        stmt = stmt.where(Payment.reconciled_at.is_(None))
    elif state == "done":
        stmt = stmt.where(Payment.reconciled_at.is_not(None))
    if from_date is not None:
        start_at = datetime(
            from_date.year, from_date.month, from_date.day, tzinfo=BUSINESS_TZ
        ).astimezone(UTC)
        stmt = stmt.where(Payment.captured_at >= start_at)
    if to_date is not None:
        next_day = to_date + timedelta(days=1)
        end_at = datetime(
            next_day.year, next_day.month, next_day.day, tzinfo=BUSINESS_TZ
        ).astimezone(UTC)
        stmt = stmt.where(Payment.captured_at < end_at)

    pairs = list((await db.execute(stmt)).all())
    booking_ids = list({booking.id for _, booking in pairs})
    captured_by_booking: dict[uuid.UUID, int] = {}
    if booking_ids:
        totals = await db.execute(
            select(Payment.booking_id, func.coalesce(func.sum(Payment.amount_paise), 0))
            .where(Payment.booking_id.in_(booking_ids), Payment.status == "CAPTURED")
            .group_by(Payment.booking_id)
        )
        captured_by_booking = {bid: int(total) for bid, total in totals.all()}

    rows: list[ReconciliationRow] = []
    for payment, booking in pairs:
        recorded_paid_paise = max(0, (booking.total_amount_inr - booking.balance_due_inr) * 100)
        captured_total_paise = captured_by_booking.get(booking.id, 0)
        missing_provider_id = (
            payment.provider.lower() == "razorpay"
            and not (payment.provider_payment_id or "").strip()
        )
        rows.append(
            ReconciliationRow(
                payment_id=payment.id,
                booking_id=booking.id,
                booking_reference=booking.public_reference,
                booking_status=booking.status,
                provider=payment.provider,
                provider_order_id=payment.provider_order_id,
                provider_payment_id=payment.provider_payment_id,
                amount_paise=payment.amount_paise,
                captured_at=payment.captured_at,
                reconciled_at=payment.reconciled_at,
                reconciled_by_admin_id=payment.reconciled_by_admin_id,
                settlement_reference=payment.settlement_reference,
                failure_reason=payment.failure_reason,
                amount_mismatch=captured_total_paise != recorded_paid_paise,
                missing_provider_id=missing_provider_id,
                booking_not_confirmed=booking.status in _UNCONFIRMED_BOOKING_STATUSES,
                has_failure_reason=bool((payment.failure_reason or "").strip()),
            )
        )

    return ReconciliationListResponse(provider_checked=False, rows=rows)


async def mark_reconciliation_payments(
    db: AsyncSession,
    payload: ReconciliationMarkRequest,
    *,
    admin: AdminUser,
) -> ReconciliationMarkResponse:
    unique_ids = list(dict.fromkeys(payload.payment_ids))
    payments = list(
        (
            await db.execute(
                select(Payment).where(Payment.id.in_(unique_ids)).with_for_update()
            )
        ).scalars()
    )
    if len(payments) != len(unique_ids):
        raise NotFoundError("One or more payments were not found.")
    if any(p.status != "CAPTURED" for p in payments):
        raise ConflictError("Only captured payments can be marked reconciled.")

    now = datetime.now(UTC)
    for payment in payments:
        if payload.reconciled:
            payment.reconciled_at = now
            payment.reconciled_by_admin_id = admin.id
            payment.settlement_reference = payload.settlement_reference
        else:
            payment.reconciled_at = None
            payment.reconciled_by_admin_id = None
            payment.settlement_reference = None

    db.add(
        AuditLog(
            actor_admin_id=admin.id,
            action="finance.payments_reconciled"
            if payload.reconciled
            else "finance.payments_unreconciled",
            resource_type="payment",
            resource_id=None,
            details={
                "count": len(payments),
                "payment_ids": [str(p.id) for p in payments],
                "settlement_reference": payload.settlement_reference,
            },
        )
    )
    await db.commit()
    return ReconciliationMarkResponse(updated=len(payments), provider_checked=False)


async def list_webhook_history(
    db: AsyncSession,
    *,
    status_filter: str | None = None,
    event_type: str | None = None,
    days: int | None = None,
    page: int = 1,
    page_size: int = 25,
) -> WebhookHistoryResponse:
    """List recorded payment webhook deliveries newest first without payloads or PII."""
    clamped_page = max(1, page)
    clamped_size = max(1, min(page_size, 100))

    last_received_at = await db.scalar(select(func.max(WebhookEvent.processed_at)))

    filters = []
    if status_filter:
        filters.append(WebhookEvent.status == status_filter.strip().upper())
    if event_type:
        filters.append(WebhookEvent.event_type.icontains(event_type.strip(), autoescape=True))
    if days is not None:
        cutoff = datetime.now(UTC) - timedelta(days=days)
        filters.append(WebhookEvent.processed_at >= cutoff)

    count_stmt = select(func.count()).select_from(WebhookEvent)
    rows_stmt = (
        select(WebhookEvent)
        .order_by(WebhookEvent.processed_at.desc(), WebhookEvent.id.desc())
        .offset((clamped_page - 1) * clamped_size)
        .limit(clamped_size)
    )
    if filters:
        count_stmt = count_stmt.where(*filters)
        rows_stmt = rows_stmt.where(*filters)

    total = int((await db.scalar(count_stmt)) or 0)
    events = list((await db.execute(rows_stmt)).scalars())

    return WebhookHistoryResponse(
        last_received_at=last_received_at,
        total=total,
        page=clamped_page,
        page_size=clamped_size,
        items=[
            WebhookEventSummary(
                id=ev.id,
                provider=ev.provider,
                event_type=ev.event_type,
                status=ev.status,
                received_at=ev.processed_at,
                event_id_suffix=ev.event_id[-8:],
            )
            for ev in events
        ],
    )
