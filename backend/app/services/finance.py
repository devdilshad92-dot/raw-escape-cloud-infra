"""Itemized finance ledger and server-side P&L.

All money math is integer paise. Booking revenue always comes from persisted payment and
refund rows (never booking totals or client-sent figures), and ledger lines only hold
costs and ancillary margins, so revenue cannot be counted twice.
"""

import re
import uuid
from collections import defaultdict
from datetime import UTC, date, datetime
from decimal import Decimal

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.clock import BUSINESS_TZ, today_ist
from app.core.config import get_settings
from app.core.exceptions import AppError, ForbiddenError, NotFoundError
from app.core.permissions import capability_override
from app.integrations.s3.client import S3Presigner
from app.models import (
    FINANCE_CATEGORIES,
    AdminRoleSlug,
    AdminUser,
    AuditLog,
    Batch,
    Booking,
    FinanceEntry,
    FinanceEntryKind,
    Payment,
    Refund,
    StaffCapability,
    Trip,
)
from app.schemas.admin_cms import (
    AdminBatchFinanceResponse,
    AdminBatchPnlRow,
    AdminFinanceEntryCreateRequest,
    AdminFinanceEntryResponse,
    AdminFinanceEntryUpdateRequest,
    AdminFinancePnlResponse,
    AdminMonthlyPnlSummary,
)
from app.schemas.media import IdPhotoViewUrlResponse

_MONTH_RE = re.compile(r"^(\d{4})-(0[1-9]|1[0-2])$")
_RECEIPT_KEY_RE = re.compile(r"^private/expense_receipt/[0-9a-f]{32}\.(jpg|png|webp|pdf)$")
_CAPTURED = "CAPTURED"
_REFUND_DONE = "PROCESSED"


def _to_paise(amount_inr: Decimal) -> int:
    paise = amount_inr * 100
    if paise != paise.to_integral_value():
        raise AppError("Amount can have at most 2 decimal places.", status_code=422)
    return int(paise)


def parse_month(month: str | None) -> tuple[int, int]:
    if not month:
        today = today_ist()
        return today.year, today.month
    match = _MONTH_RE.match(month.strip())
    if not match:
        raise AppError("Month must be in YYYY-MM format.", status_code=422)
    return int(match.group(1)), int(match.group(2))


def _shift_month(year: int, month: int, delta: int) -> tuple[int, int]:
    index = year * 12 + (month - 1) + delta
    return index // 12, index % 12 + 1


def _month_bounds(year: int, month: int) -> tuple[date, date, datetime, datetime]:
    """First day, first day of next month, and the same IST window as UTC instants."""
    next_year, next_month = _shift_month(year, month, 1)
    start_day = date(year, month, 1)
    end_day = date(next_year, next_month, 1)
    start_at = datetime(year, month, 1, tzinfo=BUSINESS_TZ).astimezone(UTC)
    end_at = datetime(next_year, next_month, 1, tzinfo=BUSINESS_TZ).astimezone(UTC)
    return start_day, end_day, start_at, end_at


def _validate_category(kind: str, category: str) -> str:
    normalized = category.strip().upper()
    if normalized not in FINANCE_CATEGORIES[kind]:
        allowed = ", ".join(FINANCE_CATEGORIES[kind])
        raise AppError(f"Category for {kind} must be one of: {allowed}.", status_code=422)
    return normalized


def _validate_receipt_key(key: str | None) -> str | None:
    if key is None:
        return None
    if not _RECEIPT_KEY_RE.match(key):
        raise AppError("Invalid expense receipt object key.", status_code=422)
    return key


def _entry_response(entry: FinanceEntry) -> AdminFinanceEntryResponse:
    return AdminFinanceEntryResponse(
        id=entry.id,
        kind=entry.kind,
        category=entry.category,
        batch_id=entry.batch_id,
        amount_paise=entry.amount_paise,
        entry_date=entry.entry_date,
        note=entry.note,
        has_receipt=bool(entry.receipt_object_key),
        created_by_admin_id=entry.created_by_admin_id,
        updated_by_admin_id=entry.updated_by_admin_id,
        created_at=entry.created_at,
        updated_at=entry.updated_at,
    )


