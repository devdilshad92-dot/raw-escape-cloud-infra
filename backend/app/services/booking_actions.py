"""Booking actions: transfer, no-show, offline refunds, bulk ops, notes, timeline, receipt PDF."""

import contextlib
import html
import uuid
from datetime import UTC, datetime
from decimal import Decimal

from sqlalchemy import case, select, update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload
from starlette.concurrency import run_in_threadpool

from app.core.clock import BUSINESS_TZ, today_ist
from app.core.exceptions import AppError, ConflictError, NotFoundError
from app.models import (
    TRAVELLING_STATUSES,
    AdminUser,
    AuditLog,
    Batch,
    Booking,
    BookingNote,
    BookingStatus,
    BookingStatusHistory,
    Payment,
    PaymentPurpose,
    Refund,
    SiteSettings,
)
from app.schemas.admin_cms import (
    AdminBookingSummaryResponse,
    AdminCheckInUpdateRequest,
    AdminForestPermitUpdateRequest,
)
from app.schemas.productivity import (
    BookingBulkActionRequest,
    BookingBulkActionResponse,
    BookingBulkItemResult,
    BookingNoShowRequest,
    BookingNoteCreateRequest,
    BookingNoteResponse,
    BookingPaymentLine,
    BookingPaymentsResponse,
    BookingRefundLine,
    BookingTimelineEntry,
    BookingTransferRequest,
    OfflineRefundRequest,
    OfflineRefundResponse,
)
from app.services.admin_cms import (
    _reload_booking_for_summary,
    _to_admin_booking_summary,
    toggle_admin_booking_checkin,
    toggle_admin_forest_permit,
)
from app.services.batch_access import ensure_batch_access, is_batch_scoped
from app.services.booking import transition_booking_status
from app.services.notifications import load_muted_kinds, notify
from app.services.public_catalog import format_inr

_NON_GEAR_PURPOSES = {PaymentPurpose.BOOKING.value, PaymentPurpose.BALANCE.value}

_PURPOSE_LABELS = {
    PaymentPurpose.BOOKING.value: "Booking payment",
    PaymentPurpose.BALANCE.value: "Balance payment",
    PaymentPurpose.ADDONS.value: "Gear payment",
}


def _provider_label(provider: str) -> str:
    if not provider.startswith("offline_"):
        return provider.title()
    method = provider.removeprefix("offline_").replace("_", " ")
    return "UPI (offline)" if method == "upi" else f"{method.capitalize()} (offline)"


# Cancelled bookings stay refundable so the money can go back after the seats were freed.
_OFFLINE_REFUND_STATUSES = TRAVELLING_STATUSES | {BookingStatus.CANCELLED.value}

# Audit rows worth showing on a booking timeline. Anything else (notes, payments, refunds and
# status changes) already has its own entry there.
_TIMELINE_AUDIT_TITLES = {
    "booking.offline_created": "Booking created at the desk",
    "booking.transferred": "Moved to another departure",
    "booking.no_show_updated": "No-show updated",
    "booking.checkin_updated": "Check-in updated",
    "booking.forest_permit_updated": "Forest permit updated",
    "booking.roster_updated": "Traveller details updated",
    "booking.payment_link_shared": "Payment link shared",
}


def _to_paise(amount_inr: Decimal) -> int:
    paise = amount_inr * 100
    if paise != paise.to_integral_value():
        raise AppError("Amount can have at most 2 decimal places.", status_code=422)
    return int(paise)


def _allocated_refund_paise(booking: Booking, payment: Payment) -> int:
    return sum(
        r.amount_paise
        for r in booking.refunds
        if r.payment_id == payment.id and r.status in {"PENDING", "PROCESSED"}
    )


def _refundable_offline_payments(booking: Booking) -> list[Payment]:
    """Captured cash, UPI or bank payments for the trip itself, oldest first."""
    return sorted(
        (
            p
            for p in booking.payments
            if p.status == "CAPTURED"
            and p.provider.startswith("offline_")
            and p.purpose in _NON_GEAR_PURPOSES
        ),
        key=lambda p: (_as_utc(p.captured_at or p.created_at), str(p.id)),
    )


