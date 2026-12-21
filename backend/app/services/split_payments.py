"""Per-traveller split payment shares and staff offline collection service."""

from __future__ import annotations

import hashlib
import json
import uuid
from datetime import UTC, datetime

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import AppError, ConflictError, NotFoundError
from app.models import (
    TRAVELLING_STATUSES,
    AdminUser,
    Booking,
    BookingShare,
    BookingStatus,
    Payment,
    PaymentAllocation,
    PaymentPurpose,
    Traveler,
)
from app.models.split_payment import SHARE_STATUS_ACTIVE, SHARE_STATUS_CLOSED
from app.schemas.split_payments import (
    ShareAllocationOut,
    ShareOut,
    SplitCollectionRequest,
    SplitSummaryResponse,
)
from app.services.batch_access import ensure_batch_access

SPLIT_ACTIVE_MESSAGE = (
    "This booking collects money per traveller. End the split first, then make this change."
)


def split_active_error() -> ConflictError:
    """Standard 409 error when a whole-booking change is blocked by an active split."""
    return ConflictError(SPLIT_ACTIVE_MESSAGE, code="split_active")


async def has_active_split(db: AsyncSession, booking_id: uuid.UUID) -> bool:
    """Return True when the booking currently has any ACTIVE share."""
    found = await db.scalar(
        select(BookingShare.id)
        .where(
            BookingShare.booking_id == booking_id,
            BookingShare.status == SHARE_STATUS_ACTIVE,
        )
        .limit(1)
    )
    return found is not None


