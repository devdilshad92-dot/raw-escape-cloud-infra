"""Payment milestones for group bookings.

A schedule says what is due and when. It never holds money: what each instalment has
covered is worked out on every read from the booking's own balance
(``total_amount_inr - balance_due_inr``), applied to instalments in due order. Shares,
payments and refunds keep their own records, so nothing is counted twice.
"""

import uuid
from collections import defaultdict
from datetime import date

from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.clock import today_ist
from app.core.exceptions import AppError, ConflictError, NotFoundError
from app.models import (
    AdminUser,
    AuditLog,
    Batch,
    Booking,
    BookingPaymentMilestone,
    BookingStatus,
    Quotation,
)
from app.schemas.payment_schedule import (
    PaymentMilestoneView,
    PaymentScheduleResponse,
    PaymentScheduleUpdateRequest,
)
from app.services.public_catalog import format_inr
from app.services.quotation_documents import split_amount

ELIGIBLE_STATUSES = frozenset(
    {
        BookingStatus.CONFIRMED.value,
        BookingStatus.PARTIALLY_REFUNDED.value,
        BookingStatus.COMPLETED.value,
    }
)
SCHEDULE_STALE_MESSAGE = (
    "Someone else changed this payment schedule after you opened it. "
    "Reload to see the latest schedule, then make your change again."
)


def covered_inr(booking: Booking) -> int:
    """How much of the booking's current total is settled."""
    return max(0, booking.total_amount_inr - booking.balance_due_inr)


def _waterfall(
    rows: list[BookingPaymentMilestone], covered: int, today: date, start_date: date | None
) -> list[PaymentMilestoneView]:
    views: list[PaymentMilestoneView] = []
    left = covered
    for row in sorted(rows, key=lambda r: (r.due_on, r.sequence)):
        applied = min(left, row.amount_inr)
        left -= applied
        remaining = row.amount_inr - applied
        views.append(
            PaymentMilestoneView(
                id=row.id,
                sequence=row.sequence,
                label=row.label,
                due_on=row.due_on,
                amount_inr=row.amount_inr,
                covered_inr=applied,
                remaining_inr=remaining,
                payment_status="PAID" if remaining == 0 else ("PARTIAL" if applied else "UNPAID"),
                is_overdue=remaining > 0 and row.due_on < today,
                due_today=remaining > 0 and row.due_on == today,
                after_departure=start_date is not None and row.due_on > start_date,
            )
        )
    return views


def _plain(
    rows: list[BookingPaymentMilestone], start_date: date | None
) -> list[PaymentMilestoneView]:
    """Rows without payment figures, for a schedule that needs a review first."""
    return [
        PaymentMilestoneView(
            id=row.id,
            sequence=row.sequence,
            label=row.label,
            due_on=row.due_on,
            amount_inr=row.amount_inr,
            after_departure=start_date is not None and row.due_on > start_date,
        )
        for row in sorted(rows, key=lambda r: (r.due_on, r.sequence))
    ]


def _review_reasons(booking: Booking, rows: list[BookingPaymentMilestone]) -> list[str]:
    reasons: list[str] = []
    scheduled = sum(r.amount_inr for r in rows)
    if scheduled != booking.total_amount_inr:
        reasons.append(
            f"The booking total is now {format_inr(booking.total_amount_inr)} but the "
            f"instalments add up to {format_inr(scheduled)}."
        )
    if booking.payment_schedule_batch_id and booking.payment_schedule_batch_id != booking.batch_id:
        reasons.append("The booking moved to another departure; check the due dates.")
    return reasons


