"""Cancel some or all seats of a confirmed booking and work out what is owed back.

Nothing here moves money. A cancellation records what may be returned; a person with refund
permission then sends it through Razorpay or records it as cash, UPI or bank transfer.

Booking prices are whole rupees and payments are paise, so the two are only compared in paise.
"""

import uuid
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.clock import today_ist
from app.core.exceptions import AppError, ConflictError, ForbiddenError, NotFoundError
from app.core.permissions import has_capability
from app.models import (
    TRAVELLING_STATUSES,
    AdminUser,
    AuditLog,
    BillingDocument,
    BillingDocumentKind,
    BillingDocumentState,
    Booking,
    BookingCancellation,
    BookingStatus,
    BookingStatusHistory,
    GearFulfilment,
    GearFulfilmentStatus,
    Refund,
    StaffCapability,
    Traveler,
)
from app.schemas.cancellation import (
    BookingCancellationResponse,
    CancellationConfirmRequest,
    CancellationConfirmResponse,
    CancellationGearOption,
    CancellationPreviewRequest,
    CancellationQuoteResponse,
    CancellationRulesSchema,
    CancelledGearSchema,
)
from app.services.booking import transition_booking_status
from app.services.refund_settlement import release_booked_seats
from app.services.roster_revision import bump_roster_revision
from app.services.split_payments import has_active_split, split_active_error

_HELD_REFUNDS = {"PENDING", "PROCESSED"}
DISCOUNT_FIELDS = (
    "group_discount_inr",
    "promo_discount_inr",
    "referral_discount_inr",
    "manual_discount_inr",
)


@dataclass(frozen=True)
class CancellationQuote:
    seats: int
    whole_booking: bool
    days_before: int
    policy_name: str | None
    refund_percent: int | None
    needs_manual_charge: bool
    cancelled_value_inr: int
    charge_inr: int
    new_total_inr: int
    paid_paise: int
    refunded_paise: int
    refundable_paise: int
    balance_due_inr: int
    # Fare and discount figures for the remaining seats, and the gear they keep.
    remaining_prices: dict[str, int]
    remaining_gear: list[dict[str, Any]]
    cancelled_gear: list[dict[str, Any]]
    gear_value_inr: int
    # Kept from the gear's price; null when staff entered one charge for everything.
    gear_charge_inr: int | None


def _paid_and_refunded_paise(booking: Booking) -> tuple[int, int]:
    """What the customer has put into this booking, and what has gone back out of it.

    Travel credit counts on both sides, as do payments that followed moved seats.
    """
    paid = sum(p.amount_paise for p in booking.payments if p.status == "CAPTURED")
    refunded = sum(r.amount_paise for r in booking.refunds if r.status in _HELD_REFUNDS)
    return (
        paid + (booking.credit_applied_paise or 0) + (booking.moved_in_paise or 0),
        refunded + (booking.credit_issued_paise or 0) + (booking.moved_out_paise or 0),
    )


def held_paise(booking: Booking) -> int:
    """The customer's money still kept for this booking."""
    paid, returned = _paid_and_refunded_paise(booking)
    return paid - returned