def _audit(db: AsyncSession, *, admin: AdminUser, action: str, entry: FinanceEntry) -> None:
    db.add(
        AuditLog(
            actor_admin_id=admin.id,
            action=action,
            resource_type="finance_entry",
            resource_id=str(entry.id),
            details={
                "kind": entry.kind,
                "category": entry.category,
                "batch_id": str(entry.batch_id) if entry.batch_id else None,
                "amount_paise": entry.amount_paise,
                "entry_date": entry.entry_date.isoformat(),
            },
        )
    )


async def _batch_pnl_rows(
    db: AsyncSession, batch_rows: list[tuple[Batch, str]]
) -> list[AdminBatchPnlRow]:
    batch_ids = [batch.id for batch, _ in batch_rows]
    collected: dict[uuid.UUID, int] = {}
    refunded: dict[uuid.UUID, int] = {}
    margins: dict[uuid.UUID, int] = defaultdict(int)
    expenses: dict[uuid.UUID, dict[str, int]] = defaultdict(lambda: defaultdict(int))
    if batch_ids:
        paid = await db.execute(
            select(Booking.batch_id, func.coalesce(func.sum(Payment.amount_paise), 0))
            .join(Booking, Booking.id == Payment.booking_id)
            .where(Booking.batch_id.in_(batch_ids), Payment.status == _CAPTURED)
            .group_by(Booking.batch_id)
        )
        collected = {batch_id: int(total) for batch_id, total in paid.all()}
        back = await db.execute(
            select(Booking.batch_id, func.coalesce(func.sum(Refund.amount_paise), 0))
            .join(Booking, Booking.id == Refund.booking_id)
            .where(Booking.batch_id.in_(batch_ids), Refund.status == _REFUND_DONE)
            .group_by(Booking.batch_id)
        )
        refunded = {batch_id: int(total) for batch_id, total in back.all()}
        lines = await db.execute(
            select(
                FinanceEntry.batch_id,
                FinanceEntry.kind,
                FinanceEntry.category,
                func.sum(FinanceEntry.amount_paise),
            )
            .where(FinanceEntry.batch_id.in_(batch_ids))
            .group_by(FinanceEntry.batch_id, FinanceEntry.kind, FinanceEntry.category)
        )
        for batch_id, kind, category, total in lines.all():
            if kind == FinanceEntryKind.MARGIN.value:
                margins[batch_id] += int(total)
            elif kind == FinanceEntryKind.EXPENSE.value:
                expenses[batch_id][category] += int(total)

    rows: list[AdminBatchPnlRow] = []
    for batch, trip_title in batch_rows:
        by_category = dict(expenses.get(batch.id, {}))
        expense_total = sum(by_category.values())
        got = collected.get(batch.id, 0)
        gave_back = refunded.get(batch.id, 0)
        margin = margins.get(batch.id, 0)
        rows.append(
            AdminBatchPnlRow(
                batch_id=batch.id,
                trip_id=batch.trip_id,
                trip_title=trip_title,
                batch_code=batch.batch_code,
                start_date=batch.start_date,
                end_date=batch.end_date,
                status=batch.status,
                booked_seats=batch.booked_seats,
                total_seats=batch.total_seats,
                collected_paise=got,
                refunded_paise=gave_back,
                margin_paise=margin,
                expense_paise=expense_total,
                expense_by_category_paise=by_category,
                net_profit_paise=(got - gave_back) + margin - expense_total,
            )
        )
    return rows