def _build(
    booking: Booking,
    rows: list[BookingPaymentMilestone],
    start_date: date | None,
    suggestion: list[PaymentMilestoneView],
) -> PaymentScheduleResponse:
    covered = covered_inr(booking)
    scheduled = sum(r.amount_inr for r in rows)
    reasons: list[str] = []
    if not rows:
        state = "NONE"
        views: list[PaymentMilestoneView] = []
    elif booking.status not in ELIGIBLE_STATUSES:
        state = "NOT_ELIGIBLE"
        views = _plain(rows, start_date)
    else:
        reasons = _review_reasons(booking, rows)
        state = "NEEDS_REVIEW" if reasons else "OK"
        views = (
            _plain(rows, start_date)
            if reasons
            else _waterfall(rows, covered, today_ist(), start_date)
        )
    return PaymentScheduleResponse(
        booking_id=booking.id,
        revision=booking.payment_schedule_revision or 0,
        state=state,
        review_reasons=reasons,
        total_inr=booking.total_amount_inr,
        covered_inr=covered,
        balance_due_inr=booking.balance_due_inr,
        scheduled_inr=scheduled,
        mismatch_inr=booking.total_amount_inr - scheduled if rows else 0,
        milestones=views,
        quotation_suggestion=suggestion,
    )


async def _rows(db: AsyncSession, booking_id: uuid.UUID) -> list[BookingPaymentMilestone]:
    return list(
        (
            await db.execute(
                select(BookingPaymentMilestone)
                .where(BookingPaymentMilestone.booking_id == booking_id)
                .order_by(BookingPaymentMilestone.due_on, BookingPaymentMilestone.sequence)
                .execution_options(populate_existing=True)
            )
        ).scalars()
    )


async def _suggestion(db: AsyncSession, booking: Booking) -> list[PaymentMilestoneView]:
    """The accepted quotation's instalments, split over the booking's current total."""
    if booking.quotation_id is None or booking.total_amount_inr <= 0:
        return []
    raw = await db.scalar(
        select(Quotation.payment_schedule).where(Quotation.id == booking.quotation_id)
    )
    parts = [p for p in (raw or []) if isinstance(p, dict) and p.get("percent")]
    if not parts:
        return []
    amounts = split_amount(booking.total_amount_inr, [int(p["percent"]) for p in parts])
    views: list[PaymentMilestoneView] = []
    for index, (part, amount) in enumerate(zip(parts, amounts, strict=True), start=1):
        due = part.get("dueDate")
        views.append(
            PaymentMilestoneView(
                sequence=index,
                label=str(part.get("label") or f"Instalment {index}")[:80],
                due_on=date.fromisoformat(due) if isinstance(due, str) and due else None,
                amount_inr=amount,
            )
        )
    return [v for v in views if v.amount_inr > 0]


async def _response(db: AsyncSession, booking: Booking) -> PaymentScheduleResponse:
    rows = await _rows(db, booking.id)
    start_date = await db.scalar(select(Batch.start_date).where(Batch.id == booking.batch_id))
    suggestion = [] if rows else await _suggestion(db, booking)
    return _build(booking, rows, start_date, suggestion)


async def get_payment_schedule(db: AsyncSession, booking_id: uuid.UUID) -> PaymentScheduleResponse:
    # A share lock waits for a schedule writer, so the revision and rows match.
    booking = await db.get(
        Booking, booking_id, with_for_update={"read": True}, populate_existing=True
    )
    if booking is None:
        raise NotFoundError("Booking was not found.")
    response = await _response(db, booking)
    await db.commit()
    return response


def _snapshot(rows: list[tuple[str, date, int]]) -> list[dict]:
    return [
        {"label": label, "due_on": due.isoformat(), "amount_inr": amount}
        for label, due, amount in rows
    ]


