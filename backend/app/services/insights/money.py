"""What a departure is heading for: projected profit and the seats it needs to break even.

Built on the same profit row as the Money tab, so both always agree on what has happened.
"""

import uuid
from collections import defaultdict
from dataclasses import dataclass, field
from datetime import UTC, date, datetime

from sqlalchemy import delete, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import NotFoundError
from app.models import (
    AdminUser,
    AuditLog,
    Batch,
    BatchCostEstimate,
    Booking,
    FinanceApprovalStatus,
    FinanceEntry,
    FinanceEntryKind,
    Refund,
    Trip,
    Vendor,
    VendorBill,
    VendorCategory,
)
from app.schemas.insights import (
    EXPENSE_CATEGORIES,
    BatchCostPlanResponse,
    CategoryCost,
    CostEstimateLine,
    CostEstimatesRequest,
    DepartureProjection,
    ProjectionScenario,
)
from app.services.departures import ACTIVE_BOOKING_STATUSES
from app.services.finance import _batch_pnl_rows
from app.services.public_catalog import clean_packages

# A vendor bill with no expense yet is counted under the closest expense category.
_VENDOR_TO_EXPENSE = {
    VendorCategory.TRANSPORT.value: "TAXI_JEEP",
    VendorCategory.STAY.value: "RESORT_FOOD",
    VendorCategory.FOOD.value: "RESORT_FOOD",
    VendorCategory.GUIDE.value: "LOCAL_GUIDE",
}