def _split_gear(
    lines: list[dict[str, Any]], chosen: list[CancelledGearSchema]
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Divide the booking's gear into (kept, cancelled) lines."""
    wanted: dict[tuple[str, str], int] = {}
    for item in chosen:
        key = (item.item_id, item.mode)
        wanted[key] = wanted.get(key, 0) + item.quantity
    kept: list[dict[str, Any]] = []
    cancelled: list[dict[str, Any]] = []
    for line in lines:
        key = (str(line["item_id"]), str(line["mode"]))
        take = min(wanted.get(key, 0), int(line["quantity"]))
        if take:
            wanted[key] -= take
        for quantity, bucket in ((int(line["quantity"]) - take, kept), (take, cancelled)):
            if quantity:
                bucket.append(
                    {
                        **line,
                        "quantity": quantity,
                        "line_total_inr": int(line["unit_price_inr"]) * quantity,
                    }
                )
    if any(wanted.values()):
        raise ConflictError("The booking does not have that much gear to cancel.")
    return kept, cancelled


def _gear_not_collected(
    lines: list[dict[str, Any]], statuses: dict[tuple[str, str], str], *, days_before: int
) -> list[CancelledGearSchema]:
    """Every gear line the customer has not collected.

    Gear nobody has recorded counts as not collected only until the trek starts, because after
    that it may well be on someone's back.
    """
    totals: dict[tuple[str, str], int] = {}
    for line in lines:
        key = (str(line["item_id"]), str(line["mode"]))
        status = statuses.get(key)
        if status == GearFulfilmentStatus.NOT_ISSUED.value or (
            status is None and days_before > 0
        ):
            totals[key] = totals.get(key, 0) + int(line["quantity"])
    return [
        CancelledGearSchema.model_validate({"item_id": item, "mode": mode, "quantity": quantity})
        for (item, mode), quantity in totals.items()
    ]


def quote_cancellation(
    booking: Booking,
    request: CancellationPreviewRequest,
    *,
    days_before: int,
    gear_status: dict[tuple[str, str], str] | None = None,
) -> CancellationQuote:
    """Price a cancellation from the booking's own saved figures.

    The remaining travellers keep their share of every discount, so leaving a group never
    reprices the people who stay.

    Gear is given back at its full price, whatever the fare's refund percentage, because it was
    never collected. A no-show gets the policy's percentage instead. With `gear_status`, a
    whole-booking cancellation adds all uncollected gear by itself.
    """
    seats = len(request.traveler_ids) + request.unnamed_seats
    if seats > booking.seat_count:
        raise ConflictError(f"This booking has only {booking.seat_count} seat(s).")
    whole = seats == booking.seat_count

    prices = {
        field: getattr(booking, field)
        - (getattr(booking, field) * seats // booking.seat_count)
        for field in ("subtotal_inr", *DISCOUNT_FIELDS)
    }
    fare_now = booking.subtotal_inr - sum(getattr(booking, f) for f in DISCOUNT_FIELDS)
    fare_left = prices["subtotal_inr"] - sum(prices[f] for f in DISCOUNT_FIELDS)
    if fare_left < 0:
        # Rounding each discount down can outweigh a nearly free fare by a rupee or two.
        prices["subtotal_inr"] -= fare_left
        fare_left = 0
    gear_lines = list(booking.gear_addons or [])
    gear_in_full = request.kind != "NO_SHOW"
    gear_request = request.gear
    if whole and gear_in_full and gear_status is not None:
        uncollected = _gear_not_collected(gear_lines, gear_status, days_before=days_before)
        added = {(g.item_id, g.mode) for g in uncollected}
        gear_request = [
            *uncollected,
            *(g for g in request.gear if (g.item_id, g.mode) not in added),
        ]
    kept, cancelled_gear = _split_gear(gear_lines, gear_request)
    gear_value = sum(int(line["line_total_inr"]) for line in cancelled_gear)
    fare_value = fare_now - fare_left
    cancelled_value = fare_value + gear_value

    snapshot = booking.cancellation_policy_snapshot
    percent: int | None = None
    gear_charge: int | None = 0
    if snapshot:
        rules = CancellationRulesSchema.model_validate(snapshot["rules"])
        percent = rules.percent_for(request.kind, days_before)
    if request.charge_inr is not None:
        if request.charge_inr > cancelled_value:
            raise AppError(
                f"The charge cannot be more than the cancelled value (₹{cancelled_value:,}).",
                status_code=422,
                code="validation_error",
            )
        charge = request.charge_inr
        percent = None
        gear_charge = None
    elif percent is not None:
        gear_charge = 0 if gear_in_full else gear_value - gear_value * percent // 100
        charge = fare_value - fare_value * percent // 100 + gear_charge
    else:
        charge = cancelled_value
        gear_charge = None

    new_total = booking.total_amount_inr - cancelled_value + charge
    paid, refunded = _paid_and_refunded_paise(booking)
    difference = paid - refunded - new_total * 100
    return CancellationQuote(
        seats=seats,
        whole_booking=whole,
        days_before=days_before,
        policy_name=snapshot["name"] if snapshot else None,
        refund_percent=percent,
        needs_manual_charge=not snapshot and request.charge_inr is None,
        cancelled_value_inr=cancelled_value,
        charge_inr=charge,
        new_total_inr=new_total,
        paid_paise=paid,
        refunded_paise=refunded,
        refundable_paise=max(0, difference),
        # A part-rupee refund earlier can leave paise owing; round up to a whole rupee.
        balance_due_inr=min(new_total, -(min(0, difference) // 100)),
        remaining_prices=prices,
        remaining_gear=kept,
        cancelled_gear=cancelled_gear,
        gear_value_inr=gear_value,
        gear_charge_inr=gear_charge,
    )


async def load_booking(
    db: AsyncSession, booking_id: uuid.UUID, *, for_update: bool = False
) -> Booking:
    stmt = (
        select(Booking)
        .options(
            selectinload(Booking.travelers),
            selectinload(Booking.payments),
            selectinload(Booking.refunds),
            selectinload(Booking.status_history),
            selectinload(Booking.batch),
        )
        .where(Booking.id == booking_id)
        .execution_options(populate_existing=True)
    )
    if for_update:
        stmt = stmt.with_for_update()
    booking = await db.scalar(stmt)
    if booking is None:
        raise NotFoundError("Booking was not found.")
    return booking


def checked_quote(
    booking: Booking,
    request: CancellationPreviewRequest,
    gear_status: dict[tuple[str, str], str],
) -> tuple[CancellationQuote, list[Traveler]]:
    """Validate the chosen seats against the booking as it is now, then price them."""
    if booking.status not in TRAVELLING_STATUSES:
        raise ConflictError("Only confirmed bookings can be cancelled here.")
    by_id = {t.id: t for t in booking.travelers}
    if any(t_id not in by_id for t_id in request.traveler_ids):
        raise NotFoundError("Traveller was not found on this booking.")
    chosen = [by_id[t_id] for t_id in request.traveler_ids]
    if any(t.checked_in_at is not None for t in chosen):
        raise ConflictError("A checked-in traveller cannot be cancelled.")
    unnamed = max(0, booking.seat_count - len(booking.travelers))
    if request.unnamed_seats > unnamed:
        raise ConflictError(f"Only {unnamed} seat(s) have no traveller name yet.")
    days_before = (booking.batch.start_date - today_ist()).days
    if request.kind == "NO_SHOW" and days_before > 0:
        raise ConflictError("A no-show can only be recorded from the trek's start date.")
    _ensure_gear_not_handed_over(request.gear, gear_status)
    quote = quote_cancellation(
        booking, request, days_before=days_before, gear_status=gear_status
    )
    return quote, chosen


async def gear_statuses(db: AsyncSession, booking_id: uuid.UUID) -> dict[tuple[str, str], str]:
    rows = await db.execute(select(GearFulfilment).where(GearFulfilment.booking_id == booking_id))
    return {(g.item_id, g.mode): g.status for g in rows.scalars()}


def _ensure_gear_not_handed_over(
    gear: list[CancelledGearSchema], statuses: dict[tuple[str, str], str]
) -> None:
    for item in gear:
        known = statuses.get((item.item_id, item.mode))
        if known is not None and known != GearFulfilmentStatus.NOT_ISSUED.value:
            raise ConflictError("Gear already handed to the customer cannot be cancelled.")


async def has_issued_invoice(db: AsyncSession, booking_id: uuid.UUID) -> bool:
    found = await db.scalar(
        select(BillingDocument.id).where(
            BillingDocument.booking_id == booking_id,
            BillingDocument.kind == BillingDocumentKind.INVOICE.value,
            BillingDocument.state == BillingDocumentState.ISSUED.value,
        )
    )
    return found is not None


async def preview_cancellation(
    db: AsyncSession, booking_id: uuid.UUID, request: CancellationPreviewRequest
) -> CancellationQuoteResponse:
    booking = await load_booking(db, booking_id)
    if await has_active_split(db, booking.id):
        raise split_active_error()
    gear_status = await gear_statuses(db, booking_id)
    quote, _ = checked_quote(booking, request, gear_status)

    def gear_options(lines: list[dict[str, Any]]) -> list[CancellationGearOption]:
        return [
            CancellationGearOption.model_validate(
                {**g, "status": gear_status.get((str(g["item_id"]), str(g["mode"])))}
            )
            for g in lines
        ]

    return CancellationQuoteResponse(
        seats=quote.seats,
        remaining_seats=booking.seat_count - quote.seats,
        whole_booking=quote.whole_booking,
        days_before=quote.days_before,
        policy_name=quote.policy_name,
        refund_percent=quote.refund_percent,
        needs_manual_charge=quote.needs_manual_charge,
        original_total_inr=booking.total_amount_inr,
        cancelled_value_inr=quote.cancelled_value_inr,
        charge_inr=quote.charge_inr,
        new_total_inr=quote.new_total_inr,
        paid_paise=quote.paid_paise,
        refunded_paise=quote.refunded_paise,
        refundable_paise=quote.refundable_paise,
        balance_due_inr=quote.balance_due_inr,
        gear_to_review=gear_options(quote.remaining_gear),
        cancelled_gear=gear_options(quote.cancelled_gear),
        gear_value_inr=quote.gear_value_inr,
        gear_charge_inr=quote.gear_charge_inr,
        invoice_needs_correction=await has_issued_invoice(db, booking.id),
    )


def _price_figures(booking: Booking) -> dict[str, Any]:
    return {
        "seat_count": booking.seat_count,
        "subtotal_inr": booking.subtotal_inr,
        **{field: getattr(booking, field) for field in DISCOUNT_FIELDS},
        "addons_total_inr": booking.addons_total_inr,
        "cancellation_charges_inr": booking.cancellation_charges_inr,
        "total_amount_inr": booking.total_amount_inr,
        "balance_due_inr": booking.balance_due_inr,
    }


def outstanding_paise(booking: Booking, cancellation: BookingCancellation) -> int:
    """What is still to be returned for one cancellation.

    Never more than the customer's money we still hold above what the booking costs now, so a
    refund made without naming the cancellation is counted too.
    """
    linked = sum(
        r.amount_paise
        for r in booking.refunds
        if r.cancellation_id == cancellation.id and r.status in _HELD_REFUNDS
    )
    keeps_inr = (
        cancellation.after["total_amount_inr"]
        if cancellation.whole_booking
        else booking.total_amount_inr
    )
    paid, refunded = _paid_and_refunded_paise(booking)
    return max(
        0,
        min(
            cancellation.refundable_paise - linked - cancellation.credited_paise,
            paid - refunded - int(keeps_inr) * 100,
        ),
    )


def _to_response(
    booking: Booking, cancellation: BookingCancellation
) -> BookingCancellationResponse:
    linked = [r for r in booking.refunds if r.cancellation_id == cancellation.id]
    return BookingCancellationResponse(
        id=cancellation.id,
        booking_id=booking.id,
        kind=cancellation.kind,
        reason=cancellation.reason,
        whole_booking=cancellation.whole_booking,
        seats=cancellation.seats,
        refund_percent=cancellation.refund_percent,
        cancelled_value_inr=cancellation.cancelled_value_inr,
        charge_inr=cancellation.charge_inr,
        refundable_paise=cancellation.refundable_paise,
        refunded_paise=sum(r.amount_paise for r in linked if r.status == "PROCESSED"),
        pending_paise=sum(r.amount_paise for r in linked if r.status == "PENDING"),
        credited_paise=cancellation.credited_paise,
        outstanding_paise=outstanding_paise(booking, cancellation),
        created_at=cancellation.created_at,
    )


async def list_booking_cancellations(
    db: AsyncSession, booking_id: uuid.UUID
) -> list[BookingCancellationResponse]:
    booking = await load_booking(db, booking_id)
    rows = await db.execute(
        select(BookingCancellation)
        .where(BookingCancellation.booking_id == booking_id)
        .order_by(BookingCancellation.created_at.desc())
    )
    return [_to_response(booking, c) for c in rows.scalars()]


async def _confirm_response(
    db: AsyncSession, booking_id: uuid.UUID, cancellation_id: uuid.UUID, *, replay: bool
) -> tuple[CancellationConfirmResponse, uuid.UUID]:
    booking = await load_booking(db, booking_id)
    cancellation = await db.get(BookingCancellation, cancellation_id, populate_existing=True)
    assert cancellation is not None
    return (
        CancellationConfirmResponse(
            cancellation=_to_response(booking, cancellation),
            booking_status=booking.status,
            remaining_seats=0 if cancellation.whole_booking else booking.seat_count,
            total_amount_inr=(
                cancellation.after["total_amount_inr"]
                if cancellation.whole_booking
                else booking.total_amount_inr
            ),
            balance_due_inr=0 if cancellation.whole_booking else booking.balance_due_inr,
            invoice_needs_correction=await has_issued_invoice(db, booking.id),
            idempotent_replay=replay,
        ),
        booking.batch_id,
    )


async def confirm_cancellation(
    db: AsyncSession,
    booking_id: uuid.UUID,
    payload: CancellationConfirmRequest,
    *,
    idempotency_key: str,
    admin: AdminUser,
) -> tuple[CancellationConfirmResponse, uuid.UUID]:
    """Cancel the chosen seats in one transaction. Returns (result, batch_id)."""
    booking = await load_booking(db, booking_id, for_update=True)
    if await has_active_split(db, booking.id):
        raise split_active_error()
    earlier = await db.scalar(
        select(BookingCancellation.id).where(
            BookingCancellation.booking_id == booking.id,
            BookingCancellation.idempotency_key == idempotency_key,
        )
    )
    if earlier is not None:
        return await _confirm_response(db, booking.id, earlier, replay=True)

    quote, chosen = checked_quote(booking, payload, await gear_statuses(db, booking.id))
    if quote.needs_manual_charge:
        raise ConflictError(
            "No cancellation policy applies to this booking. Enter the cancellation charge."
        )
    if (
        payload.charge_inr is not None
        and booking.cancellation_policy_snapshot
        and not has_capability(admin, StaffCapability.ISSUE_REFUNDS, set())
    ):
        raise ForbiddenError("Changing the policy's charge needs refund permission.")
    if (quote.new_total_inr, quote.refundable_paise) != (
        payload.expected_total_inr,
        payload.expected_refundable_paise,
    ):
        raise ConflictError("The booking has changed since this preview. Check the new figures.")

    before = _price_figures(booking)
    now = datetime.now(UTC)
    cancellation = BookingCancellation(
        id=uuid.uuid4(),
        booking_id=booking.id,
        idempotency_key=idempotency_key,
        kind=payload.kind,
        reason=payload.reason,
        whole_booking=quote.whole_booking,
        seats=quote.seats,
        days_before=quote.days_before,
        refund_percent=quote.refund_percent,
        cancelled_value_inr=quote.cancelled_value_inr,
        charge_inr=quote.charge_inr,
        refundable_paise=quote.refundable_paise,
        gear_lines=quote.cancelled_gear,
        before=before,
        after={},
        created_by_admin_id=admin.id,
    )
    await release_booked_seats(db, booking.batch_id, quote.seats)

    if quote.whole_booking:
        await _close_booking(db, booking, quote, payload, admin=admin, now=now)
        # The closed booking keeps its original price lines; the charge lives on this record.
        cancellation.after = {
            **before,
            "seat_count": 0,
            "total_amount_inr": quote.new_total_inr,
            "cancellation_charges_inr": quote.charge_inr,
        }
    else:
        _shrink_booking(booking, quote, payload, admin=admin)
        cancellation.after = _price_figures(booking)
    # Insert before the travellers, which point at it.
    db.add(cancellation)
    await db.flush()
    if not quote.whole_booking:
        bump_roster_revision(booking)
        for traveler in chosen:
            traveler.cancelled_at = now
            traveler.cancellation_id = cancellation.id
            traveler.vehicle_id = None
            traveler.room_id = None
        staying = [t for t in booking.travelers if t not in chosen]
        named = len(staying) >= booking.seat_count
        if named and staying and all(t.checked_in_at for t in staying):
            booking.checked_in_at = booking.checked_in_at or now
        booking.forest_permit_taken = bool(staying) and all(
            t.forest_permit_taken for t in staying
        )
        from app.services.invitations import trim_pending_invitations

        await db.flush()
        await trim_pending_invitations(db, booking, now)

    db.add(
        AuditLog(
            actor_admin_id=admin.id,
            action="booking.seats_cancelled",
            resource_type="booking",
            resource_id=str(booking.id),
            details={
                "cancellation_id": str(cancellation.id),
                "kind": payload.kind,
                "seats": quote.seats,
                "whole_booking": quote.whole_booking,
                "charge_inr": quote.charge_inr,
                "refundable_paise": quote.refundable_paise,
                "gear_value_inr": quote.gear_value_inr,
                "charge_entered_by_hand": payload.charge_inr is not None,
            },
        )
    )
    await db.commit()
    return await _confirm_response(db, booking.id, cancellation.id, replay=False)


async def _close_booking(
    db: AsyncSession,
    booking: Booking,
    quote: CancellationQuote,
    payload: CancellationConfirmRequest,
    *,
    admin: AdminUser,
    now: datetime,
) -> None:
    from app.services.invitations import revoke_all_pending_invitations
    from app.services.loyalty import return_redeemed_points_for_cancelled_booking

    booking.cancelled_at = now
    transition_booking_status(
        booking,
        BookingStatus.CANCELLED,
        reason=payload.reason,
        actor_type="admin",
        actor_id=str(admin.id),
    )
    await revoke_all_pending_invitations(db, booking.id, now)
    await return_redeemed_points_for_cancelled_booking(db, booking, admin_id=admin.id)


def _shrink_booking(
    booking: Booking,
    quote: CancellationQuote,
    payload: CancellationConfirmRequest,
    *,
    admin: AdminUser,
) -> None:
    """Reprice a booking for the seats that stay. The database checks the new breakdown."""
    booking.seat_count -= quote.seats
    for field, amount in quote.remaining_prices.items():
        setattr(booking, field, amount)
    booking.gear_addons = quote.remaining_gear
    booking.addons_total_inr = sum(int(g["line_total_inr"]) for g in quote.remaining_gear)
    booking.cancellation_charges_inr += quote.charge_inr
    booking.total_amount_inr = quote.new_total_inr
    booking.balance_due_inr = quote.balance_due_inr
    booking.upfront_amount_inr = min(
        booking.upfront_amount_inr, quote.new_total_inr - quote.balance_due_inr
    )
    booking.balance_paid_at = (
        (booking.balance_paid_at or datetime.now(UTC)) if quote.balance_due_inr == 0 else None
    )
    booking.status_history.append(
        BookingStatusHistory(
            from_status=booking.status,
            to_status=booking.status,
            reason=f"{quote.seats} seat(s) cancelled: {payload.reason}"[:255],
            actor_type="admin",
            actor_id=str(admin.id),
        )
    )


async def refundable_for_cancellation(
    db: AsyncSession, booking: Booking, cancellation_id: uuid.UUID
) -> int:
    """Amount left to return for a cancellation on a locked booking (payments loaded)."""
    cancellation = await db.get(BookingCancellation, cancellation_id)
    if cancellation is None or cancellation.booking_id != booking.id:
        raise NotFoundError("Cancellation was not found on this booking.")
    left = outstanding_paise(booking, cancellation)
    if left <= 0:
        raise ConflictError("Nothing is left to refund for this cancellation.")
    return left


async def unpaid_cancellations(
    db: AsyncSession, *, booking_id: uuid.UUID | None = None
) -> list[tuple[BookingCancellation, Booking, int]]:
    """Cancellations whose money has not been sent back yet, with the amount, oldest first."""
    linked = (
        select(func.coalesce(func.sum(Refund.amount_paise), 0))
        .where(
            Refund.cancellation_id == BookingCancellation.id, Refund.status.in_(_HELD_REFUNDS)
        )
        .scalar_subquery()
    )
    rows = (
        await db.execute(
            select(BookingCancellation, Booking)
            .join(Booking, Booking.id == BookingCancellation.booking_id)
            .options(selectinload(Booking.payments), selectinload(Booking.refunds))
            .where(
                BookingCancellation.refundable_paise > linked + BookingCancellation.credited_paise,
                *([Booking.id == booking_id] if booking_id else []),
            )
            .order_by(BookingCancellation.created_at, BookingCancellation.id)
        )
    ).all()
    due = [(c, b, outstanding_paise(b, c)) for c, b in rows]
    return [row for row in due if row[2] > 0]
