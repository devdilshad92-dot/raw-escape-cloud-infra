"""Staff time off management, availability board, and coordinator assignment warnings."""

import uuid
from collections import defaultdict
from datetime import date, timedelta

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.clock import today_ist
from app.core.exceptions import AppError, ConflictError, NotFoundError
from app.models import AdminRole, AdminUser, AuditLog, Batch, StaffTimeOff, Trip
from app.schemas.availability import (
    MAX_AHEAD_DAYS,
    MAX_RANGE_DAYS,
    MAX_TIME_OFF_DAYS,
    AvailabilityBoardResponse,
    CoordinatorDepartureItem,
    CoordinatorWarning,
    StaffAvailabilityRow,
    StaffTimeOffCreateRequest,
    StaffTimeOffManagerCreateRequest,
    StaffTimeOffResponse,
    StaffTimeOffUpdateRequest,
)


def _validate_date_window(start_date: date, end_date: date) -> None:
    if end_date < start_date:
        raise AppError("endDate must be on or after startDate.", status_code=422)
    if (end_date - start_date).days + 1 > MAX_TIME_OFF_DAYS:
        raise AppError(f"Time off cannot exceed {MAX_TIME_OFF_DAYS} days.", status_code=422)
    max_allowed = today_ist() + timedelta(days=MAX_AHEAD_DAYS)
    if start_date > max_allowed or end_date > max_allowed:
        raise AppError("Time off cannot be more than a year ahead.", status_code=422)


def _to_response(entry: StaffTimeOff, *, admin_name: str | None = None) -> StaffTimeOffResponse:
    return StaffTimeOffResponse(
        id=entry.id,
        admin_user_id=entry.admin_user_id,
        admin_name=admin_name,
        start_date=entry.start_date,
        end_date=entry.end_date,
        note=entry.note,
        created_by_admin_id=entry.created_by_admin_id,
        created_at=entry.created_at,
        updated_at=entry.updated_at,
    )


def _record_audit(
    db: AsyncSession,
    *,
    actor: AdminUser,
    action: str,
    entry: StaffTimeOff,
) -> None:
    db.add(
        AuditLog(
            actor_admin_id=actor.id,
            action=action,
            resource_type="staff_time_off",
            resource_id=str(entry.id),
            details={
                "admin_user_id": str(entry.admin_user_id),
                "start_date": entry.start_date.isoformat(),
                "end_date": entry.end_date.isoformat(),
            },
        )
    )


async def _lock_staff_member(db: AsyncSession, admin_user_id: uuid.UUID) -> None:
    """Serialise time-off changes per person so parallel saves cannot overlap."""
    await db.execute(
        select(AdminUser.id).where(AdminUser.id == admin_user_id).with_for_update()
    )


async def _ensure_no_overlap(
    db: AsyncSession,
    *,
    admin_user_id: uuid.UUID,
    start_date: date,
    end_date: date,
    exclude_id: uuid.UUID | None = None,
) -> None:
    stmt = select(StaffTimeOff).where(
        StaffTimeOff.admin_user_id == admin_user_id,
        StaffTimeOff.start_date <= end_date,
        StaffTimeOff.end_date >= start_date,
    )
    if exclude_id is not None:
        stmt = stmt.where(StaffTimeOff.id != exclude_id)
    existing = (await db.execute(stmt.limit(1))).scalar_one_or_none()
    if existing is not None:
        raise ConflictError(
            f"Time off overlaps an existing entry ({existing.start_date:%d %b} – "
            f"{existing.end_date:%d %b})."
        )


async def list_my_time_off(
    db: AsyncSession,
    *,
    admin: AdminUser,
    from_date: date | None = None,
    to_date: date | None = None,
) -> list[StaffTimeOffResponse]:
    stmt = select(StaffTimeOff).where(StaffTimeOff.admin_user_id == admin.id)
    if from_date is not None:
        stmt = stmt.where(StaffTimeOff.end_date >= from_date)
    if to_date is not None:
        stmt = stmt.where(StaffTimeOff.start_date <= to_date)
    stmt = stmt.order_by(StaffTimeOff.start_date.asc(), StaffTimeOff.created_at.asc())
    rows = (await db.execute(stmt)).scalars().all()
    return [_to_response(row, admin_name=admin.full_name) for row in rows]


