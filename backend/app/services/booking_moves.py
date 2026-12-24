"""Move a booking, or some of its seats, to another departure of any trip.

A whole booking keeps its payments. When only some seats move, they become a new booking and
take their equal share of the money paid so far; the payments themselves stay where they were
made, so refunds still go back through the original booking.
"""

import secrets
import uuid
from dataclasses import dataclass

from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.clock import today_ist
from app.core.exceptions import ConflictError, NotFoundError
from app.models import (
    TRAVELLING_STATUSES,
    AdminUser,
    AuditLog,
    Batch,
    Booking,
    BookingCancellation,
    BookingStatus,
    BookingStatusHistory,
    BookingTransfer,
    GearFulfilment,
    Traveler,
    Trip,
)
from app.schemas.cancellation import CancellationPreviewRequest
from app.schemas.travel_credit import (
    BookingMoveConfirmRequest,
    BookingMoveQuoteResponse,
    BookingMoveRequest,
    BookingMoveResponse,
    GearFulfilmentLine,
    GearFulfilmentRequest,
    MovedMoneyReturnResponse,
)
from app.services.batch_access import ensure_batch_access
from app.services.cancellations import (
    DISCOUNT_FIELDS,
    gear_statuses,
    has_issued_invoice,
    held_paise,
    load_booking,
    outstanding_paise,
    quote_cancellation,
)
from app.services.notifications import load_muted_kinds, notify
from app.services.pricing import PackageSelectionError, resolve_seat_pricing
from app.services.roster_revision import bump_roster_revision
from app.services.split_payments import has_active_split, split_active_error


@dataclass(frozen=True)
class _Move:
    seats: int
    whole: bool
    same_trip: bool
    unit_price_inr: int
    old_fare_inr: int
    new_fare_inr: int
    moved_paise: int
    # Total and balance of the moved seats, then of what stays behind.
    moved_total_inr: int
    moved_balance_inr: int
    overpaid_paise: int
    stay_prices: dict[str, int]
    stay_total_inr: int
    stay_balance_inr: int
    travelers: list[Traveler]


