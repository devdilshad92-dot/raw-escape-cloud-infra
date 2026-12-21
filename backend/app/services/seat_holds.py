"""Time-limited institutional seat holds backed by ``batches.blocked_seats``.

Lock order everywhere: ``Batch`` ``FOR UPDATE`` first, then ``SeatHold`` ``FOR UPDATE``.
"""

import math
import uuid
from datetime import UTC, datetime, time, timedelta
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.clock import BUSINESS_TZ, today_ist
from app.core.exceptions import AppError, ConflictError, NotFoundError
from app.models import AdminUser, AuditLog, Batch, EnquiryLead, Quotation, SeatHold
from app.schemas.seat_holds import SeatHoldCreateRequest, SeatHoldResponse
from app.services.batch_access import ensure_batch_access, is_batch_scoped

MAX_HOLD_DAYS = 30


def _as_utc(value: datetime | None) -> datetime | None:
    if value is None:
        return None
    if value.tzinfo is None:
        return value.replace(tzinfo=UTC)
    return value.astimezone(UTC)


def _record_audit(
    db: AsyncSession,
    *,
    admin: AdminUser,
    action: str,
    resource_id: str,
    details: dict[str, Any],
) -> None:
    db.add(
        AuditLog(
            actor_admin_id=admin.id,
            action=action,
            resource_type="seat_hold",
            resource_id=resource_id,
            details=details,
        )
    )


def _validate_expires_at(expires_at: datetime, batch: Batch, now: datetime) -> datetime:
    expires_utc = _as_utc(expires_at)
    assert expires_utc is not None
    if expires_utc <= now:
        raise AppError(
            "expiresAt must be in the future.",
            status_code=422,
            code="validation_error",
        )
    start_midnight_utc = datetime.combine(
        batch.start_date, time.min, tzinfo=BUSINESS_TZ
    ).astimezone(UTC)
    if expires_utc > start_midnight_utc:
        raise AppError(
            "expiresAt cannot be after the departure start (00:00 IST).",
            status_code=422,
            code="validation_error",
        )
    if expires_utc > now + timedelta(days=MAX_HOLD_DAYS):
        raise AppError(
            f"expiresAt cannot be more than {MAX_HOLD_DAYS} days ahead.",
            status_code=422,
            code="validation_error",
        )
    return expires_utc


def _minutes_left(hold: SeatHold, now: datetime) -> int:
    if hold.status != "ACTIVE":
        return 0
    expires_utc = _as_utc(hold.expires_at)
    if expires_utc is None or expires_utc <= now:
        return 0
    return max(0, math.ceil((expires_utc - now).total_seconds() / 60))


def _to_response(hold: SeatHold, batch: Batch, *, now: datetime) -> SeatHoldResponse:
    trip_title = batch.trip.title if batch.trip is not None else ""
    expires_utc = _as_utc(hold.expires_at)
    closed_utc = _as_utc(hold.closed_at)
    created_utc = _as_utc(hold.created_at)
    updated_utc = _as_utc(hold.updated_at)
    assert expires_utc is not None and created_utc is not None and updated_utc is not None
    return SeatHoldResponse(
        id=hold.id,
        batch_id=hold.batch_id,
        batch_code=batch.batch_code,
        trip_title=trip_title,
        start_date=batch.start_date,
        label=hold.label,
        seats=hold.seats,
        status=hold.status,  # type: ignore[arg-type]
        expires_at=expires_utc,
        minutes_left=_minutes_left(hold, now),
        lead_id=hold.lead_id,
        quotation_id=hold.quotation_id,
        note=hold.note,
        created_by_admin_id=hold.created_by_admin_id,
        closed_at=closed_utc,
        converted_booking_id=hold.converted_booking_id,
        created_at=created_utc,
        updated_at=updated_utc,
    )