async def create_time_off(
    db: AsyncSession,
    *,
    target_admin_id: uuid.UUID,
    payload: StaffTimeOffCreateRequest,
    actor: AdminUser,
) -> StaffTimeOffResponse:
    _validate_date_window(payload.start_date, payload.end_date)
    target = await db.get(AdminUser, target_admin_id)
    if target is None or not target.is_active:
        raise NotFoundError("Staff member was not found or is suspended.")
    await _lock_staff_member(db, target.id)
    await _ensure_no_overlap(
        db,
        admin_user_id=target.id,
        start_date=payload.start_date,
        end_date=payload.end_date,
    )
    entry = StaffTimeOff(
        admin_user_id=target.id,
        start_date=payload.start_date,
        end_date=payload.end_date,
        note=payload.note,
        created_by_admin_id=actor.id,
    )
    db.add(entry)
    try:
        await db.flush()
    except IntegrityError as exc:
        await db.rollback()
        raise ConflictError("Could not save time off entry.") from exc
    _record_audit(db, actor=actor, action="availability.time_off_created", entry=entry)
    await db.commit()
    await db.refresh(entry)
    return _to_response(entry, admin_name=target.full_name)


async def create_manager_time_off(
    db: AsyncSession,
    payload: StaffTimeOffManagerCreateRequest,
    *,
    actor: AdminUser,
) -> StaffTimeOffResponse:
    return await create_time_off(
        db,
        target_admin_id=payload.admin_user_id,
        payload=payload,
        actor=actor,
    )


async def update_my_time_off(
    db: AsyncSession,
    entry_id: uuid.UUID,
    payload: StaffTimeOffUpdateRequest,
    *,
    admin: AdminUser,
) -> StaffTimeOffResponse:
    await _lock_staff_member(db, admin.id)
    entry = (
        await db.execute(
            select(StaffTimeOff)
            .where(StaffTimeOff.id == entry_id, StaffTimeOff.admin_user_id == admin.id)
            .with_for_update()
        )
    ).scalar_one_or_none()
    if entry is None:
        raise NotFoundError("Time off entry was not found.")
    fields = payload.model_fields_set
    next_start = (
        payload.start_date
        if "start_date" in fields and payload.start_date
        else entry.start_date
    )
    next_end = payload.end_date if "end_date" in fields and payload.end_date else entry.end_date
    _validate_date_window(next_start, next_end)
    await _ensure_no_overlap(
        db,
        admin_user_id=entry.admin_user_id,
        start_date=next_start,
        end_date=next_end,
        exclude_id=entry.id,
    )
    entry.start_date = next_start
    entry.end_date = next_end
    if "note" in fields:
        entry.note = payload.note
    _record_audit(db, actor=admin, action="availability.time_off_updated", entry=entry)
    await db.commit()
    await db.refresh(entry)
    return _to_response(entry, admin_name=admin.full_name)


async def delete_time_off(
    db: AsyncSession,
    entry_id: uuid.UUID,
    *,
    actor: AdminUser,
    only_own: bool,
) -> None:
    stmt = select(StaffTimeOff).where(StaffTimeOff.id == entry_id).with_for_update()
    if only_own:
        stmt = stmt.where(StaffTimeOff.admin_user_id == actor.id)
    entry = (await db.execute(stmt)).scalar_one_or_none()
    if entry is None:
        raise NotFoundError("Time off entry was not found.")
    _record_audit(db, actor=actor, action="availability.time_off_deleted", entry=entry)
    await db.delete(entry)
    await db.commit()


