"""Money records worth a second look, and the cash expected in and out.

A match here means "please check", never that anyone did something wrong.
"""

import uuid
from collections import defaultdict
from collections.abc import Callable, Sequence
from datetime import UTC, date, datetime, timedelta
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.clock import today_ist
from app.models import (
    AdminUser,
    Batch,
    Booking,
    FinanceApprovalStatus,
    FinanceEntry,
    FinanceEntryKind,
    Payment,
    Refund,
    Trip,
    Vendor,
    VendorBill,
    VendorPayment,
)
from app.schemas.insights import (
    CashFlowLine,
    CashFlowPeriod,
    CashFlowResponse,
    FinanceReviewResponse,
    ReviewItem,
)
from app.services.departures import ACTIVE_BOOKING_STATUSES
from app.services.insights.settings import get_insights_config
from app.services.insights.travel_dates import ist_day, month_start

_LOOK_BACK_DAYS = 180
_EXPENSE = FinanceEntryKind.EXPENSE.value
_APPROVED = FinanceApprovalStatus.APPROVED.value


def rupees(paise: int) -> str:
    return f"₹{paise / 100:,.2f}".removesuffix(".00")


def label(category: str) -> str:
    return category.replace("_", " ").capitalize()


def close_repeats(
    rows: Sequence[Any], key: Callable[[Any], object], on: Callable[[Any], date], days: int
) -> list[tuple[Any, Any]]:
    """Neighbouring rows with the same key dated within `days` of each other."""
    groups: dict[object, list[Any]] = defaultdict(list)
    for row in rows:
        groups[key(row)].append(row)
    pairs = []
    for group in groups.values():
        group.sort(key=on)
        pairs += [
            (a, b) for a, b in zip(group, group[1:], strict=False) if (on(b) - on(a)).days <= days
        ]
    return pairs


async def _open_bills(db: AsyncSession) -> list[tuple[VendorBill, str, int]]:
    """(bill, vendor, amount still to pay) for every bill not fully paid."""
    paid = (
        select(VendorPayment.bill_id, func.sum(VendorPayment.amount_paise).label("paid"))
        .where(VendorPayment.voided_at.is_(None))
        .group_by(VendorPayment.bill_id)
        .subquery()
    )
    left = VendorBill.amount_paise - func.coalesce(paid.c.paid, 0)
    rows = await db.execute(
        select(VendorBill, Vendor.name, left)
        .join(Vendor, Vendor.id == VendorBill.vendor_id)
        .outerjoin(paid, paid.c.bill_id == VendorBill.id)
        .where(VendorBill.cancelled_at.is_(None), left > 0)
        .order_by(VendorBill.due_date)
    )
    return [(bill, name, int(amount)) for bill, name, amount in rows.all()]


async def _unpaid_reimbursements(
    db: AsyncSession,
) -> list[tuple[uuid.UUID, str, int, date]]:
    rows = await db.execute(
        select(
            AdminUser.id,
            AdminUser.full_name,
            func.sum(FinanceEntry.amount_paise),
            func.min(FinanceEntry.entry_date),
        )
        .join(AdminUser, AdminUser.id == FinanceEntry.paid_by_admin_id)
        .where(
            FinanceEntry.kind == _EXPENSE,
            FinanceEntry.approval_status == _APPROVED,
            FinanceEntry.reimbursed_at.is_(None),
        )
        .group_by(AdminUser.id, AdminUser.full_name)
        .order_by(AdminUser.full_name)
    )
    return [(who, name, int(total), first) for who, name, total, first in rows.all()]