async def _monthly_summary(db: AsyncSession, year: int, month: int) -> AdminMonthlyPnlSummary:
    start_day, end_day, start_at, end_at = _month_bounds(year, month)
    collected = int(
        (
            await db.execute(
                select(func.coalesce(func.sum(Payment.amount_paise), 0)).where(
                    Payment.status == _CAPTURED,
                    Payment.captured_at >= start_at,
                    Payment.captured_at < end_at,
                )
            )
        ).scalar_one()
    )
    refunded = int(
        (
            await db.execute(
                select(func.coalesce(func.sum(Refund.amount_paise), 0)).where(
                    Refund.status == _REFUND_DONE,
                    Refund.processed_at >= start_at,
                    Refund.processed_at < end_at,
                )
            )
        ).scalar_one()
    )
    totals: dict[str, int] = defaultdict(int)
    overhead_by_category: dict[str, int] = defaultdict(int)
    lines = await db.execute(
        select(FinanceEntry.kind, FinanceEntry.category, func.sum(FinanceEntry.amount_paise))
        .where(FinanceEntry.entry_date >= start_day, FinanceEntry.entry_date < end_day)
        .group_by(FinanceEntry.kind, FinanceEntry.category)
    )
    for kind, category, total in lines.all():
        totals[kind] += int(total)
        if kind == FinanceEntryKind.OVERHEAD.value:
            overhead_by_category[category] += int(total)

    margin = totals[FinanceEntryKind.MARGIN.value]
    expense = totals[FinanceEntryKind.EXPENSE.value]
    overhead = totals[FinanceEntryKind.OVERHEAD.value]
    return AdminMonthlyPnlSummary(
        month=f"{year:04d}-{month:02d}",
        collected_paise=collected,
        refunded_paise=refunded,
        margin_paise=margin,
        expense_paise=expense,
        overhead_paise=overhead,
        overhead_by_category_paise=dict(overhead_by_category),
        net_profit_paise=(collected - refunded) + margin - expense - overhead,
        has_activity=any((collected, refunded, margin, expense, overhead)),
    )


async def get_finance_pnl(db: AsyncSession, *, month: str | None = None) -> AdminFinancePnlResponse:
    """Monthly P&L (with previous month for comparison) plus P&L of batches departing that month."""
    year, mon = parse_month(month)
    start_day, end_day, _, _ = _month_bounds(year, mon)
    batch_rows = (
        await db.execute(
            select(Batch, Trip.title)
            .join(Trip, Trip.id == Batch.trip_id)
            .where(Batch.start_date >= start_day, Batch.start_date < end_day)
            .order_by(Batch.start_date)
        )
    ).all()
    overheads = (
        await db.execute(
            select(FinanceEntry)
            .where(
                FinanceEntry.kind == FinanceEntryKind.OVERHEAD.value,
                FinanceEntry.entry_date >= start_day,
                FinanceEntry.entry_date < end_day,
            )
            .order_by(FinanceEntry.entry_date.desc(), FinanceEntry.created_at.desc())
        )
    ).scalars()
    prev_year, prev_mon = _shift_month(year, mon, -1)
    return AdminFinancePnlResponse(
        month=f"{year:04d}-{mon:02d}",
        summary=await _monthly_summary(db, year, mon),
        previous=await _monthly_summary(db, prev_year, prev_mon),
        batches=await _batch_pnl_rows(db, [(b, t) for b, t in batch_rows]),
        overheads=[_entry_response(e) for e in overheads],
    )


async def get_batch_finance(db: AsyncSession, batch_id: uuid.UUID) -> AdminBatchFinanceResponse:
    row = (
        await db.execute(
            select(Batch, Trip.title)
            .join(Trip, Trip.id == Batch.trip_id)
            .where(Batch.id == batch_id)
        )
    ).first()
    if row is None:
        raise NotFoundError("Batch was not found.")
    entries = (
        await db.execute(
            select(FinanceEntry)
            .where(FinanceEntry.batch_id == batch_id)
            .order_by(FinanceEntry.entry_date.desc(), FinanceEntry.created_at.desc())
        )
    ).scalars()
    pnl = (await _batch_pnl_rows(db, [(row[0], row[1])]))[0]
    return AdminBatchFinanceResponse(pnl=pnl, entries=[_entry_response(e) for e in entries])


def _assert_kind_allowed(admin: AdminUser, kind: str) -> None:
    """Batch expenses for anyone past the route guard; overheads and margins are finance work,
    unless a super admin granted `can_manage_expenses` to this user."""
    if kind == FinanceEntryKind.EXPENSE.value:
        return
    if admin.role.slug in {AdminRoleSlug.SUPER_ADMIN.value, AdminRoleSlug.FINANCE_MANAGER.value}:
        return
    if capability_override(admin, StaffCapability.MANAGE_EXPENSES) is True:
        return
    raise ForbiddenError("Your role may only log batch expenses.")