async def replace_payment_schedule(
    db: AsyncSession,
    booking_id: uuid.UUID,
    payload: PaymentScheduleUpdateRequest,
    *,
    admin: AdminUser,
) -> PaymentScheduleResponse:
    booking = await db.get(Booking, booking_id, with_for_update=True, populate_existing=True)
    if booking is None:
        raise NotFoundError("Booking was not found.")
    current = await _rows(db, booking.id)
    before = [(r.label, r.due_on, r.amount_inr) for r in current]
    after = [(m.label, m.due_on, m.amount_inr) for m in payload.milestones]

    # A repeated identical save (double click, retry) changes nothing.
    if before == after and booking.payment_schedule_batch_id in (None, booking.batch_id):
        response = await _response(db, booking)
        await db.commit()
        return response
    if payload.expected_revision != (booking.payment_schedule_revision or 0):
        raise ConflictError(SCHEDULE_STALE_MESSAGE, code="payment_schedule_stale")
    if after:
        if booking.status not in ELIGIBLE_STATUSES:
            raise ConflictError("Only confirmed bookings can have a payment schedule.")
        total = sum(amount for _, _, amount in after)
        if total != booking.total_amount_inr:
            raise AppError(
                f"The instalments add up to {format_inr(total)}; the booking total is "
                f"{format_inr(booking.total_amount_inr)}.",
                status_code=422,
                code="schedule_total_mismatch",
            )

    await db.execute(
        delete(BookingPaymentMilestone).where(BookingPaymentMilestone.booking_id == booking.id)
    )
    await db.flush()
    for sequence, (label, due_on, amount) in enumerate(after, start=1):
        db.add(
            BookingPaymentMilestone(
                booking_id=booking.id,
                sequence=sequence,
                label=label,
                due_on=due_on,
                amount_inr=amount,
                created_by_admin_id=admin.id,
            )
        )
    previous_batch = booking.payment_schedule_batch_id
    booking.payment_schedule_revision = (booking.payment_schedule_revision or 0) + 1
    booking.payment_schedule_batch_id = booking.batch_id if after else None
    db.add(
        AuditLog(
            actor_admin_id=admin.id,
            action="booking.payment_schedule_updated",
            resource_type="booking",
            resource_id=str(booking.id),
            details={
                "reason": payload.reason,
                "revision": booking.payment_schedule_revision,
                "booking_total_inr": booking.total_amount_inr,
                "previous_batch_id": str(previous_batch) if previous_batch else None,
                "batch_id": str(booking.batch_id),
                "before": _snapshot(before),
                "after": _snapshot(after),
            },
        )
    )
    await db.flush()
    # Built while the booking is still locked, so it shows this writer's schedule.
    response = await _response(db, booking)
    await db.commit()
    return response


async def schedule_dues(
    db: AsyncSession, bookings: list[tuple[Booking, date | None]]
) -> dict[uuid.UUID, tuple[date, int, int]]:
    """Next due date, its remaining amount and the overdue total (paise) per booking.

    Only schedules in a good state count; one that needs a review shows nothing, so staff
    fall back to the booking balance instead of a wrong reminder.
    """
    by_id = {b.id: (b, start) for b, start in bookings if b.status in ELIGIBLE_STATUSES}
    if not by_id:
        return {}
    grouped: dict[uuid.UUID, list[BookingPaymentMilestone]] = defaultdict(list)
    rows = (
        await db.execute(
            select(BookingPaymentMilestone).where(
                BookingPaymentMilestone.booking_id.in_(list(by_id))
            )
        )
    ).scalars()
    for row in rows:
        grouped[row.booking_id].append(row)
    today = today_ist()
    out: dict[uuid.UUID, tuple[date, int, int]] = {}
    for booking_id, items in grouped.items():
        booking, start = by_id[booking_id]
        if _review_reasons(booking, items):
            continue
        views = [
            v for v in _waterfall(items, covered_inr(booking), today, start) if v.remaining_inr
        ]
        if not views or views[0].due_on is None:
            continue
        next_on = views[0].due_on
        next_due = sum(v.remaining_inr or 0 for v in views if v.due_on == next_on)
        overdue = sum(v.remaining_inr or 0 for v in views if v.is_overdue)
        out[booking_id] = (next_on, next_due * 100, overdue * 100)
    return out
