"""Loyalty ledger service: settings, balance (always SUM), earn, reversal, redeem, adjust."""

import calendar
import uuid
from datetime import UTC, datetime
from decimal import ROUND_DOWN, Decimal

from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import AppError, ConflictError, NotFoundError
from app.models import (
    AdminUser,
    AuditLog,
    Booking,
    Customer,
    LoyaltyEntry,
    LoyaltyEntryKind,
    Payment,
    PaymentPurpose,
    Refund,
    SiteSettings,
)
from app.schemas.loyalty import (
    LoyaltyAdjustRequest,
    LoyaltyAdjustResponse,
    LoyaltyConfig,
    LoyaltyEntryResponse,
)
from app.services.pauses import is_paused

_NON_GEAR_PURPOSES = (PaymentPurpose.BOOKING.value, PaymentPurpose.BALANCE.value)


def default_loyalty_config() -> LoyaltyConfig:
    return LoyaltyConfig(
        enabled=False,
        points_per_1000_inr=0,
        inr_per_point=0,
        min_redeem_points=0,
        max_redeem_percent=0,
        expiry_months=None,
        tiers=[],
    )


async def get_loyalty_config(db: AsyncSession) -> LoyaltyConfig:
    row = await db.scalar(select(SiteSettings).order_by(SiteSettings.id.asc()).limit(1))
    if row is None or not row.loyalty_config:
        return default_loyalty_config()
    return LoyaltyConfig.model_validate(row.loyalty_config)


async def update_loyalty_config(
    db: AsyncSession, payload: LoyaltyConfig, *, admin: AdminUser
) -> LoyaltyConfig:
    row = await db.scalar(select(SiteSettings).order_by(SiteSettings.id.asc()).limit(1))
    if row is None:
        raise NotFoundError("Site settings row was not found.")
    row.loyalty_config = payload.model_dump(mode="json")
    db.add(
        AuditLog(
            actor_admin_id=admin.id,
            action="loyalty.settings_updated",
            resource_type="site_settings",
            resource_id=str(row.id),
            details={
                "enabled": payload.enabled,
                "points_per_1000_inr": payload.points_per_1000_inr,
                "inr_per_point": payload.inr_per_point,
                "min_redeem_points": payload.min_redeem_points,
                "max_redeem_percent": payload.max_redeem_percent,
                "expiry_months": payload.expiry_months,
                "tier_count": len(payload.tiers),
            },
        )
    )
    await db.commit()
    return payload


async def get_customer_loyalty_balance(
    db: AsyncSession, customer_ids: list[uuid.UUID] | uuid.UUID
) -> int:
    """Balance is always SUM(points); never stored as a counter."""
    ids = [customer_ids] if isinstance(customer_ids, uuid.UUID) else customer_ids
    if not ids:
        return 0
    total = await db.scalar(
        select(func.coalesce(func.sum(LoyaltyEntry.points), 0)).where(
            LoyaltyEntry.customer_id.in_(ids)
        )
    )
    return int(total or 0)


def _months_ago(now: datetime, months: int) -> datetime:
    index = now.year * 12 + (now.month - 1) - months
    year, month = divmod(index, 12)
    day = min(now.day, calendar.monthrange(year, month + 1)[1])
    return now.replace(year=year, month=month + 1, day=day)


async def expired_points(
    db: AsyncSession, customer_ids: list[uuid.UUID], config: LoyaltyConfig
) -> int:
    """Points past their expiry that have not been used; the oldest points are used first."""
    if config.expiry_months is None or not customer_ids:
        return 0
    cutoff = _months_ago(datetime.now(UTC), config.expiry_months)
    old_credit = await db.scalar(
        select(func.coalesce(func.sum(LoyaltyEntry.points), 0)).where(
            LoyaltyEntry.customer_id.in_(customer_ids),
            LoyaltyEntry.points > 0,
            LoyaltyEntry.created_at < cutoff,
        )
    )
    used = await db.scalar(
        select(func.coalesce(func.sum(-LoyaltyEntry.points), 0)).where(
            LoyaltyEntry.customer_id.in_(customer_ids), LoyaltyEntry.points < 0
        )
    )
    return max(0, int(old_credit or 0) - int(used or 0))