async def create_finance_entry(
    db: AsyncSession, payload: AdminFinanceEntryCreateRequest, *, admin: AdminUser
) -> AdminFinanceEntryResponse:
    _assert_kind_allowed(admin, payload.kind)
    category = _validate_category(payload.kind, payload.category)
    if payload.kind == FinanceEntryKind.EXPENSE.value and payload.batch_id is None:
        raise AppError("Trip expenses must be logged against a batch.", status_code=422)
    if payload.kind == FinanceEntryKind.OVERHEAD.value and payload.batch_id is not None:
        raise AppError("Monthly overheads cannot be tied to a batch.", status_code=422)
    if payload.batch_id is not None and await db.get(Batch, payload.batch_id) is None:
        raise NotFoundError("Batch was not found.")

    entry = FinanceEntry(
        kind=payload.kind,
        category=category,
        batch_id=payload.batch_id,
        amount_paise=_to_paise(payload.amount_inr),
        entry_date=payload.entry_date or today_ist(),
        note=payload.note,
        receipt_object_key=_validate_receipt_key(payload.receipt_object_key),
        created_by_admin_id=admin.id,
        updated_by_admin_id=admin.id,
    )
    db.add(entry)
    await db.flush()
    _audit(db, admin=admin, action="finance.entry_created", entry=entry)
    await db.commit()
    await db.refresh(entry)
    return _entry_response(entry)


async def _get_entry(db: AsyncSession, entry_id: uuid.UUID) -> FinanceEntry:
    entry = (
        await db.execute(select(FinanceEntry).where(FinanceEntry.id == entry_id).with_for_update())
    ).scalar_one_or_none()
    if entry is None:
        raise NotFoundError("Finance entry was not found.")
    return entry


async def update_finance_entry(
    db: AsyncSession,
    entry_id: uuid.UUID,
    payload: AdminFinanceEntryUpdateRequest,
    *,
    admin: AdminUser,
) -> AdminFinanceEntryResponse:
    entry = await _get_entry(db, entry_id)
    _assert_kind_allowed(admin, entry.kind)
    fields = payload.model_fields_set
    if "category" in fields and payload.category is not None:
        entry.category = _validate_category(entry.kind, payload.category)
    if "amount_inr" in fields and payload.amount_inr is not None:
        entry.amount_paise = _to_paise(payload.amount_inr)
    if "entry_date" in fields and payload.entry_date is not None:
        entry.entry_date = payload.entry_date
    if "note" in fields:
        entry.note = payload.note
    if "receipt_object_key" in fields:
        entry.receipt_object_key = _validate_receipt_key(payload.receipt_object_key)
    entry.updated_by_admin_id = admin.id
    _audit(db, admin=admin, action="finance.entry_updated", entry=entry)
    await db.commit()
    await db.refresh(entry)
    return _entry_response(entry)


async def delete_finance_entry(db: AsyncSession, entry_id: uuid.UUID, *, admin: AdminUser) -> None:
    entry = await _get_entry(db, entry_id)
    _assert_kind_allowed(admin, entry.kind)
    _audit(db, admin=admin, action="finance.entry_deleted", entry=entry)
    await db.delete(entry)
    await db.commit()


async def issue_finance_receipt_view_url(
    db: AsyncSession,
    entry_id: uuid.UUID,
    *,
    admin: AdminUser,
    presigner: S3Presigner,
) -> IdPhotoViewUrlResponse:
    """Short-lived presigned GET URL for a finance entry's private receipt."""
    entry = await db.get(FinanceEntry, entry_id)
    if entry is None or not entry.receipt_object_key:
        raise NotFoundError("No receipt was found for this finance entry.")
    _assert_kind_allowed(admin, entry.kind)
    settings = get_settings()
    bucket = settings.s3_private_bucket
    if not bucket:
        raise AppError(
            "Private document storage is not configured.",
            status_code=503,
            code="storage_unconfigured",
        )
    expires_in = settings.s3_presigned_expire_seconds
    view_url = presigner.generate_presigned_get_url(
        bucket=bucket,
        object_key=entry.receipt_object_key,
        expires_in=expires_in,
    )
    db.add(
        AuditLog(
            actor_admin_id=admin.id,
            action="finance.receipt_viewed",
            resource_type="finance_entry",
            resource_id=str(entry.id),
            details={"kind": entry.kind, "category": entry.category},
        )
    )
    await db.commit()
    return IdPhotoViewUrlResponse(view_url=view_url, expires_in_seconds=expires_in)