async def finance_review(db: AsyncSession) -> FinanceReviewResponse:
    config = await get_insights_config(db)
    today = today_ist()
    items: list[ReviewItem] = []

    old = datetime.now(UTC) - timedelta(days=config.refund_old_days)
    for refund, reference in (
        await db.execute(
            select(Refund, Booking.public_reference)
            .join(Booking, Booking.id == Refund.booking_id)
            .where(Refund.status == "PENDING", Refund.created_at < old)
            .order_by(Refund.created_at)
        )
    ).all():
        asked = ist_day(refund.created_at)
        items.append(
            ReviewItem(
                key=f"REFUND_OLD:{refund.id}",
                check="REFUND_OLD",
                title=f"Refund for {reference} is still pending",
                why=f"Requested {(today - asked).days} days ago. The limit is "
                f"{config.refund_old_days} days.",
                amount_paise=refund.amount_paise,
                on_date=asked,
                tab="bookings",
            )
        )
    refunded = (
        select(func.coalesce(func.sum(Refund.amount_paise), 0))
        .where(Refund.payment_id == Payment.id, Refund.status.in_(("PENDING", "PROCESSED")))
        .scalar_subquery()
    )
    for payment, reference in (
        await db.execute(
            select(Payment, Booking.public_reference)
            .join(Booking, Booking.id == Payment.booking_id)
            .where(
                Payment.status == "CAPTURED",
                Payment.failure_reason.ilike("%refund required%"),
                refunded == 0,
            )
            .order_by(Payment.captured_at)
        )
    ).all():
        items.append(
            ReviewItem(
                key=f"PAYMENT_NEEDS_REFUND:{payment.id}",
                check="PAYMENT_NEEDS_REFUND",
                title=f"A payment on {reference} does not match its booking",
                why=payment.failure_reason or "",
                amount_paise=payment.amount_paise,
                on_date=ist_day(payment.captured_at) if payment.captured_at else None,
                tab="bookings",
            )
        )

    for bill, vendor, left in await _open_bills(db):
        if bill.due_date is not None and bill.due_date < today:
            items.append(
                ReviewItem(
                    key=f"BILL_OVERDUE:{bill.id}",
                    check="BILL_OVERDUE",
                    title=f"{vendor}: {bill.description}",
                    why=f"Due {(today - bill.due_date).days} days ago. {rupees(left)} is unpaid.",
                    amount_paise=left,
                    on_date=bill.due_date,
                    tab="vendors",
                    batch_id=bill.batch_id,
                )
            )
    for who, name, total, first in await _unpaid_reimbursements(db):
        items.append(
            ReviewItem(
                key=f"REIMBURSEMENT_WAITING:{who}",
                check="REIMBURSEMENT_WAITING",
                title=f"{name} is waiting to be paid back",
                why=f"Approved expenses since {first.day} {first:%b %Y}.",
                amount_paise=total,
                on_date=first,
                tab="money",
            )
        )

    since = today - timedelta(days=_LOOK_BACK_DAYS)
    bills = list(
        await db.scalars(
            select(VendorBill).where(
                VendorBill.cancelled_at.is_(None), VendorBill.bill_date >= since
            )
        )
    )
    names = {v: name for v, name in (await db.execute(select(Vendor.id, Vendor.name))).all()}
    for first_bill, second in close_repeats(
        bills,
        lambda b: (b.vendor_id, b.amount_paise),
        lambda b: b.bill_date,
        config.duplicate_bill_days,
    ):
        apart = (second.bill_date - first_bill.bill_date).days
        items.append(
            ReviewItem(
                key=f"POSSIBLE_DUPLICATE_BILL:{second.id}",
                check="POSSIBLE_DUPLICATE_BILL",
                title=f"Two bills of {rupees(second.amount_paise)} from {names[second.vendor_id]}",
                why=f'"{first_bill.description}" and "{second.description}", {apart} days apart.',
                amount_paise=second.amount_paise,
                on_date=second.bill_date,
                tab="vendors",
                batch_id=second.batch_id,
            )
        )
    expenses = list(
        await db.scalars(
            select(FinanceEntry).where(
                FinanceEntry.kind == _EXPENSE,
                FinanceEntry.approval_status != FinanceApprovalStatus.REJECTED.value,
                FinanceEntry.entry_date >= since,
            )
        )
    )
    for first_entry, entry in close_repeats(
        expenses,
        lambda e: (e.batch_id, e.category, e.amount_paise),
        lambda e: e.entry_date,
        config.duplicate_expense_days,
    ):
        apart = (entry.entry_date - first_entry.entry_date).days
        items.append(
            ReviewItem(
                key=f"POSSIBLE_DUPLICATE_EXPENSE:{entry.id}",
                check="POSSIBLE_DUPLICATE_EXPENSE",
                title=f"Same {label(entry.category)} expense entered twice",
                why=f"{rupees(entry.amount_paise)} on the same departure, {apart} days apart.",
                amount_paise=entry.amount_paise,
                on_date=entry.entry_date,
                tab="money",
                batch_id=entry.batch_id,
            )
        )
    for entry in expenses:
        if (
            entry.receipt_object_key is None
            and entry.amount_paise > config.receipt_needed_above_inr * 100
        ):
            items.append(
                ReviewItem(
                    key=f"NO_RECEIPT:{entry.id}",
                    check="NO_RECEIPT",
                    title=f"{label(entry.category)} expense has no receipt",
                    why=f"Above {rupees(config.receipt_needed_above_inr * 100)}.",
                    amount_paise=entry.amount_paise,
                    on_date=entry.entry_date,
                    tab="money",
                    batch_id=entry.batch_id,
                )
            )
    items += await _unusual_costs(
        db, today, config.min_past_departures, config.cost_above_usual_percent
    )
    return FinanceReviewResponse(items=items, calculated_at=datetime.now(UTC))


