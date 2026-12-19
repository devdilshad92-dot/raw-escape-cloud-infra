"""Booking price calculation: trip group discounts and promo codes.

Rules (documented in `docs/api/endpoints.md`):

* Subtotal = per-seat price × seats. The per-seat price is the chosen package's price when
  the trip offers packages (choosing one is then required), otherwise the batch price.
* The trip's group discount applies first when the booking has at least
  `group_discount_min_seats` seats.
* A promo code then applies to the amount left after the group discount.
* Percentage discounts are rounded down to whole rupees.
* A promo never reduces the payable amount below ₹1, the smallest amount a payment order
  can carry.
* Promo usage is counted from bookings, never from a stored counter. A booking counts while
  its seat hold is live and permanently once it has been confirmed, so expired or
  cancelled unpaid reservations free the use automatically.
* Gear add-ons are priced from the trip's rate card (`unit × quantity` per line), are never
  discounted, and are added after discounts: payable total = discounted fare + add-ons.
* When the chosen package (or else the batch, or else the trip default) sets a per-seat
  advance deposit, checkout may collect `advance × seats` instead of the fare, provided
  that is less than the discounted fare. Add-ons are always charged online with the first
  payment, so an advance booking pays `advance × seats + add-ons` now; the rest of the
  fare is the balance due.
"""

import uuid
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any

from fastapi import status
from sqlalchemy import and_, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.exceptions import AppError
from app.models import (
    Batch,
    Booking,
    BookingStatus,
    PaymentOption,
    PromoCode,
    PromoDiscountType,
    SiteSettings,
    Trip,
)
from app.models.promo_code import PROMO_CODE_PATTERN
from app.schemas.public import GearSelectionSchema
from app.services.pauses import is_paused
from app.services.public_catalog import clean_gear_items, clean_packages, format_inr

PROMO_NOT_VALID_MESSAGE = "This promo code is not valid for this booking."
ADVANCE_NOT_AVAILABLE_MESSAGE = (
    "An advance deposit is not available for this booking. Please choose full payment."
)

_HOLDING_STATUSES = (
    BookingStatus.PENDING.value,
    BookingStatus.RESERVED.value,
    BookingStatus.PAYMENT_PENDING.value,
)


class PromoCodeError(AppError):
    """A promo code that cannot be applied; the message is safe to show customers."""

    def __init__(self, message: str = PROMO_NOT_VALID_MESSAGE) -> None:
        super().__init__(
            message=message,
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            code="invalid_promo_code",
        )


class AdvanceNotAvailableError(AppError):
    """The customer asked to pay a deposit the batch does not offer for this booking."""

    def __init__(self) -> None:
        super().__init__(
            message=ADVANCE_NOT_AVAILABLE_MESSAGE,
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            code="advance_not_available",
        )


class PackageSelectionError(AppError):
    """The booking names no package, or one the trip does not offer."""

    def __init__(self, message: str) -> None:
        super().__init__(
            message=message,
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            code="invalid_package",
        )


@dataclass(frozen=True)
class SeatPricing:
    """Per-seat price and deposit for a booking, from the chosen package or else the batch."""

    unit_price_inr: int
    advance_amount_inr: int | None
    package: dict[str, Any] | None = None


def resolve_seat_pricing(batch: Batch, trip: Trip, package_id: str | None) -> SeatPricing:
    """Pick the per-seat price for a booking.

    A trip with packages requires a valid `package_id`; the package then sets the price and,
    when it defines one, the deposit. The deposit falls back to the batch's, then the
    trip-wide default; `advance_total_for` drops it when it is not below the fare. A trip
    without packages uses the batch price and rejects any `package_id`.
    """
    packages = clean_packages(trip.packages)
    if not packages:
        if package_id:
            raise PackageSelectionError("This trip has no packages to choose from.")
        return SeatPricing(batch.price_inr, batch.advance_amount_inr or trip.advance_amount_inr)
    if not package_id:
        raise PackageSelectionError("Choose a package for this trip.")
    package = next((p for p in packages if p["id"] == package_id), None)
    if package is None:
        raise PackageSelectionError("That package is no longer available. Choose another.")
    advance = (
        package.get("advance_amount_inr") or batch.advance_amount_inr or trip.advance_amount_inr
    )
    return SeatPricing(package["price_inr"], advance, package)


class GearSelectionError(AppError):
    """A requested gear add-on the trip's rate card does not offer."""

    def __init__(self, message: str) -> None:
        super().__init__(
            message=message,
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            code="invalid_gear",
        )


@dataclass(frozen=True)
class GearPricing:
    lines: list[dict[str, Any]]
    total_inr: int