async def list_holds(
    db: AsyncSession,
    *,
    admin: AdminUser,
    batch_id: uuid.UUID | None = None,
    status: str | None = None,
) -> list[SeatHoldResponse]:
    """List seat holds newest first, scoped to coordinated batches for trek leaders."""
    if is_batch_scoped(admin) and batch_id is not None:
        await ensure_batch_access(db, admin, batch_id, message="Batch was not found.")

    stmt = (
        select(SeatHold, Batch)
        .join(Batch, Batch.id == SeatHold.batch_id)
        .options(selectinload(Batch.trip))
        .order_by(SeatHold.created_at.desc(), SeatHold.id.desc())
    )
    if batch_id is not None:
        stmt = stmt.where(SeatHold.batch_id == batch_id)
    if status is not None:
        stmt = stmt.where(SeatHold.status == status)
    if is_batch_scoped(admin):
        stmt = stmt.where(Batch.coordinator_admin_id == admin.id)

    rows = (await db.execute(stmt)).all()
    now = datetime.now(UTC)
    return [_to_response(hold, batch, now=now) for hold, batch in rows]


async def create_hold(
    db: AsyncSession,
    payload: SeatHoldCreateRequest,
    *,
    admin: AdminUser,
) -> SeatHoldResponse:
    """Create an ACTIVE institutional seat hold and add its seats to blocked_seats."""
    await ensure_batch_access(db, admin, payload.batch_id, message="Batch was not found.")

    batch = (
        await db.execute(
            select(Batch)
            .options(selectinload(Batch.trip))
            .where(Batch.id == payload.batch_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
    ).scalar_one_or_none()
    if batch is None:
        raise NotFoundError("Batch was not found.")
    if batch.status in {"CANCELLED", "CLOSED"}:
        raise ConflictError(f"Batch is {batch.status} and cannot accept seat holds.")
    if batch.start_date <= today_ist():
        raise ConflictError("Cannot hold seats on a departure that has already started.")

    now = datetime.now(UTC)
    expires_utc = _validate_expires_at(payload.expires_at, batch, now)

    free = batch.total_seats - batch.booked_seats - batch.reserved_seats - batch.blocked_seats
    if payload.seats > free:
        raise ConflictError(f"Only {max(0, free)} seat(s) are free to hold.")

    if payload.lead_id is not None:
        lead = await db.get(EnquiryLead, payload.lead_id)
        if lead is None:
            raise NotFoundError("Enquiry lead was not found.")
    if payload.quotation_id is not None:
        quotation = await db.get(Quotation, payload.quotation_id)
        if quotation is None:
            raise NotFoundError("Quotation was not found.")

    hold = SeatHold(
        batch_id=batch.id,
        label=payload.label,
        seats=payload.seats,
        status="ACTIVE",
        expires_at=expires_utc,
        lead_id=payload.lead_id,
        quotation_id=payload.quotation_id,
        note=payload.note,
        created_by_admin_id=admin.id,
    )
    batch.blocked_seats += payload.seats
    if batch.status == "OPEN" and batch.seats_left == 0:
        batch.status = "FULL"
    db.add(hold)
    await db.flush()

    _record_audit(
        db,
        admin=admin,
        action="seat_hold.created",
        resource_id=str(hold.id),
        details={
            "batch_id": str(batch.id),
            "label": hold.label,
            "seats": hold.seats,
            "expires_at": expires_utc.isoformat(),
        },
    )
    await db.commit()
    await db.refresh(hold)
    return _to_response(hold, batch, now=now)


async def extend_hold(
    db: AsyncSession,
    hold_id: uuid.UUID,
    new_expires_at: datetime,
    *,
    admin: AdminUser,
) -> SeatHoldResponse:
    """Move an ACTIVE hold's expiry, subject to the same departure and 30-day limits."""
    batch_id = await db.scalar(select(SeatHold.batch_id).where(SeatHold.id == hold_id))
    if batch_id is None:
        raise NotFoundError("Seat hold was not found.")
    await ensure_batch_access(db, admin, batch_id, message="Seat hold was not found.")

    batch = (
        await db.execute(
            select(Batch)
            .options(selectinload(Batch.trip))
            .where(Batch.id == batch_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
    ).scalar_one_or_none()
    if batch is None:
        raise NotFoundError("Seat hold was not found.")

    hold = (
        await db.execute(
            select(SeatHold)
            .where(SeatHold.id == hold_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
    ).scalar_one_or_none()
    if hold is None:
        raise NotFoundError("Seat hold was not found.")
    now = datetime.now(UTC)
    if hold.status != "ACTIVE" or _as_utc(hold.expires_at) <= now:
        raise ConflictError("Only active seat holds can be extended.")

    expires_utc = _validate_expires_at(new_expires_at, batch, now)
    previous_expires = _as_utc(hold.expires_at)
    hold.expires_at = expires_utc

    _record_audit(
        db,
        admin=admin,
        action="seat_hold.extended",
        resource_id=str(hold.id),
        details={
            "batch_id": str(batch.id),
            "previous_expires_at": previous_expires.isoformat() if previous_expires else None,
            "expires_at": expires_utc.isoformat(),
        },
    )
    await db.commit()
    await db.refresh(hold)
    return _to_response(hold, batch, now=now)


async def release_hold(
    db: AsyncSession,
    hold_id: uuid.UUID,
    *,
    admin: AdminUser,
    reason: str,
) -> SeatHoldResponse:
    """Release an ACTIVE hold and subtract its seats from blocked_seats."""
    batch_id = await db.scalar(select(SeatHold.batch_id).where(SeatHold.id == hold_id))
    if batch_id is None:
        raise NotFoundError("Seat hold was not found.")
    await ensure_batch_access(db, admin, batch_id, message="Seat hold was not found.")

    batch = (
        await db.execute(
            select(Batch)
            .options(selectinload(Batch.trip))
            .where(Batch.id == batch_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
    ).scalar_one_or_none()
    if batch is None:
        raise NotFoundError("Seat hold was not found.")

    hold = (
        await db.execute(
            select(SeatHold)
            .where(SeatHold.id == hold_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
    ).scalar_one_or_none()
    if hold is None:
        raise NotFoundError("Seat hold was not found.")
    if hold.status != "ACTIVE":
        raise ConflictError("Only active seat holds can be released.")

    now = datetime.now(UTC)
    batch.blocked_seats = max(0, batch.blocked_seats - hold.seats)
    if batch.status == "FULL" and batch.seats_left > 0:
        batch.status = "OPEN"
    hold.status = "RELEASED"
    hold.closed_at = now

    _record_audit(
        db,
        admin=admin,
        action="seat_hold.released",
        resource_id=str(hold.id),
        details={
            "batch_id": str(batch.id),
            "seats": hold.seats,
            "reason": reason,
        },
    )
    await db.commit()
    await db.refresh(hold)
    return _to_response(hold, batch, now=now)


async def expire_seat_holds(
    db: AsyncSession,
    *,
    now: datetime | None = None,
) -> int:
    """Expire ACTIVE holds past expires_at and release their seats. Deadlock-safe."""
    current_time = _as_utc(now) or datetime.now(UTC)
    candidates = (
        await db.execute(
            select(SeatHold.id, SeatHold.batch_id).where(
                SeatHold.status == "ACTIVE",
                SeatHold.expires_at <= current_time,
            )
        )
    ).all()
    if not candidates:
        return 0

    candidate_ids = [row.id for row in candidates]
    batch_ids = sorted({row.batch_id for row in candidates}, key=str)

    batches = (
        (
            await db.execute(
                select(Batch)
                .where(Batch.id.in_(batch_ids))
                .order_by(Batch.id.asc())
                .with_for_update()
                .execution_options(populate_existing=True)
            )
        )
        .scalars()
        .all()
    )
    batches_by_id = {b.id: b for b in batches}

    holds = (
        (
            await db.execute(
                select(SeatHold)
                .where(
                    SeatHold.id.in_(candidate_ids),
                    SeatHold.status == "ACTIVE",
                    SeatHold.expires_at <= current_time,
                )
                .order_by(SeatHold.id.asc())
                .with_for_update(skip_locked=True)
                .execution_options(populate_existing=True)
            )
        )
        .scalars()
        .all()
    )

    expired_count = 0
    for hold in holds:
        expires_utc = _as_utc(hold.expires_at)
        if hold.status != "ACTIVE" or expires_utc is None or expires_utc > current_time:
            continue
        batch = batches_by_id.get(hold.batch_id)
        if batch is not None:
            batch.blocked_seats = max(0, batch.blocked_seats - hold.seats)
            if batch.status == "FULL" and batch.seats_left > 0:
                batch.status = "OPEN"
        hold.status = "EXPIRED"
        hold.closed_at = current_time
        expired_count += 1

    await db.commit()
    return expired_count
