"""Staff payroll: monthly payout = base salary + coordinated-trip fees + referral commission.

Everything is derived from data that already exists (no double entry):
- trip fees from batches the staff member coordinates that start in the month;
- referral commission from CONFIRMED/COMPLETED bookings created in the month whose WhatsApp
  Desk referral source equals the staff member's name (case-insensitive);
- a recorded payout writes one OVERHEAD/SALARY line to the finance ledger, so P&L picks it up.
"""

import uuid
from dataclasses import dataclass
from datetime import timedelta

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.clock import today_ist
from app.core.exceptions import AppError, ConflictError, NotFoundError
from app.models import (
    AdminUser,
    AuditLog,
    Batch,
    Booking,
    BookingStatus,
    FinanceEntry,
    FinanceEntryKind,
    StaffPayout,
    StaffPayType,
)
from app.schemas.admin_team import (
    StaffPayoutRecord,
    StaffPayrollLine,
    StaffPayrollResponse,
)
from app.services.finance import _month_bounds, parse_month

_REFERRAL_STATUSES = (BookingStatus.CONFIRMED.value, BookingStatus.COMPLETED.value)
_SALARY_TYPES = {StaffPayType.MONTHLY_SALARY.value, StaffPayType.HYBRID.value}
_TRIP_FEE_TYPES = {StaffPayType.PER_TRIP_FEE.value, StaffPayType.HYBRID.value}


def staff_referral_key(name: str) -> str:
    """How a referral source is matched to a staff member's name."""
    return " ".join(name.split()).casefold()


@dataclass
class _ReferralStats:
    bookings: int = 0
    seats: int = 0


def month_key(year: int, month: int) -> str:
    return f"{year:04d}-{month:02d}"


async def _referral_stats(
    db: AsyncSession, staff: list[AdminUser], year: int, month: int
) -> dict[uuid.UUID, _ReferralStats]:
    _, _, start_at, end_at = _month_bounds(year, month)
    by_key: dict[str, uuid.UUID] = {}
    for member in staff:
        # First account wins if two staff share a name; rename one to split their referrals.
        by_key.setdefault(staff_referral_key(member.full_name), member.id)

    stats: dict[uuid.UUID, _ReferralStats] = {member.id: _ReferralStats() for member in staff}
    rows = await db.execute(
        select(Booking.lead_referral_source, Booking.seat_count).where(
            Booking.lead_referral_source.is_not(None),
            Booking.status.in_(_REFERRAL_STATUSES),
            Booking.created_at >= start_at,
            Booking.created_at < end_at,
        )
    )
    for source, seats in rows.all():
        staff_id = by_key.get(staff_referral_key(source or ""))
        if staff_id is None:
            continue
        stats[staff_id].bookings += 1
        stats[staff_id].seats += int(seats)
    return stats


async def _trip_counts(
    db: AsyncSession, staff_ids: list[uuid.UUID], year: int, month: int
) -> dict[uuid.UUID, int]:
    start_day, end_day, _, _ = _month_bounds(year, month)
    counts: dict[uuid.UUID, int] = dict.fromkeys(staff_ids, 0)
    rows = await db.execute(
        select(Batch.coordinator_admin_id).where(
            Batch.coordinator_admin_id.in_(staff_ids),
            Batch.start_date >= start_day,
            Batch.start_date < end_day,
            Batch.status != "CANCELLED",
        )
    )
    for (coordinator_id,) in rows.all():
        counts[coordinator_id] += 1
    return counts


def _payout_record(payout: StaffPayout) -> StaffPayoutRecord:
    return StaffPayoutRecord(
        id=str(payout.id),
        total_paise=payout.total_paise,
        finance_entry_id=str(payout.finance_entry_id) if payout.finance_entry_id else None,
        recorded_at=payout.created_at,
    )


def _line(
    member: AdminUser,
    *,
    trips: int,
    referrals: _ReferralStats,
    payout: StaffPayout | None,
) -> StaffPayrollLine:
    base = member.monthly_salary_paise if member.pay_type in _SALARY_TYPES else 0
    trip_fees = trips * member.per_trip_fee_paise if member.pay_type in _TRIP_FEE_TYPES else 0
    # Referral commission applies to every pay type; a zero rate simply earns nothing.
    commission = referrals.seats * member.referral_commission_per_seat_paise
    return StaffPayrollLine(
        staff_id=str(member.id),
        full_name=member.full_name,
        role=member.role.slug,
        is_active=member.is_active,
        pay_type=member.pay_type,
        upi_id=member.upi_id,
        base_salary_paise=base,
        trip_count=trips,
        trip_fees_paise=trip_fees,
        referred_bookings_count=referrals.bookings,
        referred_seats_count=referrals.seats,
        earned_commission_paise=commission,
        total_paise=base + trip_fees + commission,
        payout=_payout_record(payout) if payout else None,
    )