async def _lock_booking(db: AsyncSession, booking_id: uuid.UUID) -> Booking:
    booking = (
        await db.execute(
            select(Booking)
            .where(Booking.id == booking_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
    ).scalar_one_or_none()
    if booking is None:
        raise NotFoundError("Booking was not found.")
    return booking


async def _lock_active_shares(db: AsyncSession, booking_id: uuid.UUID) -> list[BookingShare]:
    result = await db.execute(
        select(BookingShare)
        .where(
            BookingShare.booking_id == booking_id,
            BookingShare.status == SHARE_STATUS_ACTIVE,
        )
        .order_by(BookingShare.seat_number)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    return list(result.scalars().all())


def _assert_invariant(booking: Booking, active_shares: list[BookingShare]) -> None:
    active_due = sum(s.amount_inr - s.paid_inr for s in active_shares)
    if active_due != booking.balance_due_inr:
        raise AppError(
            "Split balance invariant check failed.",
            status_code=500,
            code="internal_error",
        )


def _fingerprint(payload: SplitCollectionRequest) -> str:
    """Canonical hash of everything one collection request asks for."""
    body = {
        "method": payload.method,
        "payer_label": payload.payer_label,
        "reference": payload.reference,
        "note": payload.note,
        "allocations": sorted([str(a.share_id), a.amount_inr] for a in (payload.allocations or []))
        if payload.allocations is not None
        else None,
        "spread_amount_inr": payload.spread_amount_inr,
    }
    return hashlib.sha256(json.dumps(body, sort_keys=True).encode("utf-8")).hexdigest()


async def absorb_balance_drop(
    db: AsyncSession, booking: Booking, payment: Payment, dropped_inr: int
) -> None:
    """Spread money that reduced the balance outside a split collection across the split.

    A delayed online capture (an order made before the split, or the original booking payment
    on a hand-confirmed booking) still lowers ``booking.balance_due_inr``; this keeps every
    active share in step so the split invariant holds. The caller has locked the booking.
    """
    if dropped_inr <= 0:
        return
    shares = await _lock_active_shares(db, booking.id)
    if not shares:
        return
    await db.flush()
    for share, amount in _spread_across_shares(shares, dropped_inr):
        db.add(PaymentAllocation(payment_id=payment.id, share_id=share.id, amount_inr=amount))
        share.paid_inr += amount
    payment.payer_label = payment.payer_label or "Online payment"
    _assert_invariant(booking, shares)


def _spread_across_shares(
    shares: list[BookingShare], spread_amount_inr: int
) -> list[tuple[BookingShare, int]]:
    """Distribute spread_amount_inr evenly across owing shares in seat order."""
    total_due = sum(s.amount_inr - s.paid_inr for s in shares)
    if spread_amount_inr > total_due:
        raise ConflictError(
            f"Amount (₹{spread_amount_inr:,}) exceeds the total due (₹{total_due:,})."
        )

    allocated: dict[uuid.UUID, int] = {}
    remaining = spread_amount_inr
    while remaining > 0:
        owing = [s for s in shares if (s.amount_inr - s.paid_inr - allocated.get(s.id, 0)) > 0]
        if not owing:
            break
        k = len(owing)
        base = remaining // k
        if base == 0:
            for s in owing[:remaining]:
                allocated[s.id] = allocated.get(s.id, 0) + 1
            remaining = 0
            break
        given_this_round = 0
        for s in owing:
            left = s.amount_inr - s.paid_inr - allocated.get(s.id, 0)
            give = min(left, base)
            if give > 0:
                allocated[s.id] = allocated.get(s.id, 0) + give
                given_this_round += give
        remaining -= given_this_round
        if given_this_round == base * k and 0 < remaining < k:
            for s in owing[:remaining]:
                left = s.amount_inr - s.paid_inr - allocated.get(s.id, 0)
                if left > 0:
                    allocated[s.id] = allocated.get(s.id, 0) + 1
                    remaining -= 1

    return [(s, allocated[s.id]) for s in shares if allocated.get(s.id, 0) > 0]


async def _build_summary(db: AsyncSession, booking: Booking) -> SplitSummaryResponse:
    closed_rounds = await db.scalar(
        select(func.count(func.distinct(BookingShare.split_round))).where(
            BookingShare.booking_id == booking.id,
            BookingShare.status == SHARE_STATUS_CLOSED,
        )
    )
    shares = list(
        (
            await db.execute(
                select(BookingShare)
                .where(
                    BookingShare.booking_id == booking.id,
                    BookingShare.status == SHARE_STATUS_ACTIVE,
                )
                .order_by(BookingShare.seat_number)
            )
        )
        .scalars()
        .all()
    )

    allocs_by_share: dict[uuid.UUID, list[ShareAllocationOut]] = {s.id: [] for s in shares}
    if shares:
        rows = (
            await db.execute(
                select(
                    PaymentAllocation.share_id,
                    PaymentAllocation.payment_id,
                    PaymentAllocation.amount_inr,
                    Payment.payer_label,
                    Payment.provider,
                    Payment.captured_at,
                )
                .join(Payment, Payment.id == PaymentAllocation.payment_id)
                .where(PaymentAllocation.share_id.in_([s.id for s in shares]))
                .order_by(Payment.captured_at, PaymentAllocation.created_at, PaymentAllocation.id)
            )
        ).all()
        for share_id, payment_id, amount_inr, payer_label, provider, captured_at in rows:
            allocs_by_share[share_id].append(
                ShareAllocationOut(
                    payment_id=payment_id,
                    payer_label=payer_label,
                    method=provider,
                    amount_inr=amount_inr,
                    captured_at=captured_at,
                )
            )

    share_outs = [
        ShareOut(
            id=s.id,
            traveler_id=s.traveler_id,
            label=s.label,
            seat_number=s.seat_number,
            amount_inr=s.amount_inr,
            paid_inr=s.paid_inr,
            due_inr=s.amount_inr - s.paid_inr,
            status=s.status,
            allocations=allocs_by_share[s.id],
        )
        for s in shares
    ]
    total_amount = sum(s.amount_inr for s in shares)
    total_paid = sum(s.paid_inr for s in shares)
    return SplitSummaryResponse(
        booking_id=booking.id,
        active=bool(shares),
        split_round=shares[0].split_round if shares else None,
        total_amount_inr=total_amount,
        total_paid_inr=total_paid,
        total_due_inr=total_amount - total_paid,
        booking_balance_due_inr=booking.balance_due_inr,
        closed_rounds=int(closed_rounds or 0),
        shares=share_outs,
    )


async def get_split_summary(
    db: AsyncSession,
    booking_id: uuid.UUID,
    *,
    admin: AdminUser,
) -> SplitSummaryResponse:
    """Return the active split summary (no traveller phone or email)."""
    booking = await db.scalar(select(Booking).where(Booking.id == booking_id))
    if booking is None:
        raise NotFoundError("Booking was not found.")
    await ensure_batch_access(db, admin, booking.batch_id)
    return await _build_summary(db, booking)


async def start_split(
    db: AsyncSession,
    booking_id: uuid.UUID,
    *,
    admin: AdminUser,
) -> SplitSummaryResponse:
    """Divide the booking's current balance due across its seats."""
    from app.services.admin_cms import _record_audit

    booking = await _lock_booking(db, booking_id)
    await ensure_batch_access(db, admin, booking.batch_id)
    if booking.status not in TRAVELLING_STATUSES:
        raise ConflictError("A split can only be started for a confirmed booking.")
    if booking.balance_due_inr <= 0:
        raise ConflictError("This booking has no balance due to split.")
    if booking.seat_count < 2:
        raise ConflictError("A booking needs at least 2 seats to split the balance.")

    existing_active = await _lock_active_shares(db, booking.id)
    if existing_active:
        raise ConflictError("This booking already has an active split.")
    in_flight = await db.scalar(
        select(Payment.id)
        .where(Payment.booking_id == booking.id, Payment.status == "AUTHORIZED")
        .limit(1)
    )
    if in_flight is not None:
        raise ConflictError(
            "A payment on this booking is still being confirmed. Try again in a few minutes."
        )

    max_round = await db.scalar(
        select(func.coalesce(func.max(BookingShare.split_round), 0)).where(
            BookingShare.booking_id == booking.id
        )
    )
    split_round = int(max_round or 0) + 1

    travelers = list(
        (
            await db.execute(
                select(Traveler)
                .where(Traveler.booking_id == booking.id, Traveler.cancelled_at.is_(None))
                .order_by(Traveler.position, Traveler.created_at, Traveler.id)
            )
        )
        .scalars()
        .all()
    )

    n = booking.seat_count
    base = booking.balance_due_inr // n
    remainder = booking.balance_due_inr % n
    created: list[BookingShare] = []
    for seat_number in range(1, n + 1):
        amount = base + (1 if seat_number <= remainder else 0)
        idx = seat_number - 1
        if idx < len(travelers):
            traveler = travelers[idx]
            traveler_id: uuid.UUID | None = traveler.id
            raw_name = (traveler.full_name or "").strip()
            label = raw_name[:150] if raw_name else f"Seat {seat_number}"
        else:
            traveler_id = None
            label = f"Seat {seat_number}"
        share = BookingShare(
            booking_id=booking.id,
            traveler_id=traveler_id,
            label=label,
            seat_number=seat_number,
            amount_inr=amount,
            paid_inr=0,
            status=SHARE_STATUS_ACTIVE,
            split_round=split_round,
        )
        db.add(share)
        created.append(share)

    _assert_invariant(booking, created)
    _record_audit(
        db,
        admin=admin,
        action="booking.split_started",
        resource_type="booking",
        resource_id=str(booking.id),
        details={
            "split_round": split_round,
            "seat_count": n,
            "amount_inr": booking.balance_due_inr,
        },
    )
    await db.flush()
    summary = await _build_summary(db, booking)
    await db.commit()
    return summary


async def end_split(
    db: AsyncSession,
    booking_id: uuid.UUID,
    *,
    admin: AdminUser,
) -> SplitSummaryResponse:
    """Close all active shares, keeping payment and allocation history."""
    from app.services.admin_cms import _record_audit

    booking = await _lock_booking(db, booking_id)
    await ensure_batch_access(db, admin, booking.batch_id)
    active_shares = await _lock_active_shares(db, booking.id)
    if not active_shares:
        raise ConflictError("This booking does not have an active split.")

    split_round = active_shares[0].split_round
    remaining_due = sum(s.amount_inr - s.paid_inr for s in active_shares)
    for share in active_shares:
        share.status = SHARE_STATUS_CLOSED

    _record_audit(
        db,
        admin=admin,
        action="booking.split_ended",
        resource_type="booking",
        resource_id=str(booking.id),
        details={
            "split_round": split_round,
            "closed_shares": len(active_shares),
            "remaining_due_inr": remaining_due,
        },
    )
    await db.flush()
    summary = await _build_summary(db, booking)
    await db.commit()
    return summary


async def record_split_collection(
    db: AsyncSession,
    booking_id: uuid.UUID,
    payload: SplitCollectionRequest,
    *,
    admin: AdminUser,
    idempotency_key: str,
) -> tuple[SplitSummaryResponse, bool]:
    """Record one offline balance payment allocated across active shares.

    Returns (summary, replayed). On idempotent replay, no new rows are written.
    """
    from app.services.admin_cms import _record_audit

    booking = await _lock_booking(db, booking_id)
    await ensure_batch_access(db, admin, booking.batch_id)
    fingerprint = _fingerprint(payload)

    existing = await db.scalar(
        select(Payment).where(
            Payment.booking_id == booking.id,
            Payment.idempotency_key == idempotency_key,
        )
    )
    if existing is not None:
        if existing.idempotency_fingerprint == fingerprint:
            return await _build_summary(db, booking), True
        raise ConflictError("This request was already used for a different payment.")

    if booking.status not in TRAVELLING_STATUSES | {BookingStatus.COMPLETED.value}:
        raise ConflictError("Payments can only be recorded for confirmed or completed bookings.")

    active_shares = await _lock_active_shares(db, booking.id)
    if not active_shares:
        raise ConflictError("This booking does not have an active split.")

    if payload.allocations is not None:
        active_by_id = {s.id: s for s in active_shares}
        plan: list[tuple[BookingShare, int]] = []
        for item in payload.allocations:
            share = active_by_id.get(item.share_id)
            if share is None:
                on_booking = await db.scalar(
                    select(BookingShare.id).where(
                        BookingShare.id == item.share_id,
                        BookingShare.booking_id == booking.id,
                    )
                )
                if on_booking is not None:
                    raise ConflictError("One of the selected shares is no longer active.")
                raise NotFoundError("Selected share was not found on this booking.")
            due = share.amount_inr - share.paid_inr
            if item.amount_inr > due:
                raise ConflictError(f"{share.label} only owes ₹{due:,}.")
            plan.append((share, item.amount_inr))
    else:
        assert payload.spread_amount_inr is not None
        plan = _spread_across_shares(active_shares, payload.spread_amount_inr)

    total = sum(amount for _, amount in plan)
    now = datetime.now(UTC)
    payment = Payment(
        booking_id=booking.id,
        provider=f"offline_{payload.method.lower()}",
        provider_order_id=f"offline_{uuid.uuid4().hex}",
        amount_paise=total * 100,
        currency=booking.currency,
        status="CAPTURED",
        captured_at=now,
        purpose=PaymentPurpose.BALANCE.value,
        payer_label=payload.payer_label,
        idempotency_key=idempotency_key,
        idempotency_fingerprint=fingerprint,
    )
    db.add(payment)
    await db.flush()

    for share, amount in plan:
        db.add(
            PaymentAllocation(
                payment_id=payment.id,
                share_id=share.id,
                amount_inr=amount,
            )
        )
        share.paid_inr += amount

    booking.balance_due_inr -= total
    booking.recorded_by_admin_id = admin.id
    if payload.note:
        booking.offline_payment_note = payload.note
    if booking.balance_due_inr == 0:
        booking.balance_paid_at = now

    _assert_invariant(booking, active_shares)
    _record_audit(
        db,
        admin=admin,
        action="booking.split_payment_recorded",
        resource_type="booking",
        resource_id=str(booking.id),
        details={
            "payment_id": str(payment.id),
            "amount_inr": total,
            "remaining_balance_inr": booking.balance_due_inr,
            "method": payload.method,
            "payer_label": payload.payer_label,
            "reference": payload.reference,
            "note": payload.note,
            "mode": "spread" if payload.spread_amount_inr is not None else "explicit",
            "share_count": len(plan),
        },
    )
    await db.flush()
    summary = await _build_summary(db, booking)
    await db.commit()
    return summary, False