async def _unusual_costs(
    db: AsyncSession, today: date, min_past: int, above_percent: int
) -> list[ReviewItem]:
    """Departures whose approved cost per traveller is well above the same trek's others."""
    seats = (
        select(Booking.batch_id, func.sum(Booking.seat_count).label("seats"))
        .where(Booking.status.in_(ACTIVE_BOOKING_STATUSES))
        .group_by(Booking.batch_id)
        .subquery()
    )
    cost = (
        select(FinanceEntry.batch_id, func.sum(FinanceEntry.amount_paise).label("cost"))
        .where(FinanceEntry.kind == _EXPENSE, FinanceEntry.approval_status == _APPROVED)
        .group_by(FinanceEntry.batch_id)
        .subquery()
    )
    by_trip: dict[uuid.UUID, list[tuple[Batch, str, int, int]]] = defaultdict(list)
    for batch, title, total, people in (
        await db.execute(
            select(Batch, Trip.title, cost.c.cost, seats.c.seats)
            .join(Trip, Trip.id == Batch.trip_id)
            .join(cost, cost.c.batch_id == Batch.id)
            .join(seats, seats.c.batch_id == Batch.id)
            .where(Batch.end_date < today)
        )
    ).all():
        by_trip[batch.trip_id].append((batch, title, int(total), int(people)))
    found = []
    for rows in by_trip.values():
        for batch, title, total, people in rows:
            others = [t // p for b, _, t, p in rows if b.id != batch.id and p > 0]
            if len(others) < min_past or people <= 0 or batch.end_date < today - timedelta(days=60):
                continue
            usual, per_head = sum(others) // len(others), total // people
            if usual > 0 and per_head * 100 > usual * (100 + above_percent):
                found.append(
                    ReviewItem(
                        key=f"COST_ABOVE_USUAL:{batch.id}",
                        check="COST_ABOVE_USUAL",
                        title=f"{title} · {batch.batch_code} cost more than usual",
                        why=(
                            f"{rupees(per_head)} per traveller. The average of "
                            f"{len(others)} other departures is {rupees(usual)}."
                        ),
                        amount_paise=total,
                        on_date=batch.end_date,
                        tab="money",
                        batch_id=batch.id,
                    )
                )
    return found


async def cash_flow(db: AsyncSession) -> CashFlowResponse:
    """Money expected in and out. The bank balance is not recorded, so only movement is shown."""
    today = today_ist()
    dated: list[CashFlowLine] = []
    undated: list[CashFlowLine] = []
    for batch, title, due in (
        await db.execute(
            select(Batch, Trip.title, func.sum(Booking.balance_due_inr))
            .join(Booking, Booking.batch_id == Batch.id)
            .join(Trip, Trip.id == Batch.trip_id)
            .where(Booking.status.in_(ACTIVE_BOOKING_STATUSES), Booking.balance_due_inr > 0)
            .group_by(Batch.id, Trip.title)
            .order_by(Batch.start_date)
        )
    ).all():
        dated.append(
            CashFlowLine(
                kind="BALANCE",
                label=f"Balances for {title} · {batch.batch_code}",
                amount_paise=int(due) * 100,
                on_date=max(batch.start_date, today),
                batch_id=batch.id,
            )
        )
    for bill, vendor, left in await _open_bills(db):
        line = CashFlowLine(
            kind="VENDOR_BILL",
            label=f"{vendor}: {bill.description}",
            amount_paise=-left,
            on_date=max(bill.due_date, today) if bill.due_date else None,
            batch_id=bill.batch_id,
        )
        (dated if bill.due_date else undated).append(line)
    for _, name, total, _first in await _unpaid_reimbursements(db):
        dated.append(
            CashFlowLine(
                kind="REIMBURSEMENT",
                label=f"Pay back {name}",
                amount_paise=-total,
                on_date=today,
            )
        )
    pending = int(
        await db.scalar(
            select(func.coalesce(func.sum(Refund.amount_paise), 0)).where(
                Refund.status == "PENDING"
            )
        )
        or 0
    )
    if pending:
        dated.append(
            CashFlowLine(
                kind="REFUND", label="Refunds in progress", amount_paise=-pending, on_date=today
            )
        )
    dated.sort(key=lambda line: (line.on_date or today, line.label))

    periods = []
    for days in (7, 30, 60):
        amounts = [
            line.amount_paise
            for line in dated
            if line.on_date and line.on_date <= today + timedelta(days=days)
        ]
        coming, going = sum(a for a in amounts if a > 0), -sum(a for a in amounts if a < 0)
        periods.append(
            CashFlowPeriod(days=days, in_paise=coming, out_paise=going, net_paise=coming - going)
        )
    overheads = int(
        await db.scalar(
            select(func.coalesce(func.sum(FinanceEntry.amount_paise), 0)).where(
                FinanceEntry.kind == FinanceEntryKind.OVERHEAD.value,
                FinanceEntry.approval_status == _APPROVED,
                FinanceEntry.entry_date >= month_start(today, -3),
                FinanceEntry.entry_date < month_start(today, 0),
            )
        )
        or 0
    )
    return CashFlowResponse(
        periods=periods,
        dated=dated,
        undated=undated,
        usual_monthly_overheads_paise=overheads // 3,
        notes=[
            "Balances have no due date, so they are placed on the departure date.",
            "Overdue amounts, refunds and reimbursements are counted as due today.",
            "New bookings are not guessed. The bank balance is not recorded here.",
        ],
        calculated_at=datetime.now(UTC),
    )