def _offline_refundable_paise(booking: Booking) -> int:
    return sum(
        max(0, p.amount_paise - _allocated_refund_paise(booking, p))
        for p in _refundable_offline_payments(booking)
    )


def _recompute_batch_status(batch: Batch) -> None:
    if batch.status == "OPEN" and batch.seats_left == 0:
        batch.status = "FULL"
    elif batch.status == "FULL" and batch.seats_left > 0:
        batch.status = "OPEN"


async def transfer_booking(
    db: AsyncSession,
    booking_id: uuid.UUID,
    payload: BookingTransferRequest,
    *,
    admin: AdminUser,
) -> tuple[AdminBookingSummaryResponse, uuid.UUID]:
    """Transfer a CONFIRMED booking to another OPEN future batch of the same trip.

    Locks the booking row first, then both batch rows in one query ordered by id so
    opposite-direction transfers cannot deadlock. Returns (summary, old_batch_id).
    """
    booking = (
        await db.execute(
            select(Booking)
            .options(selectinload(Booking.travelers))
            .where(Booking.id == booking_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
    ).scalar_one_or_none()
    if booking is None:
        raise NotFoundError("Booking was not found.")
    if booking.status not in TRAVELLING_STATUSES:
        raise ConflictError("Only confirmed bookings can be transferred.")
    if payload.target_batch_id == booking.batch_id:
        raise ConflictError("Booking is already on that batch.")

    old_batch_id = booking.batch_id
    batch_rows = (
        await db.execute(
            select(Batch)
            .where(Batch.id.in_([old_batch_id, payload.target_batch_id]))
            .order_by(Batch.id.asc())
            .with_for_update()
            .execution_options(populate_existing=True)
        )
    ).scalars().all()
    batches_by_id = {b.id: b for b in batch_rows}
    old_batch = batches_by_id.get(old_batch_id)
    target_batch = batches_by_id.get(payload.target_batch_id)
    if old_batch is None or target_batch is None:
        raise NotFoundError("Target batch was not found.")
    if target_batch.trip_id != old_batch.trip_id:
        raise ConflictError("Bookings can only be transferred within the same trip.")
    if target_batch.status != "OPEN":
        raise ConflictError("Target batch must be OPEN to receive transferred bookings.")
    if target_batch.start_date < today_ist():
        raise ConflictError("Cannot transfer to a batch that has already departed.")
    if target_batch.seats_left < booking.seat_count:
        raise ConflictError("Target batch does not have enough free seats.")

    old_batch.booked_seats = max(0, old_batch.booked_seats - booking.seat_count)
    target_batch.booked_seats += booking.seat_count
    _recompute_batch_status(old_batch)
    _recompute_batch_status(target_batch)

    booking.batch_id = target_batch.id
    booking.checked_in_at = None
    booking.forest_permit_taken = False
    for traveler in booking.travelers:
        traveler.checked_in_at = None
        traveler.no_show_at = None
        traveler.forest_permit_taken = False
        traveler.vehicle_id = None
        traveler.room_id = None

    db.add(
        AuditLog(
            actor_admin_id=admin.id,
            action="booking.transferred",
            resource_type="booking",
            resource_id=str(booking.id),
            details={
                "from_batch_id": str(old_batch.id),
                "to_batch_id": str(target_batch.id),
                "seats": booking.seat_count,
                "reason": payload.reason,
            },
        )
    )
    muted_by_admin = await load_muted_kinds(
        db, [old_batch.coordinator_admin_id, target_batch.coordinator_admin_id]
    )
    notify(
        db,
        old_batch.coordinator_admin_id,
        "booking.transferred_out",
        f"Booking {booking.public_reference} was transferred out of {old_batch.batch_code}.",
        "departures",
        batch_id=old_batch.id,
        actor_admin_id=admin.id,
        muted_by_admin=muted_by_admin,
    )
    notify(
        db,
        target_batch.coordinator_admin_id,
        "booking.transferred_in",
        f"Booking {booking.public_reference} was transferred into {target_batch.batch_code}.",
        "departures",
        batch_id=target_batch.id,
        actor_admin_id=admin.id,
        muted_by_admin=muted_by_admin,
    )

    await db.commit()
    refreshed = await _reload_booking_for_summary(db, booking.id)
    return _to_admin_booking_summary(refreshed), old_batch_id


async def set_traveler_no_show(
    db: AsyncSession,
    booking_id: uuid.UUID,
    payload: BookingNoShowRequest,
    *,
    admin: AdminUser,
) -> AdminBookingSummaryResponse:
    booking = (
        await db.execute(
            select(Booking)
            .options(selectinload(Booking.travelers), selectinload(Booking.batch))
            .where(Booking.id == booking_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
    ).scalar_one_or_none()
    if booking is None:
        raise NotFoundError("Booking was not found.")
    await ensure_batch_access(db, admin, booking.batch_id)

    if today_ist() < booking.batch.start_date:
        raise ConflictError("No-show can only be marked from the batch start date onward.")

    traveler = next((t for t in booking.travelers if t.id == payload.traveler_id), None)
    if traveler is None:
        raise NotFoundError("Traveler was not found on this booking.")

    if payload.no_show:
        if traveler.checked_in_at is not None:
            raise ConflictError("A checked-in traveler cannot be marked as a no-show.")
        traveler.no_show_at = traveler.no_show_at or datetime.now(UTC)
    else:
        traveler.no_show_at = None

    db.add(
        AuditLog(
            actor_admin_id=admin.id,
            action="booking.no_show_updated",
            resource_type="booking",
            resource_id=str(booking.id),
            details={"traveler_id": str(traveler.id), "no_show": payload.no_show},
        )
    )
    await db.commit()
    refreshed = await _reload_booking_for_summary(db, booking.id)
    return _to_admin_booking_summary(refreshed)


async def record_offline_refund(
    db: AsyncSession,
    booking_id: uuid.UUID,
    payload: OfflineRefundRequest,
    *,
    idempotency_key: str,
    admin: AdminUser,
) -> tuple[OfflineRefundResponse, uuid.UUID]:
    """Record a processed refund against captured offline_* payments with idempotency.

    Returns (result, batch_id) so the route can tell the waitlist about released seats.
    """
    booking = (
        await db.execute(
            select(Booking)
            .options(
                selectinload(Booking.payments),
                selectinload(Booking.refunds),
                selectinload(Booking.status_history),
            )
            .where(Booking.id == booking_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
    ).scalar_one_or_none()
    if booking is None:
        raise NotFoundError("Booking was not found.")

    prior_audits = (
        await db.execute(
            select(AuditLog).where(
                AuditLog.action == "refund.offline_recorded",
                AuditLog.resource_type == "booking",
                AuditLog.resource_id == str(booking.id),
            )
        )
    ).scalars().all()
    for audit in prior_audits:
        if (audit.details or {}).get("idempotency_key") == idempotency_key:
            result = OfflineRefundResponse(
                booking_id=booking.id,
                booking_status=booking.status,
                refunded_paise=int(audit.details.get("amount_paise", 0)),
                refund_ids=[uuid.UUID(rid) for rid in audit.details.get("refund_ids", [])],
                idempotent_replay=True,
            )
            return result, booking.batch_id

    if booking.status not in _OFFLINE_REFUND_STATUSES:
        raise ConflictError(
            f"Booking in status {booking.status} is not eligible for an offline refund."
        )

    offline_payments = _refundable_offline_payments(booking)
    if not offline_payments:
        raise ConflictError("No captured offline payment found for this booking.")

    remaining_total = _offline_refundable_paise(booking)
    amount_paise = _to_paise(payload.amount_inr)
    if amount_paise > remaining_total:
        raise ConflictError(
            f"Refund cannot exceed the ₹{remaining_total / 100:,.2f} left from offline payments."
        )

    now = datetime.now(UTC)
    left_to_allocate = amount_paise
    created_refunds: list[Refund] = []
    for payment in offline_payments:
        if left_to_allocate <= 0:
            break
        available = max(0, payment.amount_paise - _allocated_refund_paise(booking, payment))
        if available <= 0:
            continue
        alloc = min(available, left_to_allocate)
        refund = Refund(
            booking_id=booking.id,
            payment_id=payment.id,
            provider_refund_id=f"offline_{uuid.uuid4().hex}",
            amount_paise=alloc,
            status="PROCESSED",
            reason=payload.reason,
            requested_by_admin_id=admin.id,
            processed_at=now,
        )
        booking.refunds.append(refund)
        created_refunds.append(refund)
        left_to_allocate -= alloc

    await db.flush()

    from app.services.loyalty import reverse_earned_points_for_refund

    await reverse_earned_points_for_refund(db, booking, admin_id=admin.id)

    captured_non_gear = [
        p
        for p in booking.payments
        if p.purpose in _NON_GEAR_PURPOSES and p.status == "CAPTURED"
    ]
    captured_ids = {p.id for p in captured_non_gear}
    total_captured = sum(p.amount_paise for p in captured_non_gear)
    total_refunded = sum(
        r.amount_paise
        for r in booking.refunds
        if r.payment_id in captured_ids and r.status == "PROCESSED"
    )
    target_status = (
        BookingStatus.REFUNDED
        if total_captured > 0 and total_refunded >= total_captured
        else BookingStatus.PARTIALLY_REFUNDED
    )

    if booking.status not in {target_status.value, BookingStatus.CANCELLED.value}:
        if target_status == BookingStatus.REFUNDED and booking.confirmed_at is not None:
            decremented_booked = case(
                (
                    Batch.booked_seats >= booking.seat_count,
                    Batch.booked_seats - booking.seat_count,
                ),
                else_=0,
            )
            await db.execute(
                update(Batch)
                .where(Batch.id == booking.batch_id)
                .values(
                    booked_seats=decremented_booked,
                    status=case(
                        (
                            (Batch.status == "FULL")
                            & (
                                decremented_booked + Batch.reserved_seats + Batch.blocked_seats
                                < Batch.total_seats
                            ),
                            "OPEN",
                        ),
                        else_=Batch.status,
                    ),
                )
            )
        transition_booking_status(
            booking,
            target_status,
            reason=f"Offline refund ({payload.method}) recorded.",
            actor_type="admin",
            actor_id=str(admin.id),
        )
        if target_status == BookingStatus.REFUNDED:
            from app.services.loyalty import return_redeemed_points_for_cancelled_booking

            await return_redeemed_points_for_cancelled_booking(db, booking, admin_id=admin.id)

    refund_ids = [r.id for r in created_refunds]
    db.add(
        AuditLog(
            actor_admin_id=admin.id,
            action="refund.offline_recorded",
            resource_type="booking",
            resource_id=str(booking.id),
            details={
                "idempotency_key": idempotency_key,
                "amount_paise": amount_paise,
                "method": payload.method,
                "reference": payload.reference,
                "reason": payload.reason,
                "refund_ids": [str(rid) for rid in refund_ids],
            },
        )
    )
    await db.commit()
    result = OfflineRefundResponse(
        booking_id=booking.id,
        booking_status=booking.status,
        refunded_paise=amount_paise,
        refund_ids=refund_ids,
        idempotent_replay=False,
    )
    return result, booking.batch_id


async def run_bulk_booking_action(
    db: AsyncSession,
    payload: BookingBulkActionRequest,
    *,
    admin: AdminUser,
) -> BookingBulkActionResponse:
    results: list[BookingBulkItemResult] = []
    admin_id = admin.id
    for bid in payload.booking_ids:
        try:
            if payload.action == "check_in":
                await toggle_admin_booking_checkin(
                    db, bid, AdminCheckInUpdateRequest(checked_in=True), admin=admin
                )
            elif payload.action == "permit_taken":
                await toggle_admin_forest_permit(
                    db,
                    bid,
                    AdminForestPermitUpdateRequest(forest_permit_taken=True),
                    admin=admin,
                )
            else:
                await toggle_admin_forest_permit(
                    db,
                    bid,
                    AdminForestPermitUpdateRequest(forest_permit_taken=False),
                    admin=admin,
                )
            results.append(BookingBulkItemResult(id=bid, ok=True))
        except AppError as exc:
            await db.rollback()
            # Rollback expires every loaded object; reload the actor before the next booking.
            admin = (
                await db.execute(
                    select(AdminUser)
                    .options(selectinload(AdminUser.role))
                    .where(AdminUser.id == admin_id)
                    .execution_options(populate_existing=True)
                )
            ).scalar_one()
            results.append(BookingBulkItemResult(id=bid, ok=False, error=exc.message))
    return BookingBulkActionResponse(results=results)


async def list_booking_notes(
    db: AsyncSession,
    booking_id: uuid.UUID,
    *,
    admin: AdminUser,
) -> list[BookingNoteResponse]:
    booking = await db.get(Booking, booking_id)
    if booking is None:
        raise NotFoundError("Booking was not found.")
    await ensure_batch_access(db, admin, booking.batch_id)

    notes = (
        await db.execute(
            select(BookingNote)
            .where(BookingNote.booking_id == booking_id)
            .order_by(BookingNote.created_at.desc(), BookingNote.id.desc())
        )
    ).scalars().all()
    author_ids = {n.author_admin_id for n in notes if n.author_admin_id is not None}
    authors: dict[uuid.UUID, str] = {}
    if author_ids:
        rows = (
            await db.execute(
                select(AdminUser.id, AdminUser.full_name).where(AdminUser.id.in_(author_ids))
            )
        ).all()
        authors = {aid: name for aid, name in rows}

    return [
        BookingNoteResponse(
            id=n.id,
            booking_id=n.booking_id,
            author_admin_id=n.author_admin_id,
            author_name=authors.get(n.author_admin_id) if n.author_admin_id else None,
            body=n.body,
            created_at=n.created_at,
        )
        for n in notes
    ]


async def create_booking_note(
    db: AsyncSession,
    booking_id: uuid.UUID,
    payload: BookingNoteCreateRequest,
    *,
    admin: AdminUser,
) -> BookingNoteResponse:
    booking = await db.get(Booking, booking_id)
    if booking is None:
        raise NotFoundError("Booking was not found.")
    await ensure_batch_access(db, admin, booking.batch_id)

    note = BookingNote(booking_id=booking.id, author_admin_id=admin.id, body=payload.body)
    db.add(note)
    await db.flush()
    db.add(
        AuditLog(
            actor_admin_id=admin.id,
            action="booking.note_added",
            resource_type="booking",
            resource_id=str(booking.id),
            details={"note_id": str(note.id)},
        )
    )
    await db.commit()
    await db.refresh(note)
    return BookingNoteResponse(
        id=note.id,
        booking_id=note.booking_id,
        author_admin_id=note.author_admin_id,
        author_name=admin.full_name,
        body=note.body,
        created_at=note.created_at,
    )


def _as_utc(value: datetime | None) -> datetime:
    if value is None:
        return datetime.min.replace(tzinfo=UTC)
    return value.replace(tzinfo=UTC) if value.tzinfo is None else value.astimezone(UTC)


async def get_booking_timeline(
    db: AsyncSession,
    booking_id: uuid.UUID,
    *,
    admin: AdminUser,
) -> list[BookingTimelineEntry]:
    booking = await db.get(Booking, booking_id)
    if booking is None:
        raise NotFoundError("Booking was not found.")
    await ensure_batch_access(db, admin, booking.batch_id)

    hide_refund_amounts = is_batch_scoped(admin)

    history = (
        await db.execute(
            select(BookingStatusHistory).where(BookingStatusHistory.booking_id == booking_id)
        )
    ).scalars().all()
    payments = (
        await db.execute(
            select(Payment).where(Payment.booking_id == booking_id, Payment.status == "CAPTURED")
        )
    ).scalars().all()
    refunds = (
        await db.execute(select(Refund).where(Refund.booking_id == booking_id))
    ).scalars().all()
    notes = (
        await db.execute(select(BookingNote).where(BookingNote.booking_id == booking_id))
    ).scalars().all()
    audits = (
        await db.execute(
            select(AuditLog).where(
                AuditLog.resource_type == "booking",
                AuditLog.resource_id == str(booking_id),
                AuditLog.action.in_(_TIMELINE_AUDIT_TITLES),
            )
        )
    ).scalars().all()

    admin_ids: set[uuid.UUID] = set()
    for n in notes:
        if n.author_admin_id:
            admin_ids.add(n.author_admin_id)
    for a in audits:
        if a.actor_admin_id:
            admin_ids.add(a.actor_admin_id)
    for r in refunds:
        if r.requested_by_admin_id:
            admin_ids.add(r.requested_by_admin_id)
    for h in history:
        if h.actor_type == "admin" and h.actor_id:
            with contextlib.suppress(ValueError):
                admin_ids.add(uuid.UUID(h.actor_id))

    admin_names: dict[uuid.UUID, str] = {}
    if admin_ids:
        rows = (
            await db.execute(
                select(AdminUser.id, AdminUser.full_name).where(AdminUser.id.in_(admin_ids))
            )
        ).all()
        admin_names = {aid: name for aid, name in rows}

    entries: list[BookingTimelineEntry] = []
    for h in history:
        actor = h.actor_type
        if h.actor_type == "admin" and h.actor_id:
            try:
                actor = admin_names.get(uuid.UUID(h.actor_id), "admin")
            except ValueError:
                actor = "admin"
        prefix = f"{h.from_status} → " if h.from_status else ""
        entries.append(
            BookingTimelineEntry(
                at=_as_utc(h.created_at),
                kind="status",
                title=f"Status: {prefix}{h.to_status}",
                actor=actor,
            )
        )
    for p in payments:
        inr = p.amount_paise / 100
        entries.append(
            BookingTimelineEntry(
                at=_as_utc(p.captured_at or p.created_at),
                kind="payment",
                title=f"{_PURPOSE_LABELS.get(p.purpose, 'Payment')} received: ₹{inr:,.2f}",
                actor=_provider_label(p.provider),
            )
        )
    for r in refunds:
        if hide_refund_amounts:
            title = f"Refund {r.status.lower()}"
        else:
            inr = r.amount_paise / 100
            title = f"Refund {r.status.lower()}: ₹{inr:,.2f}"
        entries.append(
            BookingTimelineEntry(
                at=_as_utc(r.processed_at or r.created_at),
                kind="refund",
                title=title,
                actor=(
                    admin_names.get(r.requested_by_admin_id)
                    if r.requested_by_admin_id
                    else None
                ),
            )
        )
    for n in notes:
        entries.append(
            BookingTimelineEntry(
                at=_as_utc(n.created_at),
                kind="note",
                title="Note added",
                actor=admin_names.get(n.author_admin_id) if n.author_admin_id else None,
            )
        )
    for a in audits:
        entries.append(
            BookingTimelineEntry(
                at=_as_utc(a.created_at),
                kind="audit",
                title=_TIMELINE_AUDIT_TITLES[a.action],
                actor=admin_names.get(a.actor_admin_id) if a.actor_admin_id else None,
            )
        )

    entries.sort(key=lambda item: item.at, reverse=True)
    return entries


async def get_booking_payments(
    db: AsyncSession,
    booking_id: uuid.UUID,
    *,
    admin: AdminUser,
) -> BookingPaymentsResponse:
    """Captured payments, refunds and what may still be refunded offline."""
    booking = (
        await db.execute(
            select(Booking)
            .options(selectinload(Booking.payments), selectinload(Booking.refunds))
            .where(Booking.id == booking_id)
            .execution_options(populate_existing=True)
        )
    ).scalar_one_or_none()
    if booking is None:
        raise NotFoundError("Booking was not found.")
    await ensure_batch_access(db, admin, booking.batch_id)
    hide_refunds = is_batch_scoped(admin)

    payments = [
        BookingPaymentLine(
            id=p.id,
            purpose=p.purpose,
            provider=_provider_label(p.provider),
            amount_paise=p.amount_paise,
            captured_at=_as_utc(p.captured_at or p.created_at),
            is_offline=p.provider.startswith("offline_"),
            has_proof=bool(p.proof_object_key),
        )
        for p in booking.payments
        if p.status == "CAPTURED"
    ]
    refunds = [
        BookingRefundLine(
            id=r.id,
            status=r.status,
            offline=(r.provider_refund_id or "").startswith("offline_"),
            amount_paise=None if hide_refunds else r.amount_paise,
            at=_as_utc(r.processed_at or r.created_at),
        )
        for r in booking.refunds
    ]
    can_refund = not hide_refunds and booking.status in _OFFLINE_REFUND_STATUSES
    return BookingPaymentsResponse(
        payments=sorted(payments, key=lambda p: p.captured_at, reverse=True),
        refunds=sorted(refunds, key=lambda r: r.at, reverse=True),
        offline_refundable_paise=_offline_refundable_paise(booking) if can_refund else 0,
    )


async def build_booking_receipt_pdf(
    db: AsyncSession,
    booking_id: uuid.UUID,
) -> tuple[bytes, str]:
    """Render a WeasyPrint payment receipt PDF using only CAPTURED payments & PROCESSED refunds."""
    import weasyprint

    booking = (
        await db.execute(
            select(Booking)
            .options(
                selectinload(Booking.batch).selectinload(Batch.trip),
                selectinload(Booking.payments),
                selectinload(Booking.refunds),
            )
            .where(Booking.id == booking_id)
        )
    ).scalar_one_or_none()
    if booking is None:
        raise NotFoundError("Booking was not found.")

    site = await db.scalar(select(SiteSettings).order_by(SiteSettings.id.asc()).limit(1))
    company_name = html.escape(site.site_title if site and site.site_title else "Raw Escape")
    company_email = html.escape(site.contact_email) if site and site.contact_email else "—"
    company_phone = html.escape(site.contact_phone) if site and site.contact_phone else "—"

    captured = [p for p in booking.payments if p.status == "CAPTURED"]
    processed = [r for r in booking.refunds if r.status == "PROCESSED"]

    paid_paise = sum(p.amount_paise for p in captured)
    refunded_paise = sum(r.amount_paise for r in processed)
    total_paise = booking.total_amount_inr * 100
    # Nothing is owed on a closed booking; a refund must not read as a new debt.
    owes_balance = booking.status in {
        BookingStatus.CONFIRMED.value,
        BookingStatus.COMPLETED.value,
        BookingStatus.PARTIALLY_REFUNDED.value,
    }
    balance_paise = booking.balance_due_inr * 100 if owes_balance else 0

    def _day(value: datetime) -> str:
        return _as_utc(value).astimezone(BUSINESS_TZ).strftime("%d %b %Y")

    def _fmt(paise: int) -> str:
        rupees, rest = divmod(paise, 100)
        return f"{format_inr(rupees)}.{rest:02d}"

    ref = html.escape(booking.public_reference)
    trip_title = html.escape(
        booking.batch.trip.title if booking.batch and booking.batch.trip else ""
    )
    batch_code = html.escape(booking.batch.batch_code if booking.batch else "")
    dates = (
        f"{html.escape(str(booking.batch.start_date))} to "
        f"{html.escape(str(booking.batch.end_date))}"
        if booking.batch
        else "—"
    )
    lead_name = html.escape(booking.lead_name)

    payment_rows = "".join(
        f"<tr>"
        f"<td>{_day(p.captured_at or p.created_at)}</td>"
        f"<td>{html.escape(_PURPOSE_LABELS.get(p.purpose, p.purpose))}</td>"
        f"<td>{html.escape(_provider_label(p.provider))}</td>"
        f"<td>{html.escape(p.provider_payment_id or p.provider_order_id)}</td>"
        f"<td style='text-align:right'>{_fmt(p.amount_paise)}</td>"
        f"</tr>"
        for p in captured
    ) or "<tr><td colspan='5'>No captured payments recorded.</td></tr>"

    refund_rows = "".join(
        f"<tr>"
        f"<td>{_day(r.processed_at or r.created_at)}</td>"
        f"<td>{html.escape(r.reason or 'Refund')}</td>"
        f"<td>{html.escape(r.provider_refund_id or '—')}</td>"
        f"<td style='text-align:right'>-{_fmt(r.amount_paise)}</td>"
        f"</tr>"
        for r in processed
    )

    refund_section = (
        f"""
        <h2>Processed refunds</h2>
        <table>
          <thead><tr><th>Date</th><th>Reason</th><th>Reference</th>
          <th style='text-align:right'>Amount</th></tr></thead>
          <tbody>{refund_rows}</tbody>
        </table>
        """
        if processed
        else ""
    )

    document_html = f"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<style>
  @page {{ size: A4; margin: 16mm; }}
  body {{ font-family: sans-serif; color: #191C1B; font-size: 11px; line-height: 1.4; }}
  header {{
    background: #0B1F17;
    color: #F6F3EC;
    padding: 16px 18px;
    border-radius: 6px;
    margin-bottom: 18px;
  }}
  header h1 {{ margin: 0; font-size: 20px; }}
  header p {{ margin: 4px 0 0; font-size: 10.5px; opacity: 0.9; }}
  h2 {{ font-size: 13px; color: #0B1F17; margin: 16px 0 6px; }}
  table {{ width: 100%; border-collapse: collapse; margin-bottom: 10px; }}
  th {{
    background: #F6F3EC;
    color: #0B1F17;
    text-align: left;
    padding: 6px 8px;
    border-bottom: 1.5px solid #B8894A;
    font-size: 10px;
  }}
  td {{ padding: 6px 8px; border-bottom: 1px solid #E5E1D8; }}
  .summary {{ width: 52%; margin-left: auto; margin-top: 12px; }}
  .summary td {{ padding: 4px 8px; border-bottom: 1px solid #E5E1D8; }}
  .summary tr.total td {{ font-weight: 700; border-top: 1.5px solid #0B1F17; }}
</style>
</head>
<body>
  <header>
    <h1>Payment receipt</h1>
    <p>{company_name} · {company_email} · {company_phone}</p>
  </header>
  <table>
    <tbody>
      <tr><td><strong>Booking reference</strong></td><td>{ref}</td>
          <td><strong>Lead traveller</strong></td><td>{lead_name}</td></tr>
      <tr><td><strong>Trip</strong></td><td>{trip_title} ({batch_code})</td>
          <td><strong>Dates</strong></td><td>{dates}</td></tr>
      <tr><td><strong>Seats</strong></td><td>{booking.seat_count}</td>
          <td><strong>Status</strong></td><td>{html.escape(booking.status)}</td></tr>
    </tbody>
  </table>
  <h2>Captured payments</h2>
  <table>
    <thead>
      <tr><th>Date</th><th>Purpose</th><th>Method</th><th>Reference</th>
          <th style='text-align:right'>Amount</th></tr>
    </thead>
    <tbody>{payment_rows}</tbody>
  </table>
  {refund_section}
  <table class="summary">
    <tbody>
      <tr><td>Booking total</td><td style="text-align:right">{_fmt(total_paise)}</td></tr>
      <tr><td>Total paid</td><td style="text-align:right">{_fmt(paid_paise)}</td></tr>
      <tr><td>Total refunded</td><td style="text-align:right">{_fmt(refunded_paise)}</td></tr>
      <tr class="total"><td>Balance</td><td style="text-align:right">{_fmt(balance_paise)}</td></tr>
    </tbody>
  </table>
</body>
</html>"""
    # Rendering is slow CPU work, so it must not hold up every other request.
    pdf_bytes = await run_in_threadpool(weasyprint.HTML(string=document_html).write_pdf)
    return pdf_bytes, booking.public_reference