async def get_availability_board(
    db: AsyncSession,
    *,
    from_date: date | None = None,
    to_date: date | None = None,
) -> AvailabilityBoardResponse:
    start = from_date or today_ist()
    end = to_date or (start + timedelta(days=13))
    if end < start:
        raise AppError("to date must be on or after from date.", status_code=422)
    if (end - start).days + 1 > MAX_RANGE_DAYS:
        raise AppError(f"Date range cannot exceed {MAX_RANGE_DAYS} days.", status_code=422)

    staff_rows = (
        await db.execute(
            select(AdminUser.id, AdminUser.full_name, AdminRole.slug)
            .join(AdminRole, AdminUser.role_id == AdminRole.id)
            .where(AdminUser.is_active.is_(True))
            .order_by(AdminUser.full_name.asc())
        )
    ).all()
    staff_ids = [uid for uid, _, _ in staff_rows]
    names_by_id = {uid: name for uid, name, _ in staff_rows}

    time_off_by_admin: dict[uuid.UUID, list[StaffTimeOffResponse]] = defaultdict(list)
    departures_by_admin: dict[uuid.UUID, list[CoordinatorDepartureItem]] = defaultdict(list)
    if staff_ids:
        leave_rows = (
            await db.execute(
                select(StaffTimeOff)
                .where(
                    StaffTimeOff.admin_user_id.in_(staff_ids),
                    StaffTimeOff.start_date <= end,
                    StaffTimeOff.end_date >= start,
                )
                .order_by(StaffTimeOff.start_date.asc(), StaffTimeOff.created_at.asc())
            )
        ).scalars()
        for row in leave_rows:
            time_off_by_admin[row.admin_user_id].append(
                _to_response(row, admin_name=names_by_id.get(row.admin_user_id))
            )

        batch_rows = (
            await db.execute(
                select(Batch, Trip.title)
                .join(Trip, Trip.id == Batch.trip_id)
                .where(
                    Batch.coordinator_admin_id.in_(staff_ids),
                    Batch.status != "CANCELLED",
                    Batch.start_date <= end,
                    Batch.end_date >= start,
                )
                .order_by(Batch.start_date.asc(), Batch.batch_code.asc())
            )
        ).all()
        for batch, trip_title in batch_rows:
            if batch.coordinator_admin_id is None:
                continue
            departures_by_admin[batch.coordinator_admin_id].append(
                CoordinatorDepartureItem(
                    batch_id=batch.id,
                    batch_code=batch.batch_code,
                    trip_title=trip_title,
                    start_date=batch.start_date,
                    end_date=batch.end_date,
                    status=batch.status,
                )
            )

    return AvailabilityBoardResponse(
        from_date=start,
        to_date=end,
        staff=[
            StaffAvailabilityRow(
                admin_user_id=uid,
                full_name=name,
                role=str(slug),
                time_off=time_off_by_admin.get(uid, []),
                departures=departures_by_admin.get(uid, []),
            )
            for uid, name, slug in staff_rows
        ],
    )


async def get_coordinator_warnings(
    db: AsyncSession,
    *,
    batch: Batch,
    coordinator: AdminUser,
) -> list[CoordinatorWarning]:
    """Return typed overlap and time-off warnings without blocking assignment."""
    warnings: list[CoordinatorWarning] = []

    overlaps = (
        await db.execute(
            select(Batch.id, Batch.batch_code, Batch.start_date, Batch.end_date, Trip.title)
            .join(Trip, Batch.trip_id == Trip.id)
            .where(
                Batch.coordinator_admin_id == coordinator.id,
                Batch.id != batch.id,
                Batch.status != "CANCELLED",
                Batch.start_date <= batch.end_date,
                Batch.end_date >= batch.start_date,
            )
            .order_by(Batch.start_date.asc())
        )
    ).all()
    for other_id, code, start, end, title in overlaps:
        warnings.append(
            CoordinatorWarning(
                kind="overlap_batch",
                message=(
                    f"{coordinator.full_name} already runs {title} · {code} "
                    f"({start:%d %b} – {end:%d %b}), which overlaps these dates."
                ),
                start_date=start,
                end_date=end,
                other_batch_id=other_id,
                other_batch_code=code,
                other_trip_title=title,
            )
        )

    leaves = (
        await db.execute(
            select(StaffTimeOff)
            .where(
                StaffTimeOff.admin_user_id == coordinator.id,
                StaffTimeOff.start_date <= batch.end_date,
                StaffTimeOff.end_date >= batch.start_date,
            )
            .order_by(StaffTimeOff.start_date.asc())
        )
    ).scalars().all()
    for leave in leaves:
        warnings.append(
            CoordinatorWarning(
                kind="time_off",
                message=(
                    f"{coordinator.full_name} has time off marked "
                    f"({leave.start_date:%d %b} – {leave.end_date:%d %b}) during these dates."
                ),
                start_date=leave.start_date,
                end_date=leave.end_date,
                time_off_id=leave.id,
            )
        )

    return warnings


async def check_coordinator_warnings(
    db: AsyncSession,
    *,
    batch_id: uuid.UUID,
    coordinator_id: uuid.UUID,
) -> list[CoordinatorWarning]:
    batch = await db.get(Batch, batch_id)
    if batch is None:
        raise NotFoundError("Batch was not found.")
    coordinator = await db.get(AdminUser, coordinator_id)
    if coordinator is None or not coordinator.is_active:
        raise NotFoundError("Coordinator was not found or is suspended.")
    return await get_coordinator_warnings(db, batch=batch, coordinator=coordinator)