def planned_paise(lines: list[CostEstimateLine], seats: int) -> int:
    """Planned cost of one category for this many travellers."""
    total = 0
    for line in lines:
        if line.basis == "PER_TRAVELLER":
            total += line.amount_inr * seats
        elif line.basis == "PER_VEHICLE":
            per = line.seats_per_vehicle or 1
            total += line.amount_inr * -(-seats // per)
        else:
            total += line.amount_inr
    return total * 100


@dataclass
class _Money:
    seats: int = 0
    balance_inr: int = 0
    pending_refunds: int = 0
    committed: dict[str, int] = field(default_factory=lambda: defaultdict(int))
    lines: dict[str, list[CostEstimateLine]] = field(default_factory=lambda: defaultdict(list))


def seat_price_inr(batch: Batch, trip: Trip) -> int:
    """Lowest price a new traveller could pay today."""
    packages = clean_packages(trip.packages)
    return min((int(p["price_inr"]) for p in packages), default=batch.price_inr)


def build_projection(batch: Batch, trip: Trip, pnl, money: _Money) -> DepartureProjection:  # type: ignore[no-untyped-def]
    actual: dict[str, int] = dict(pnl.expense_by_category_paise)
    used = set(actual) | set(money.committed) | set(money.lines)
    ordered = [c for c in EXPENSE_CATEGORIES if c in used] + sorted(used - set(EXPENSE_CATEGORIES))

    def cost_at(category: str, seats: int) -> int:
        real = actual.get(category, 0) + money.committed.get(category, 0)
        lines = money.lines.get(category, [])
        if lines and all(line.is_complete for line in lines):
            return real
        # A part-paid category keeps its plan until the real cost passes it.
        return max(real, planned_paise(lines, seats))

    def total_cost(seats: int) -> int:
        return sum(cost_at(c, seats) for c in ordered)

    received = pnl.collected_paise - pnl.refunded_paise + pnl.moved_paise
    still_due = money.balance_inr * 100
    income_now = (
        received - money.pending_refunds + still_due + pnl.margin_paise - pnl.tax_collected_paise
    )
    seats_now = money.seats
    capacity = max(seats_now, batch.total_seats - batch.blocked_seats)
    price = seat_price_inr(batch, trip)

    def income_at(seats: int) -> int:
        if seats >= seats_now:
            return income_now + (seats - seats_now) * price * 100
        return income_now * seats // seats_now

    missing = [c for c in EXPENSE_CATEGORIES if c != "OTHER" and c not in used]
    per_traveller = sum(
        line.amount_inr
        for lines in money.lines.values()
        for line in lines
        if line.basis == "PER_TRAVELLER" and not line.is_complete
    )
    break_even = next((n for n in range(1, capacity + 1) if income_at(n) >= total_cost(n)), None)
    profit_now = income_now - total_cost(seats_now)
    needed: int | None = None
    if not used:
        status, break_even = "COSTS_MISSING", None
    elif seats_now > 0 and profit_now >= 0:
        status = "REACHED"
    elif price <= per_traveller:
        status = "LOSS_PER_SEAT"
    else:
        # Vehicles add cost in steps, so look only at sizes the group can still grow to.
        target = next(
            (n for n in range(max(1, seats_now), capacity + 1) if income_at(n) >= total_cost(n)),
            None,
        )
        status = "SEATS_NEEDED" if target is not None else "NOT_REACHABLE"
        break_even = target
        needed = target - seats_now if target is not None else None

    points = [("now", seats_now)]
    if break_even is not None and break_even != seats_now:
        points.append(("break_even", break_even))
    if capacity not in {s for _, s in points}:
        points.append(("full", capacity))
    return DepartureProjection(
        batch_id=batch.id,
        trip_title=trip.title,
        batch_code=batch.batch_code,
        start_date=batch.start_date,
        travellers=seats_now,
        capacity=capacity,
        received_paise=received,
        owed_to_customers_paise=money.pending_refunds,
        still_to_collect_paise=still_due,
        margin_paise=pnl.margin_paise,
        tax_paise=pnl.tax_collected_paise,
        projected_income_paise=income_now,
        projected_cost_paise=total_cost(seats_now),
        projected_profit_paise=profit_now,
        credit_used_paise=pnl.credit_used_paise,
        seat_price_inr=price,
        categories=[
            CategoryCost(
                category=c,
                actual_paise=actual.get(c, 0),
                committed_paise=money.committed.get(c, 0),
                planned_paise=planned_paise(money.lines.get(c, []), seats_now),
                still_expected_paise=cost_at(c, seats_now)
                - actual.get(c, 0)
                - money.committed.get(c, 0),
                complete=bool(money.lines.get(c)) and all(x.is_complete for x in money.lines[c]),
            )
            for c in ordered
        ],
        missing_categories=missing,
        incomplete=bool(missing),
        break_even_status=status,  # type: ignore[arg-type]
        break_even_seats=break_even,
        seats_needed=needed,
        scenarios=[
            ProjectionScenario(
                key=key,  # type: ignore[arg-type]
                seats=seats,
                income_paise=income_at(seats),
                cost_paise=total_cost(seats),
                profit_paise=income_at(seats) - total_cost(seats),
            )
            for key, seats in points
        ],
        calculated_at=datetime.now(UTC),
    )


async def load_projections(
    db: AsyncSession, pairs: list[tuple[Batch, Trip]]
) -> dict[uuid.UUID, DepartureProjection]:
    """Project many departures with the same handful of queries, however many there are."""
    if not pairs:
        return {}
    ids = [batch.id for batch, _ in pairs]
    money: dict[uuid.UUID, _Money] = defaultdict(_Money)
    for batch_id, seats, balance in (
        await db.execute(
            select(
                Booking.batch_id, func.sum(Booking.seat_count), func.sum(Booking.balance_due_inr)
            )
            .where(Booking.batch_id.in_(ids), Booking.status.in_(ACTIVE_BOOKING_STATUSES))
            .group_by(Booking.batch_id)
        )
    ).all():
        money[batch_id].seats, money[batch_id].balance_inr = int(seats), int(balance)
    for batch_id, total in (
        await db.execute(
            select(Booking.batch_id, func.sum(Refund.amount_paise))
            .join(Booking, Booking.id == Refund.booking_id)
            .where(Booking.batch_id.in_(ids), Refund.status == "PENDING")
            .group_by(Booking.batch_id)
        )
    ).all():
        money[batch_id].pending_refunds = int(total)
    for batch_id, category, total in (
        await db.execute(
            select(
                FinanceEntry.batch_id,
                FinanceEntry.category,
                func.sum(FinanceEntry.amount_paise),
            )
            .where(
                FinanceEntry.batch_id.in_(ids),
                FinanceEntry.kind == FinanceEntryKind.EXPENSE.value,
                FinanceEntry.approval_status == FinanceApprovalStatus.PENDING.value,
            )
            .group_by(FinanceEntry.batch_id, FinanceEntry.category)
        )
    ).all():
        money[batch_id].committed[category] += int(total)
    for batch_id, category, total in (
        await db.execute(
            select(VendorBill.batch_id, Vendor.category, func.sum(VendorBill.amount_paise))
            .join(Vendor, Vendor.id == VendorBill.vendor_id)
            .where(
                VendorBill.batch_id.in_(ids),
                VendorBill.cancelled_at.is_(None),
                # A linked bill is already counted as its expense.
                VendorBill.finance_entry_id.is_(None),
            )
            .group_by(VendorBill.batch_id, Vendor.category)
        )
    ).all():
        money[batch_id].committed[_VENDOR_TO_EXPENSE.get(category, "OTHER")] += int(total)
    for row in (
        await db.scalars(
            select(BatchCostEstimate)
            .where(BatchCostEstimate.batch_id.in_(ids))
            .order_by(BatchCostEstimate.sort_order)
        )
    ).all():
        money[row.batch_id].lines[row.category].append(_line(row))
    pnl = await _batch_pnl_rows(db, [(batch, trip.title) for batch, trip in pairs])
    return {
        batch.id: build_projection(batch, trip, row, money[batch.id])
        for (batch, trip), row in zip(pairs, pnl, strict=True)
    }


def _line(row: BatchCostEstimate) -> CostEstimateLine:
    return CostEstimateLine(
        category=row.category,
        basis=row.basis,  # type: ignore[arg-type]
        amount_inr=row.amount_inr,
        seats_per_vehicle=row.seats_per_vehicle,
        note=row.note,
        is_complete=row.is_complete,
    )


async def _batch_and_trip(db: AsyncSession, batch_id: uuid.UUID) -> tuple[Batch, Trip]:
    row = (
        await db.execute(
            select(Batch, Trip).join(Trip, Trip.id == Batch.trip_id).where(Batch.id == batch_id)
        )
    ).first()
    if row is None:
        raise NotFoundError("Departure was not found.")
    return row[0], row[1]


async def get_cost_plan(db: AsyncSession, batch_id: uuid.UUID) -> BatchCostPlanResponse:
    pair = await _batch_and_trip(db, batch_id)
    rows = await db.scalars(
        select(BatchCostEstimate)
        .where(BatchCostEstimate.batch_id == batch_id)
        .order_by(BatchCostEstimate.sort_order)
    )
    return BatchCostPlanResponse(
        lines=[_line(r) for r in rows],
        projection=(await load_projections(db, [pair]))[batch_id],
    )


async def save_cost_plan(
    db: AsyncSession, batch_id: uuid.UUID, payload: CostEstimatesRequest, *, admin: AdminUser
) -> BatchCostPlanResponse:
    """Replace a departure's planned costs. Real expenses are never touched."""
    locked = await db.scalar(select(Batch.id).where(Batch.id == batch_id).with_for_update())
    if locked is None:
        raise NotFoundError("Departure was not found.")
    before = [
        _line(r).model_dump(mode="json")
        for r in await db.scalars(
            select(BatchCostEstimate)
            .where(BatchCostEstimate.batch_id == batch_id)
            .order_by(BatchCostEstimate.sort_order)
        )
    ]
    await db.execute(delete(BatchCostEstimate).where(BatchCostEstimate.batch_id == batch_id))
    for position, line in enumerate(payload.lines):
        db.add(BatchCostEstimate(batch_id=batch_id, sort_order=position, **line.model_dump()))
    db.add(
        AuditLog(
            actor_admin_id=admin.id,
            action="batch.cost_plan_updated",
            resource_type="batch",
            resource_id=str(batch_id),
            details={
                "before": before,
                "after": [line.model_dump(mode="json") for line in payload.lines],
            },
        )
    )
    await db.commit()
    return await get_cost_plan(db, batch_id)


async def list_projections(db: AsyncSession, *, today: date) -> list[DepartureProjection]:
    pairs = [
        (batch, trip)
        for batch, trip in (
            await db.execute(
                select(Batch, Trip)
                .join(Trip, Trip.id == Batch.trip_id)
                .where(Batch.end_date >= today, Batch.status != "CANCELLED")
                .order_by(Batch.start_date, Batch.batch_code)
            )
        ).all()
    ]
    projections = await load_projections(db, pairs)
    return [projections[batch.id] for batch, _ in pairs]