async def available_points(
    db: AsyncSession, customer_ids: list[uuid.UUID], config: LoyaltyConfig
) -> int:
    """What the customer can use today: the ledger total without expired points."""
    total = await get_customer_loyalty_balance(db, customer_ids)
    return total - await expired_points(db, customer_ids, config)


async def settle_expired_points(
    db: AsyncSession, customer_id: uuid.UUID, config: LoyaltyConfig
) -> None:
    """Write the EXPIRE entry. The caller holds the customer row lock."""
    expired = await expired_points(db, [customer_id], config)
    if expired > 0:
        db.add(
            LoyaltyEntry(
                customer_id=customer_id,
                kind=LoyaltyEntryKind.EXPIRE.value,
                points=-expired,
                note=f"Unused for {config.expiry_months} months",
            )
        )
        await db.flush()


def compute_loyalty_tier(config: LoyaltyConfig, completed_trips: int) -> str | None:
    """Return the highest tier name whose minCompletedTrips <= completed_trips."""
    eligible = [t for t in config.tiers if t.min_completed_trips <= completed_trips]
    if not eligible:
        return None
    best = max(eligible, key=lambda t: t.min_completed_trips)
    return best.name


async def list_customer_loyalty_entries(
    db: AsyncSession, customer_ids: list[uuid.UUID]
) -> list[LoyaltyEntryResponse]:
    if not customer_ids:
        return []
    rows = (
        await db.execute(
            select(LoyaltyEntry)
            .where(LoyaltyEntry.customer_id.in_(customer_ids))
            .order_by(LoyaltyEntry.created_at.desc(), LoyaltyEntry.id.desc())
        )
    ).scalars().all()
    return [LoyaltyEntryResponse.model_validate(r) for r in rows]


async def _booking_net_paise(db: AsyncSession, booking_id: uuid.UUID) -> tuple[int, int]:
    """Return (captured_non_gear_paise, refunded_non_gear_paise) for a booking."""
    captured_ids = list(
        (
            await db.execute(
                select(Payment.id).where(
                    Payment.booking_id == booking_id,
                    Payment.purpose.in_(_NON_GEAR_PURPOSES),
                    Payment.status == "CAPTURED",
                )
            )
        )
        .scalars()
        .all()
    )
    if not captured_ids:
        return 0, 0
    captured = int(
        await db.scalar(
            select(func.coalesce(func.sum(Payment.amount_paise), 0)).where(
                Payment.id.in_(captured_ids)
            )
        )
        or 0
    )
    refunded = int(
        await db.scalar(
            select(func.coalesce(func.sum(Refund.amount_paise), 0)).where(
                Refund.payment_id.in_(captured_ids),
                Refund.status == "PROCESSED",
            )
        )
        or 0
    )
    return captured, refunded


async def earn_points_for_completed_booking(
    db: AsyncSession,
    booking: Booking,
    *,
    admin_id: uuid.UUID | None = None,
) -> LoyaltyEntry | None:
    """Award loyalty points when a booking becomes COMPLETED (at most once per booking)."""
    if booking.customer_id is None:
        return None
    config = await get_loyalty_config(db)
    if not config.enabled or config.points_per_1000_inr <= 0:
        return None

    existing = await db.scalar(
        select(LoyaltyEntry.id).where(
            LoyaltyEntry.booking_id == booking.id,
            LoyaltyEntry.kind == LoyaltyEntryKind.EARN.value,
        )
    )
    if existing is not None:
        return None

    captured_paise, refunded_paise = await _booking_net_paise(db, booking.id)
    net_paise = max(0, captured_paise - refunded_paise)
    points = (net_paise * config.points_per_1000_inr) // 100_000
    if points <= 0:
        return None

    entry = LoyaltyEntry(
        customer_id=booking.customer_id,
        booking_id=booking.id,
        kind=LoyaltyEntryKind.EARN.value,
        points=points,
        note=f"Earned on completed booking {booking.public_reference}"[:200],
        created_by=admin_id,
    )
    try:
        async with db.begin_nested():
            db.add(entry)
            await db.flush()
    except IntegrityError:
        return None
    return entry