def price_gear(trip: Trip, selections: Sequence[GearSelectionSchema]) -> GearPricing:
    """Price gear add-ons from the trip's current rate card; clients never send prices.

    Each line is `unit price × quantity` for the chosen mode. Add-ons are not discounted.
    """
    if not selections:
        return GearPricing([], 0)
    rate_card = {item["id"]: item for item in clean_gear_items(trip.gear_items)}
    lines: list[dict[str, Any]] = []
    for selection in selections:
        item = rate_card.get(selection.item_id)
        if item is None:
            raise GearSelectionError("A selected gear item is no longer available.")
        unit = item["rent_price_inr"] if selection.mode == "RENT" else item["buy_price_inr"]
        if unit is None:
            verb = "rented" if selection.mode == "RENT" else "bought"
            raise GearSelectionError(f"{item['name']} cannot be {verb} on this trip.")
        lines.append(
            {
                "item_id": item["id"],
                "name": item["name"],
                "mode": selection.mode,
                "quantity": selection.quantity,
                "unit_price_inr": unit,
                "line_total_inr": unit * selection.quantity,
            }
        )
    return GearPricing(lines, sum(line["line_total_inr"] for line in lines))


def gear_request_key(lines: Iterable[Mapping[str, Any]]) -> list[tuple[str, str, int]]:
    """Comparable form of gear lines, for matching idempotent replays."""
    return sorted((line["item_id"], line["mode"], line["quantity"]) for line in lines)


def advance_total_for(
    advance_amount_inr: int | None, seat_count: int, total_inr: int
) -> int | None:
    """The deposit for the whole booking, or None when the batch offers none or the deposit
    would not be less than the (discounted) total."""
    if advance_amount_inr is None:
        return None
    deposit = advance_amount_inr * seat_count
    return deposit if 0 < deposit < total_inr else None


def payment_split(
    option: str, *, advance_amount_inr: int | None, seat_count: int, total_inr: int
) -> tuple[int, int]:
    """Return (charged online now, balance due later) for the chosen payment option."""
    if option == PaymentOption.ADVANCE.value:
        deposit = advance_total_for(advance_amount_inr, seat_count, total_inr)
        if deposit is None:
            raise AdvanceNotAvailableError()
        return deposit, total_inr - deposit
    return total_inr, 0


@dataclass(frozen=True)
class PriceBreakdown:
    unit_price_inr: int
    seat_count: int
    subtotal_inr: int
    group_discount_percent: int | None
    group_discount_inr: int
    promo_code: str | None
    promo_discount_inr: int
    total_inr: int
    referral_code: str | None = None
    referral_discount_inr: int = 0


def normalize_promo_code(raw: str) -> str:
    """Upper-case and validate the code format; anything malformed is simply not valid."""
    code = raw.strip().upper()
    if not PROMO_CODE_PATTERN.fullmatch(code):
        raise PromoCodeError()
    return code


def group_discount_for(trip: Trip, seat_count: int, subtotal_inr: int) -> tuple[int | None, int]:
    """Return (percent, amount) of the trip's group discount, or (None, 0)."""
    min_seats = trip.group_discount_min_seats
    percent = trip.group_discount_percent
    if min_seats is None or percent is None or seat_count < min_seats:
        return None, 0
    return percent, subtotal_inr * percent // 100


def promo_discount_for(promo: PromoCode, amount_inr: int) -> int:
    """Discount on `amount_inr` (the post-group-discount amount), keeping at least ₹1 payable."""
    if promo.discount_type == PromoDiscountType.PERCENT.value:
        discount = amount_inr * promo.discount_value // 100
        if promo.max_discount_inr is not None:
            discount = min(discount, promo.max_discount_inr)
    else:
        discount = promo.discount_value
    return max(0, min(discount, amount_inr - 1))


def calculate_price(
    *,
    unit_price_inr: int,
    seat_count: int,
    trip: Trip,
    promo: PromoCode | None = None,
    referral_code: str | None = None,
    referral_discount_target: int = 0,
    group_discount_paused: bool = False,
) -> PriceBreakdown:
    subtotal = unit_price_inr * seat_count
    group_percent, group_amount = (
        (None, 0) if group_discount_paused else group_discount_for(trip, seat_count, subtotal)
    )
    promo_amount = promo_discount_for(promo, subtotal - group_amount) if promo else 0
    after_promo = subtotal - group_amount - promo_amount
    referral_amount = (
        max(0, min(referral_discount_target, after_promo - 1))
        if referral_code and referral_discount_target > 0
        else 0
    )
    return PriceBreakdown(
        unit_price_inr=unit_price_inr,
        seat_count=seat_count,
        subtotal_inr=subtotal,
        group_discount_percent=group_percent,
        group_discount_inr=group_amount,
        promo_code=promo.code if promo else None,
        promo_discount_inr=promo_amount,
        referral_code=referral_code if referral_amount > 0 else None,
        referral_discount_inr=referral_amount,
        total_inr=after_promo - referral_amount,
    )