def _balance_inr(total_inr: int, money_paise: int) -> int:
    """Whole rupees still owed; a part rupee rounds up."""
    return min(total_inr, max(0, -((money_paise - total_inr * 100) // 100)))


async def _target_batch(
    db: AsyncSession, batch_id: uuid.UUID, *, batch: Batch | None = None
) -> tuple[Batch, Trip]:
    batch = batch or await db.get(Batch, batch_id, populate_existing=True)
    trip = await db.get(Trip, batch.trip_id) if batch is not None else None
    if batch is None or trip is None:
        raise NotFoundError("That departure was not found.")
    return batch, trip


def _plan(
    booking: Booking, request: BookingMoveRequest, *, source: Batch, target: Batch, trip: Trip
) -> _Move:
    if booking.status not in TRAVELLING_STATUSES:
        raise ConflictError("Only confirmed bookings can be moved.")
    if target.id == source.id:
        raise ConflictError("The booking is already on that departure.")
    if target.status != "OPEN":
        raise ConflictError("That departure is not open for bookings.")
    if target.start_date < today_ist():
        raise ConflictError("That departure has already left.")
    by_id = {t.id: t for t in booking.travelers}
    if any(t_id not in by_id for t_id in request.traveler_ids):
        raise NotFoundError("Traveller was not found on this booking.")
    chosen = [by_id[t_id] for t_id in request.traveler_ids]
    if any(t.checked_in_at is not None for t in chosen):
        raise ConflictError("A checked-in traveller cannot be moved.")
    unnamed = max(0, booking.seat_count - len(booking.travelers))
    if request.unnamed_seats > unnamed:
        raise ConflictError(f"Only {unnamed} seat(s) have no traveller name yet.")

    # Price the leaving seats exactly as a cancellation does, with no charge.
    leaving = quote_cancellation(
        booking,
        CancellationPreviewRequest(
            traveler_ids=request.traveler_ids,
            unnamed_seats=request.unnamed_seats,
            charge_inr=0,
        ),
        days_before=0,
    )
    if target.seats_left < leaving.seats:
        raise ConflictError(f"That departure has only {max(0, target.seats_left)} free seat(s).")
    same_trip = target.trip_id == source.trip_id
    old_fare = leaving.cancelled_value_inr
    unit_price = booking.unit_price_inr
    if same_trip:
        new_fare = old_fare
    else:
        try:
            unit_price = resolve_seat_pricing(target, trip, None).unit_price_inr
        except PackageSelectionError:
            # Trips sold by package have several prices; staff enter the agreed fare.
            if request.new_fare_inr is None:
                raise ConflictError(
                    "That trek is sold by package. Enter the fare for the moved seats."
                ) from None
            unit_price = request.new_fare_inr // leaving.seats
        new_fare = unit_price * leaving.seats
    if request.new_fare_inr is not None and request.new_fare_inr != new_fare:
        new_fare = request.new_fare_inr
        unit_price = new_fare // leaving.seats

    money = held_paise(booking)
    if leaving.whole_booking:
        moved_total = new_fare + booking.addons_total_inr + booking.cancellation_charges_inr
        return _Move(
            seats=leaving.seats,
            whole=True,
            same_trip=same_trip,
            unit_price_inr=unit_price,
            old_fare_inr=old_fare,
            new_fare_inr=new_fare,
            moved_paise=0,
            moved_total_inr=moved_total,
            moved_balance_inr=_balance_inr(moved_total, money),
            overpaid_paise=max(0, money - moved_total * 100),
            stay_prices={},
            stay_total_inr=0,
            stay_balance_inr=0,
            travelers=chosen,
        )
    # The share follows the price of the seats, so gear and an earlier cancellation charge stay
    # paid here. Whole rupees only, and never more than the new seats cost: any extra stays where
    # it can still be refunded.
    total = booking.total_amount_inr
    paid = max(0, min(money, total * 100))
    share = paid * old_fare // total // 100 * 100 if total > 0 else 0
    moved = min(share, new_fare * 100)
    stay_money = money - moved
    return _Move(
        seats=leaving.seats,
        whole=False,
        same_trip=same_trip,
        unit_price_inr=unit_price,
        old_fare_inr=old_fare,
        new_fare_inr=new_fare,
        moved_paise=moved,
        moved_total_inr=new_fare,
        moved_balance_inr=_balance_inr(new_fare, moved),
        overpaid_paise=max(0, stay_money - leaving.new_total_inr * 100),
        stay_prices=leaving.remaining_prices,
        stay_total_inr=leaving.new_total_inr,
        stay_balance_inr=_balance_inr(leaving.new_total_inr, stay_money),
        travelers=chosen,
    )


async def preview_move(
    db: AsyncSession, booking_id: uuid.UUID, request: BookingMoveRequest
) -> BookingMoveQuoteResponse:
    booking = await load_booking(db, booking_id)
    if await has_active_split(db, booking.id):
        raise split_active_error()
    target, trip = await _target_batch(db, request.target_batch_id)
    move = _plan(booking, request, source=booking.batch, target=target, trip=trip)
    return BookingMoveQuoteResponse(
        seats=move.seats,
        whole_booking=move.whole,
        same_trip=move.same_trip,
        target_trip_title=trip.title,
        target_batch_code=target.batch_code,
        target_start_date=target.start_date,
        seats_left_after=target.seats_left - move.seats,
        old_fare_inr=move.old_fare_inr,
        new_fare_inr=move.new_fare_inr,
        fare_difference_inr=move.new_fare_inr - move.old_fare_inr,
        moved_paise=move.moved_paise,
        moved_total_inr=move.moved_total_inr,
        moved_balance_due_inr=move.moved_balance_inr,
        overpaid_paise=move.overpaid_paise,
        remaining_seats=booking.seat_count - move.seats,
        remaining_total_inr=move.stay_total_inr,
        remaining_balance_due_inr=move.stay_balance_inr,
        gear_stays=bool(booking.gear_addons) and not move.whole,
        invoice_needs_correction=await has_issued_invoice(db, booking.id),
    )


def _set_money(booking: Booking, *, total_inr: int, balance_inr: int) -> None:
    booking.total_amount_inr = total_inr
    booking.balance_due_inr = balance_inr
    booking.upfront_amount_inr = min(booking.upfront_amount_inr, total_inr - balance_inr)
    booking.balance_paid_at = (booking.balance_paid_at or func.now()) if balance_inr == 0 else None


def _reset_traveler(traveler: Traveler) -> None:
    traveler.no_show_at = None
    traveler.forest_permit_taken = False
    # The signed copy is kept, but it names the departure they are leaving.
    traveler.waiver_signed_at = None
    traveler.waiver_signed_name = None
    traveler.waiver_signed_as_minor = None
    traveler.vehicle_id = None
    traveler.room_id = None


async def _response(
    db: AsyncSession, transfer: BookingTransfer, *, overpaid_paise: int, replay: bool
) -> BookingMoveResponse:
    new_reference = (
        await db.scalar(
            select(Booking.public_reference).where(Booking.id == transfer.new_booking_id)
        )
        if transfer.new_booking_id
        else None
    )
    return BookingMoveResponse(
        transfer_id=transfer.id,
        booking_id=transfer.booking_id,
        new_booking_id=transfer.new_booking_id,
        new_reference=new_reference,
        seats=transfer.seats,
        moved_paise=transfer.moved_paise,
        overpaid_paise=overpaid_paise,
        idempotent_replay=replay,
    )


async def confirm_move(
    db: AsyncSession,
    booking_id: uuid.UUID,
    payload: BookingMoveConfirmRequest,
    *,
    idempotency_key: str,
    admin: AdminUser,
) -> tuple[BookingMoveResponse, uuid.UUID]:
    """Move the chosen seats in one transaction. Returns (result, departure they left)."""
    booking = await load_booking(db, booking_id, for_update=True)
    if await has_active_split(db, booking.id):
        raise split_active_error()
    earlier = await db.scalar(
        select(BookingTransfer).where(
            BookingTransfer.booking_id == booking.id,
            BookingTransfer.idempotency_key == idempotency_key,
        )
    )
    if earlier is not None:
        return (
            await _response(
                db,
                earlier,
                overpaid_paise=max(0, held_paise(booking) - booking.total_amount_inr * 100),
                replay=True,
            ),
            earlier.from_batch_id,
        )

    # Both departures in id order, so opposite moves at the same moment cannot deadlock.
    locked = {
        b.id: b
        for b in (
            await db.scalars(
                select(Batch)
                .where(Batch.id.in_([booking.batch_id, payload.target_batch_id]))
                .order_by(Batch.id)
                .with_for_update()
                .execution_options(populate_existing=True)
            )
        )
    }
    source = locked[booking.batch_id]
    target, trip = await _target_batch(
        db, payload.target_batch_id, batch=locked.get(payload.target_batch_id)
    )
    move = _plan(booking, payload, source=source, target=target, trip=trip)
    if (move.new_fare_inr, move.moved_paise) != (
        payload.expected_new_fare_inr,
        payload.expected_moved_paise,
    ):
        raise ConflictError("The booking has changed since this preview. Check the new figures.")

    source.booked_seats = max(0, source.booked_seats - move.seats)
    target.booked_seats += move.seats
    if source.status == "FULL" and source.seats_left > 0:
        source.status = "OPEN"
    if target.seats_left == 0:
        target.status = "FULL"

    transfer = BookingTransfer(
        id=uuid.uuid4(),
        booking_id=booking.id,
        from_batch_id=source.id,
        to_batch_id=target.id,
        seats=move.seats,
        old_fare_inr=move.old_fare_inr,
        new_fare_inr=move.new_fare_inr,
        moved_paise=move.moved_paise,
        returned_paise=0,
        reason=payload.reason,
        idempotency_key=idempotency_key,
        created_by_admin_id=admin.id,
    )
    if move.whole:
        _move_whole(booking, move, target)
    else:
        transfer.new_booking_id = await _split_off(db, booking, move, target, admin=admin)
    db.add(transfer)
    db.add(
        AuditLog(
            actor_admin_id=admin.id,
            action="booking.transferred" if move.whole else "booking.seats_moved",
            resource_type="booking",
            resource_id=str(booking.id),
            details={
                "transfer_id": str(transfer.id),
                "from_batch_id": str(source.id),
                "to_batch_id": str(target.id),
                "new_booking_id": str(transfer.new_booking_id) if transfer.new_booking_id else None,
                "seats": move.seats,
                "old_fare_inr": move.old_fare_inr,
                "new_fare_inr": move.new_fare_inr,
                "moved_paise": move.moved_paise,
                "reason": payload.reason,
            },
        )
    )
    muted = await load_muted_kinds(
        db, [source.coordinator_admin_id, target.coordinator_admin_id]
    )
    for batch, kind, where in (
        (source, "booking.transferred_out", "out of"),
        (target, "booking.transferred_in", "into"),
    ):
        notify(
            db,
            batch.coordinator_admin_id,
            kind,
            f"{move.seats} seat(s) of booking {booking.public_reference} moved {where} "
            f"{batch.batch_code}.",
            "departures",
            batch_id=batch.id,
            actor_admin_id=admin.id,
            muted_by_admin=muted,
        )
    await db.commit()
    return (
        await _response(db, transfer, overpaid_paise=move.overpaid_paise, replay=False),
        source.id,
    )


def _move_whole(booking: Booking, move: _Move, target: Batch) -> None:
    booking.batch_id = target.id
    # A schedule form opened before the move must not quietly approve the new dates.
    booking.payment_schedule_revision = (booking.payment_schedule_revision or 0) + 1
    booking.checked_in_at = None
    booking.forest_permit_taken = False
    bump_roster_revision(booking)
    for traveler in booking.travelers:
        _reset_traveler(traveler)
    if not move.same_trip:
        booking.package_id = None
        booking.package_name = None
        booking.package_pickup_location = None
        booking.pickup_point = None
    if move.new_fare_inr != move.old_fare_inr or not move.same_trip:
        # The agreed fare replaces the old price and its discounts.
        booking.unit_price_inr = move.unit_price_inr
        booking.subtotal_inr = move.new_fare_inr
        booking.group_discount_percent = None
        for field in DISCOUNT_FIELDS:
            setattr(booking, field, 0)
        _set_money(booking, total_inr=move.moved_total_inr, balance_inr=move.moved_balance_inr)


async def _split_off(
    db: AsyncSession, booking: Booking, move: _Move, target: Batch, *, admin: AdminUser
) -> uuid.UUID:
    """Make a booking for the moved seats and shrink the one they leave."""
    from app.services.booking import _generate_public_reference, ensure_squad_referral_code

    moving_ids = [t.id for t in move.travelers]
    staying = [t for t in booking.travelers if t.id not in set(moving_ids)]
    booking.seat_count -= move.seats
    for field, amount in move.stay_prices.items():
        setattr(booking, field, amount)
    booking.moved_out_paise += move.moved_paise
    _set_money(booking, total_inr=move.stay_total_inr, balance_inr=move.stay_balance_inr)
    booking.forest_permit_taken = bool(staying) and all(t.forest_permit_taken for t in staying)
    booking.status_history.append(
        BookingStatusHistory(
            from_status=booking.status,
            to_status=booking.status,
            reason=f"{move.seats} seat(s) moved to {target.batch_code}",
            actor_type="admin",
            actor_id=str(admin.id),
        )
    )
    new = Booking(
        id=uuid.uuid4(),
        public_reference=_generate_public_reference(),
        batch_id=target.id,
        status=BookingStatus.CONFIRMED.value,
        seat_count=move.seats,
        unit_price_inr=move.unit_price_inr,
        subtotal_inr=move.new_fare_inr,
        total_amount_inr=move.new_fare_inr,
        moved_in_paise=move.moved_paise,
        gear_addons=[],
        cancellation_policy_snapshot=booking.cancellation_policy_snapshot,
        cancellation_policy_accepted_at=booking.cancellation_policy_accepted_at,
        payment_option="FULL" if move.moved_balance_inr == 0 else "ADVANCE",
        upfront_amount_inr=0,
        balance_due_inr=move.moved_balance_inr,
        balance_paid_at=func.now() if move.moved_balance_inr == 0 else None,
        lead_name=booking.lead_name,
        lead_email=booking.lead_email,
        lead_phone=booking.lead_phone,
        customer_id=booking.customer_id,
        pickup_point=booking.pickup_point if move.same_trip else None,
        package_id=booking.package_id if move.same_trip else None,
        package_name=booking.package_name if move.same_trip else None,
        package_pickup_location=booking.package_pickup_location if move.same_trip else None,
        whatsapp_opt_in=booking.whatsapp_opt_in,
        confirmed_at=func.now(),
        booking_source=booking.booking_source,
        lead_referral_source=booking.lead_referral_source,
        # Staff referral credit stays with the booking that earned it.
        recorded_by_admin_id=admin.id,
        pass_access_token=secrets.token_urlsafe(24),
        notes=f"Moved from booking {booking.public_reference}",
    )
    db.add(new)
    await db.flush()
    db.add(
        BookingStatusHistory(
            booking_id=new.id,
            from_status=None,
            to_status=BookingStatus.CONFIRMED.value,
            reason=f"Moved from booking {booking.public_reference}",
            actor_type="admin",
            actor_id=str(admin.id),
        )
    )
    await ensure_squad_referral_code(db, new)
    if moving_ids:
        bump_roster_revision(booking)
        await db.execute(
            update(Traveler)
            .where(Traveler.id.in_(moving_ids))
            .values(
                booking_id=new.id,
                no_show_at=None,
                forest_permit_taken=False,
                vehicle_id=None,
                room_id=None,
            )
            .execution_options(synchronize_session=False)
        )
        # The session still lists them under the old booking.
        db.expire(booking, ["travelers"])
        for traveler in move.travelers:
            db.expire(traveler)
    return new.id


async def return_moved_money(
    db: AsyncSession, booking_id: uuid.UUID, cancellation_id: uuid.UUID, *, admin: AdminUser
) -> MovedMoneyReturnResponse:
    """Send a cancelled booking's moved-in money back to where it was paid, to refund it there."""
    transfer_id = await db.scalar(
        select(BookingTransfer.id).where(BookingTransfer.new_booking_id == booking_id)
    )
    if transfer_id is None:
        raise ConflictError("No payment was moved into this booking.")
    source_id = await db.scalar(
        select(BookingTransfer.booking_id).where(BookingTransfer.id == transfer_id)
    )
    assert source_id is not None
    for locked_id in sorted((booking_id, source_id)):
        await load_booking(db, locked_id, for_update=True)
    booking = await load_booking(db, booking_id)
    source = await load_booking(db, source_id)
    transfer = await db.get(BookingTransfer, transfer_id, populate_existing=True)
    cancellation = await db.get(BookingCancellation, cancellation_id, populate_existing=True)
    if cancellation is None or cancellation.booking_id != booking.id or transfer is None:
        raise NotFoundError("Cancellation was not found on this booking.")
    amount = min(outstanding_paise(booking, cancellation), booking.moved_in_paise)
    if amount <= 0:
        raise ConflictError("No moved payment is left to send back for this cancellation.")
    booking.moved_in_paise -= amount
    source.moved_out_paise -= amount
    transfer.returned_paise += amount
    cancellation.credited_paise += amount
    for target, other in ((booking, source), (source, booking)):
        db.add(
            AuditLog(
                actor_admin_id=admin.id,
                action="booking.moved_money_returned",
                resource_type="booking",
                resource_id=str(target.id),
                details={
                    "transfer_id": str(transfer.id),
                    "other_booking_id": str(other.id),
                    "amount_paise": amount,
                },
            )
        )
    await db.commit()
    return MovedMoneyReturnResponse(
        returned_paise=amount,
        source_booking_id=source.id,
        source_reference=source.public_reference,
    )


async def list_gear(
    db: AsyncSession, booking_id: uuid.UUID, *, admin: AdminUser
) -> list[GearFulfilmentLine]:
    booking = await db.get(Booking, booking_id)
    if booking is None:
        raise NotFoundError("Booking was not found.")
    await ensure_batch_access(db, admin, booking.batch_id)
    statuses = await gear_statuses(db, booking_id)
    merged: dict[tuple[str, str], GearFulfilmentLine] = {}
    for line in booking.gear_addons or []:
        key = (str(line["item_id"]), str(line["mode"]))
        if key in merged:
            merged[key].quantity += int(line["quantity"])
            continue
        merged[key] = GearFulfilmentLine(
            item_id=key[0],
            name=str(line["name"]),
            mode=key[1],
            quantity=int(line["quantity"]),
            status=statuses.get(key),  # type: ignore[arg-type]
        )
    return list(merged.values())


async def set_gear_status(
    db: AsyncSession, booking_id: uuid.UUID, payload: GearFulfilmentRequest, *, admin: AdminUser
) -> list[GearFulfilmentLine]:
    """Record whether gear was handed over, so a cancellation knows what can be given back."""
    booking = await load_booking(db, booking_id, for_update=True)
    await ensure_batch_access(db, admin, booking.batch_id)
    key = (payload.item_id, payload.mode)
    if key not in {(str(g["item_id"]), str(g["mode"])) for g in booking.gear_addons or []}:
        raise NotFoundError("That gear is not on this booking.")
    if payload.mode == "BUY" and payload.status == "RETURNED":
        raise ConflictError("Only rented gear can be returned.")
    row = await db.scalar(
        select(GearFulfilment).where(
            GearFulfilment.booking_id == booking_id,
            GearFulfilment.item_id == payload.item_id,
            GearFulfilment.mode == payload.mode,
        )
    )
    before = row.status if row else None
    if row is None:
        row = GearFulfilment(booking_id=booking_id, item_id=payload.item_id, mode=payload.mode)
        db.add(row)
    row.status = payload.status
    row.updated_by_admin_id = admin.id
    db.add(
        AuditLog(
            actor_admin_id=admin.id,
            action="booking.gear_status_updated",
            resource_type="booking",
            resource_id=str(booking_id),
            details={
                "item_id": payload.item_id,
                "mode": payload.mode,
                "before": before,
                "after": payload.status,
            },
        )
    )
    await db.commit()
    return await list_gear(db, booking_id, admin=admin)