async def get_staff_payroll(db: AsyncSession, *, month: str | None) -> StaffPayrollResponse:
    year, mon = parse_month(month)
    key = month_key(year, mon)
    payouts = {
        p.admin_user_id: p
        for p in (
            await db.execute(select(StaffPayout).where(StaffPayout.payout_month == key))
        ).scalars()
    }
    staff = list(
        (
            await db.execute(
                select(AdminUser)
                .options(selectinload(AdminUser.role))
                .order_by(AdminUser.created_at.asc())
            )
        ).scalars()
    )
    # Suspended staff still appear for a month they were already paid in.
    staff = [m for m in staff if m.is_active or m.id in payouts]
    referrals = await _referral_stats(db, staff, year, mon)
    trips = await _trip_counts(db, [m.id for m in staff], year, mon)
    lines = [
        _line(m, trips=trips[m.id], referrals=referrals[m.id], payout=payouts.get(m.id))
        for m in staff
    ]
    return StaffPayrollResponse(
        month=key,
        lines=lines,
        total_due_paise=sum(line.total_paise for line in lines if line.payout is None),
        total_paid_paise=sum(p.total_paise for p in payouts.values()),
    )


async def record_staff_payout(
    db: AsyncSession, staff_id: uuid.UUID, *, month: str, actor: AdminUser
) -> StaffPayrollLine:
    year, mon = parse_month(month)
    key = month_key(year, mon)
    today = today_ist()
    if (year, mon) > (today.year, today.month):
        raise AppError("Salary cannot be recorded for a future month.", status_code=422)

    # Lock the staff row so two taps on "Record Salary Paid" serialize.
    member = (
        await db.execute(
            select(AdminUser)
            .options(selectinload(AdminUser.role))
            .where(AdminUser.id == staff_id)
            .with_for_update(of=AdminUser)
        )
    ).scalar_one_or_none()
    if member is None:
        raise NotFoundError("Staff member was not found.")

    existing = (
        await db.execute(
            select(StaffPayout).where(
                StaffPayout.admin_user_id == staff_id, StaffPayout.payout_month == key
            )
        )
    ).scalar_one_or_none()
    if existing is not None:
        raise ConflictError(f"{member.full_name}'s payout for {key} is already recorded.")

    referrals = (await _referral_stats(db, [member], year, mon))[member.id]
    trips = (await _trip_counts(db, [member.id], year, mon))[member.id]
    line = _line(member, trips=trips, referrals=referrals, payout=None)
    if line.total_paise <= 0:
        raise AppError("Nothing is due for this staff member this month.", status_code=422)

    _, end_day, _, _ = _month_bounds(year, mon)
    entry_date = today if (year, mon) == (today.year, today.month) else end_day - timedelta(days=1)
    entry = FinanceEntry(
        kind=FinanceEntryKind.OVERHEAD.value,
        category="SALARY",
        batch_id=None,
        amount_paise=line.total_paise,
        entry_date=entry_date,
        note=f"Salary · {member.full_name} · {key}"[:300],
        created_by_admin_id=actor.id,
        updated_by_admin_id=actor.id,
    )
    db.add(entry)
    await db.flush()
    payout = StaffPayout(
        admin_user_id=member.id,
        payout_month=key,
        finance_entry_id=entry.id,
        base_salary_paise=line.base_salary_paise,
        trip_fees_paise=line.trip_fees_paise,
        trip_count=line.trip_count,
        referral_commission_paise=line.earned_commission_paise,
        referred_seats=line.referred_seats_count,
        total_paise=line.total_paise,
        recorded_by_admin_id=actor.id,
    )
    db.add(payout)
    db.add(
        AuditLog(
            actor_admin_id=actor.id,
            action="team.payout_recorded",
            resource_type="admin_user",
            resource_id=str(member.id),
            details={
                "month": key,
                "total_paise": line.total_paise,
                "base_salary_paise": line.base_salary_paise,
                "trip_fees_paise": line.trip_fees_paise,
                "trip_count": line.trip_count,
                "referral_commission_paise": line.earned_commission_paise,
                "referred_seats": line.referred_seats_count,
                "finance_entry_id": str(entry.id),
            },
        )
    )
    try:
        await db.commit()
    except IntegrityError as exc:
        # A concurrent request won the unique (staff, month) race.
        await db.rollback()
        raise ConflictError(f"{member.full_name}'s payout for {key} is already recorded.") from exc
    await db.refresh(payout)
    return line.model_copy(update={"payout": _payout_record(payout)})