async def reverse_earned_points_for_refund(
    db: AsyncSession,
    booking: Booking,
    *,
    admin_id: uuid.UUID | None = None,
) -> LoyaltyEntry | None:
    """Write a proportional negative REVERSAL when a booking with earned points is refunded.

    Runs inside the caller's refund transaction.
    """
    earn_entry = await db.scalar(
        select(LoyaltyEntry).where(
            LoyaltyEntry.booking_id == booking.id,
            LoyaltyEntry.kind == LoyaltyEntryKind.EARN.value,
        )
    )
    if earn_entry is None or earn_entry.points <= 0:
        return None

    captured_paise, refunded_paise = await _booking_net_paise(db, booking.id)
    if captured_paise <= 0 or refunded_paise <= 0:
        return None

    # Points were earned on what was left after earlier refunds, so only count later ones.
    earlier_paise = int(
        await db.scalar(
            select(func.coalesce(func.sum(Refund.amount_paise), 0))
            .join(Payment, Payment.id == Refund.payment_id)
            .where(
                Payment.booking_id == booking.id,
                Payment.purpose.in_(_NON_GEAR_PURPOSES),
                Payment.status == "CAPTURED",
                Refund.status == "PROCESSED",
                Refund.processed_at < earn_entry.created_at,
            )
        )
        or 0
    )
    base_paise = captured_paise - earlier_paise
    later_paise = refunded_paise - earlier_paise
    if base_paise <= 0 or later_paise <= 0:
        return None
    target_total_reversal = min(
        earn_entry.points, (earn_entry.points * later_paise) // base_paise
    )

    already_reversed = int(
        await db.scalar(
            select(func.coalesce(func.sum(-LoyaltyEntry.points), 0)).where(
                LoyaltyEntry.booking_id == booking.id,
                LoyaltyEntry.kind == LoyaltyEntryKind.REVERSAL.value,
                LoyaltyEntry.points < 0,
            )
        )
        or 0
    )
    delta = target_total_reversal - already_reversed
    if delta <= 0:
        return None

    entry = LoyaltyEntry(
        customer_id=earn_entry.customer_id,
        booking_id=booking.id,
        kind=LoyaltyEntryKind.REVERSAL.value,
        points=-delta,
        note=f"Reversed after refund on {booking.public_reference}"[:200],
        created_by=admin_id,
    )
    db.add(entry)
    await db.flush()
    return entry