def _phone_tail(phone: str | None) -> str:
    if not phone:
        return ""
    digits = "".join(ch for ch in phone if ch.isdigit())
    return digits[-10:] if len(digits) >= 7 else ""


async def load_applicable_referral(
    db: AsyncSession,
    raw_code: str,
    *,
    email: str | None = None,
    phone: str | None = None,
) -> tuple[Booking, int]:
    """Validate a confirmed customer's squad referral code and return `(referrer, discount_inr)`."""
    code = raw_code.strip().upper()
    settings_row = await db.scalar(select(SiteSettings).order_by(SiteSettings.id.asc()).limit(1))
    if (
        settings_row is None
        or not settings_row.enable_squad_referrals
        or settings_row.referral_discount_inr <= 0
        or settings_row.squad_referrals_paused
    ):
        raise PromoCodeError("Squad referral discounts are currently disabled.")

    referrer = (
        await db.execute(
            select(Booking).where(
                Booking.squad_referral_code == code,
                Booking.status.in_(
                    [BookingStatus.CONFIRMED.value, BookingStatus.COMPLETED.value]
                ),
            )
        )
    ).scalar_one_or_none()
    if referrer is None:
        raise PromoCodeError("This squad referral code is not valid.")

    if email and email.strip().lower() == referrer.lead_email.lower():
        raise PromoCodeError("You cannot use your own squad referral code.")
    req_phone = _phone_tail(phone)
    ref_phone = _phone_tail(referrer.lead_phone)
    if req_phone and ref_phone and req_phone == ref_phone:
        raise PromoCodeError("You cannot use your own squad referral code.")

    return referrer, settings_row.referral_discount_inr


def _as_utc(value: datetime | None) -> datetime | None:
    if value is not None and value.tzinfo is None:
        return value.replace(tzinfo=UTC)
    return value


def counted_use_condition(now: datetime):  # type: ignore[no-untyped-def]
    """SQL condition for bookings that currently count as a use of their promo code."""
    return or_(
        Booking.confirmed_at.is_not(None),
        and_(
            Booking.status.in_(_HOLDING_STATUSES),
            or_(Booking.reserved_until.is_(None), Booking.reserved_until > now),
        ),
    )


async def count_promo_uses(
    db: AsyncSession,
    promo_id: uuid.UUID,
    *,
    now: datetime,
    email: str | None = None,
) -> int:
    stmt = select(func.count(Booking.id)).where(
        Booking.promo_code_id == promo_id, counted_use_condition(now)
    )
    if email is not None:
        stmt = stmt.where(func.lower(Booking.lead_email) == email.lower())
    return int((await db.execute(stmt)).scalar_one())


async def load_applicable_promo(
    db: AsyncSession,
    raw_code: str,
    *,
    trip_id: uuid.UUID,
    seat_count: int,
    subtotal_inr: int,
    now: datetime | None = None,
    email: str | None = None,
    for_update: bool = False,
) -> PromoCode:
    """Return the promo if it applies to this booking, else raise `PromoCodeError`.

    With `for_update=True` the promo row is locked so concurrent reservations using the
    same code are serialized and cannot both take its last use.
    """
    if await is_paused(db, "promo_codes_paused"):
        raise PromoCodeError("Promo codes are paused for now.")
    code = normalize_promo_code(raw_code)
    current = now or datetime.now(UTC)

    stmt = select(PromoCode).options(selectinload(PromoCode.trips)).where(PromoCode.code == code)
    if for_update:
        stmt = stmt.with_for_update()
    promo = (await db.execute(stmt)).scalar_one_or_none()

    # Unknown, inactive, out-of-window, and wrong-trip codes share one message so the
    # response does not reveal which codes exist.
    if promo is None or not promo.is_active:
        raise PromoCodeError()
    starts_at, ends_at = _as_utc(promo.starts_at), _as_utc(promo.ends_at)
    if (starts_at is not None and current < starts_at) or (
        ends_at is not None and current >= ends_at
    ):
        raise PromoCodeError()
    if promo.trips and trip_id not in {t.id for t in promo.trips}:
        raise PromoCodeError()

    if seat_count < promo.min_seats:
        raise PromoCodeError(f"This promo code needs at least {promo.min_seats} travellers.")
    if promo.min_subtotal_inr is not None and subtotal_inr < promo.min_subtotal_inr:
        raise PromoCodeError(
            f"This promo code applies to bookings of {format_inr(promo.min_subtotal_inr)} or more."
        )
    if (
        promo.max_uses is not None
        and await count_promo_uses(db, promo.id, now=current) >= promo.max_uses
    ):
        raise PromoCodeError("This promo code has reached its usage limit.")
    if promo.max_uses_per_email is not None and email is not None:
        used = await count_promo_uses(db, promo.id, now=current, email=email)
        if used >= promo.max_uses_per_email:
            raise PromoCodeError("This promo code has already been used with this email address.")
    return promo