async def validate_and_price_desk_redemption(
    db: AsyncSession,
    *,
    customer_id: uuid.UUID | None,
    redeem_points: int,
    max_discount_inr: int,
) -> tuple[Customer, int]:
    """Lock the customer row, enforce redemption limits on the server, return (customer, inr)."""
    if redeem_points <= 0:
        raise AppError("redeemPoints must be positive.", status_code=422, code="validation_error")

    config = await get_loyalty_config(db)
    if not config.enabled or config.inr_per_point <= 0:
        raise ConflictError("Loyalty programme is currently turned off.")
    if await is_paused(db, "loyalty_paused"):
        raise ConflictError("Loyalty points are paused for now.")

    if customer_id is None:
        raise ConflictError("A valid customer profile is required to redeem loyalty points.")

    customer = (
        await db.execute(
            select(Customer)
            .where(Customer.id == customer_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
    ).scalar_one_or_none()
    if customer is None:
        raise NotFoundError("Customer was not found.")

    await settle_expired_points(db, customer.id, config)
    balance = await get_customer_loyalty_balance(db, customer.id)
    if config.min_redeem_points > 0 and redeem_points < config.min_redeem_points:
        raise ConflictError(
            f"Minimum redemption is {config.min_redeem_points} points."
        )
    if redeem_points > balance:
        raise ConflictError(
            f"Customer only has {balance} loyalty point(s) available."
        )

    discount_inr = int(
        (Decimal(redeem_points) * Decimal(str(config.inr_per_point))).to_integral_value(
            rounding=ROUND_DOWN
        )
    )
    if discount_inr <= 0:
        raise AppError(
            "Selected points do not convert to a positive rupee discount.",
            status_code=422,
            code="validation_error",
        )

    cap_inr = (max_discount_inr * config.max_redeem_percent) // 100
    if discount_inr > cap_inr:
        raise ConflictError(
            f"Loyalty redemption cannot exceed {config.max_redeem_percent}% of the fare "
            f"(₹{cap_inr:,})."
        )

    return customer, discount_inr


def record_redeem_entry(
    db: AsyncSession,
    *,
    customer_id: uuid.UUID,
    booking: Booking,
    redeem_points: int,
    admin_id: uuid.UUID,
) -> LoyaltyEntry:
    entry = LoyaltyEntry(
        customer_id=customer_id,
        booking_id=booking.id,
        kind=LoyaltyEntryKind.REDEEM.value,
        points=-redeem_points,
        note=f"Redeemed on desk booking {booking.public_reference}"[:200],
        created_by=admin_id,
    )
    db.add(entry)
    return entry


async def return_redeemed_points_for_cancelled_booking(
    db: AsyncSession,
    booking: Booking,
    *,
    admin_id: uuid.UUID | None = None,
) -> LoyaltyEntry | None:
    """Return redeemed points ONCE when a booking is cancelled or fully refunded."""
    redeem_entry = await db.scalar(
        select(LoyaltyEntry).where(
            LoyaltyEntry.booking_id == booking.id,
            LoyaltyEntry.kind == LoyaltyEntryKind.REDEEM.value,
            LoyaltyEntry.points < 0,
        )
    )
    if redeem_entry is None:
        return None

    already_returned = await db.scalar(
        select(LoyaltyEntry.id).where(
            LoyaltyEntry.booking_id == booking.id,
            LoyaltyEntry.kind == LoyaltyEntryKind.REVERSAL.value,
            LoyaltyEntry.points > 0,
        )
    )
    if already_returned is not None:
        return None

    entry = LoyaltyEntry(
        customer_id=redeem_entry.customer_id,
        booking_id=booking.id,
        kind=LoyaltyEntryKind.REVERSAL.value,
        points=abs(redeem_entry.points),
        note=f"Returned from cancelled booking {booking.public_reference}"[:200],
        created_by=admin_id,
    )
    db.add(entry)
    await db.flush()
    return entry


async def adjust_customer_loyalty(
    db: AsyncSession,
    customer_id: uuid.UUID,
    payload: LoyaltyAdjustRequest,
    *,
    admin: AdminUser,
) -> LoyaltyAdjustResponse:
    """Super admin manual point adjustment (with note; cannot go below zero)."""
    customer = (
        await db.execute(
            select(Customer)
            .where(Customer.id == customer_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
    ).scalar_one_or_none()
    if customer is None:
        raise NotFoundError("Customer was not found.")

    await settle_expired_points(db, customer.id, await get_loyalty_config(db))
    current_balance = await get_customer_loyalty_balance(db, customer.id)
    new_balance = current_balance + payload.points
    if new_balance < 0:
        raise ConflictError(
            f"Adjustment would make balance negative (current balance: {current_balance})."
        )

    entry = LoyaltyEntry(
        customer_id=customer.id,
        booking_id=None,
        kind=LoyaltyEntryKind.ADJUST.value,
        points=payload.points,
        note=payload.note,
        created_by=admin.id,
    )
    db.add(entry)
    await db.flush()
    db.add(
        AuditLog(
            actor_admin_id=admin.id,
            action="loyalty.adjusted",
            resource_type="customer",
            resource_id=str(customer.id),
            details={"points": payload.points, "new_balance": new_balance, "note": payload.note},
        )
    )
    await db.commit()
    await db.refresh(entry)
    return LoyaltyAdjustResponse(
        entry=LoyaltyEntryResponse.model_validate(entry),
        balance=new_balance,
    )
