"""Field operations service: vehicles, rooms, bulk assignments, incidents, and check-in scan."""

import uuid
from collections import Counter
from datetime import UTC, datetime, timedelta
from typing import Any
from urllib.parse import urlparse

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.exceptions import AppError, ConflictError, NotFoundError
from app.models import (
    AdminRole,
    AdminRoleSlug,
    AdminUser,
    AuditLog,
    Batch,
    BatchRoom,
    BatchVehicle,
    Booking,
    IncidentReport,
    IncidentStatus,
    Traveler,
    Vendor,
)
from app.schemas.departures import DepartureBookingRow, DepartureTravelerRow
from app.schemas.field_ops import (
    BatchRoomCreateRequest,
    BatchRoomResponse,
    BatchRoomUpdateRequest,
    BatchVehicleCreateRequest,
    BatchVehicleResponse,
    BatchVehicleUpdateRequest,
    BulkAssignmentsRequest,
    BulkAssignmentsResponse,
    IncidentCreateRequest,
    IncidentReportResponse,
    IncidentResolveRequest,
    TravelerAssignmentResponse,
)
from app.services.batch_access import ensure_batch_access
from app.services.booking_exports import _gear_summary
from app.services.departures import ACTIVE_BOOKING_STATUSES, booking_details_missing
from app.services.notifications import load_muted_kinds, notify

_ALERT_SEVERITIES: frozenset[str] = frozenset({"HIGH", "CRITICAL"})
CLOCK_SKEW = timedelta(minutes=5)
_SCAN_NOT_FOUND = "No active booking found for this code on this departure."


def _record_audit(
    db: AsyncSession,
    *,
    admin: AdminUser,
    action: str,
    resource_type: str,
    resource_id: str | None = None,
    details: dict[str, Any] | None = None,
) -> None:
    db.add(
        AuditLog(
            actor_admin_id=admin.id,
            action=action,
            resource_type=resource_type,
            resource_id=resource_id,
            details=details or {},
        )
    )


async def _get_batch_or_404(
    db: AsyncSession, batch_id: uuid.UUID, *, for_update: bool = False
) -> Batch:
    stmt = select(Batch).where(Batch.id == batch_id)
    if for_update:
        stmt = stmt.with_for_update()
    batch = (await db.execute(stmt)).scalar_one_or_none()
    if batch is None:
        raise NotFoundError("Departure was not found.")
    return batch


async def _vehicle_counts_for_batch(
    db: AsyncSession, batch_id: uuid.UUID
) -> Counter[uuid.UUID]:
    rows = (
        await db.execute(
            select(Traveler.vehicle_id)
            .join(Booking, Booking.id == Traveler.booking_id)
            .where(
                Booking.batch_id == batch_id,
                Booking.status.in_(ACTIVE_BOOKING_STATUSES),
                Traveler.vehicle_id.is_not(None),
            )
        )
    ).scalars()
    return Counter(vid for vid in rows if vid is not None)


async def _room_counts_for_batch(
    db: AsyncSession, batch_id: uuid.UUID
) -> Counter[uuid.UUID]:
    rows = (
        await db.execute(
            select(Traveler.room_id)
            .join(Booking, Booking.id == Traveler.booking_id)
            .where(
                Booking.batch_id == batch_id,
                Booking.status.in_(ACTIVE_BOOKING_STATUSES),
                Traveler.room_id.is_not(None),
            )
        )
    ).scalars()
    return Counter(rid for rid in rows if rid is not None)


def _to_vehicle_response(
    vehicle: BatchVehicle, assigned_count: int = 0
) -> BatchVehicleResponse:
    return BatchVehicleResponse(
        id=vehicle.id,
        batch_id=vehicle.batch_id,
        vendor_id=vehicle.vendor_id,
        label=vehicle.label,
        registration=vehicle.registration,
        driver_name=vehicle.driver_name,
        driver_phone=vehicle.driver_phone,
        capacity=vehicle.capacity,
        sort_order=vehicle.sort_order,
        assigned_count=assigned_count,
    )


def _to_room_response(room: BatchRoom, assigned_count: int = 0) -> BatchRoomResponse:
    return BatchRoomResponse(
        id=room.id,
        batch_id=room.batch_id,
        label=room.label,
        capacity=room.capacity,
        notes=room.notes,
        assigned_count=assigned_count,
    )


async def list_batch_vehicles(
    db: AsyncSession, batch_id: uuid.UUID, *, admin: AdminUser
) -> list[BatchVehicleResponse]:
    await ensure_batch_access(db, admin, batch_id, message="Departure was not found.")
    await _get_batch_or_404(db, batch_id)
    vehicles = list(
        (
            await db.execute(
                select(BatchVehicle)
                .where(BatchVehicle.batch_id == batch_id)
                .order_by(BatchVehicle.sort_order.asc(), BatchVehicle.created_at.asc())
            )
        ).scalars()
    )
    counts = await _vehicle_counts_for_batch(db, batch_id)
    return [_to_vehicle_response(v, counts.get(v.id, 0)) for v in vehicles]


async def create_batch_vehicle(
    db: AsyncSession,
    batch_id: uuid.UUID,
    payload: BatchVehicleCreateRequest,
    *,
    admin: AdminUser,
) -> BatchVehicleResponse:
    await ensure_batch_access(db, admin, batch_id, message="Departure was not found.")
    await _get_batch_or_404(db, batch_id)
    if payload.vendor_id is not None:
        vendor = await db.get(Vendor, payload.vendor_id)
        if vendor is None:
            raise NotFoundError("Vendor was not found.")
    vehicle = BatchVehicle(batch_id=batch_id, **payload.model_dump())
    db.add(vehicle)
    await db.flush()
    _record_audit(
        db,
        admin=admin,
        action="field_ops.vehicle_created",
        resource_type="batch_vehicle",
        resource_id=str(vehicle.id),
        details={"batch_id": str(batch_id)},
    )
    await db.commit()
    await db.refresh(vehicle)
    return _to_vehicle_response(vehicle, 0)


async def update_batch_vehicle(
    db: AsyncSession,
    batch_id: uuid.UUID,
    vehicle_id: uuid.UUID,
    payload: BatchVehicleUpdateRequest,
    *,
    admin: AdminUser,
) -> BatchVehicleResponse:
    await ensure_batch_access(db, admin, batch_id, message="Departure was not found.")
    await _get_batch_or_404(db, batch_id, for_update=True)
    vehicle = (
        await db.execute(
            select(BatchVehicle).where(
                BatchVehicle.id == vehicle_id, BatchVehicle.batch_id == batch_id
            )
        )
    ).scalar_one_or_none()
    if vehicle is None:
        raise NotFoundError("Vehicle was not found.")
    updates = payload.model_dump(exclude_unset=True)
    if "vendor_id" in updates and updates["vendor_id"] is not None:
        vendor = await db.get(Vendor, updates["vendor_id"])
        if vendor is None:
            raise NotFoundError("Vendor was not found.")
    counts = await _vehicle_counts_for_batch(db, batch_id)
    current_assigned = counts.get(vehicle.id, 0)
    if (
        "capacity" in updates
        and updates["capacity"] is not None
        and updates["capacity"] < current_assigned
    ):
        raise ConflictError(
            f"Cannot reduce capacity below {current_assigned} assigned traveller(s)."
        )
    for field_name, value in updates.items():
        setattr(vehicle, field_name, value)
    _record_audit(
        db,
        admin=admin,
        action="field_ops.vehicle_updated",
        resource_type="batch_vehicle",
        resource_id=str(vehicle.id),
        details={"batch_id": str(batch_id), "fields": sorted(updates.keys())},
    )
    await db.commit()
    await db.refresh(vehicle)
    return _to_vehicle_response(vehicle, current_assigned)


async def delete_batch_vehicle(
    db: AsyncSession,
    batch_id: uuid.UUID,
    vehicle_id: uuid.UUID,
    *,
    admin: AdminUser,
) -> None:
    await ensure_batch_access(db, admin, batch_id, message="Departure was not found.")
    await _get_batch_or_404(db, batch_id, for_update=True)
    vehicle = (
        await db.execute(
            select(BatchVehicle).where(
                BatchVehicle.id == vehicle_id, BatchVehicle.batch_id == batch_id
            )
        )
    ).scalar_one_or_none()
    if vehicle is None:
        raise NotFoundError("Vehicle was not found.")
    await db.delete(vehicle)
    _record_audit(
        db,
        admin=admin,
        action="field_ops.vehicle_deleted",
        resource_type="batch_vehicle",
        resource_id=str(vehicle_id),
        details={"batch_id": str(batch_id)},
    )
    await db.commit()


async def list_batch_rooms(
    db: AsyncSession, batch_id: uuid.UUID, *, admin: AdminUser
) -> list[BatchRoomResponse]:
    await ensure_batch_access(db, admin, batch_id, message="Departure was not found.")
    await _get_batch_or_404(db, batch_id)
    rooms = list(
        (
            await db.execute(
                select(BatchRoom)
                .where(BatchRoom.batch_id == batch_id)
                .order_by(BatchRoom.label.asc(), BatchRoom.created_at.asc())
            )
        ).scalars()
    )
    counts = await _room_counts_for_batch(db, batch_id)
    return [_to_room_response(r, counts.get(r.id, 0)) for r in rooms]


async def create_batch_room(
    db: AsyncSession,
    batch_id: uuid.UUID,
    payload: BatchRoomCreateRequest,
    *,
    admin: AdminUser,
) -> BatchRoomResponse:
    await ensure_batch_access(db, admin, batch_id, message="Departure was not found.")
    await _get_batch_or_404(db, batch_id)
    room = BatchRoom(batch_id=batch_id, **payload.model_dump())
    db.add(room)
    await db.flush()
    _record_audit(
        db,
        admin=admin,
        action="field_ops.room_created",
        resource_type="batch_room",
        resource_id=str(room.id),
        details={"batch_id": str(batch_id)},
    )
    await db.commit()
    await db.refresh(room)
    return _to_room_response(room, 0)


async def update_batch_room(
    db: AsyncSession,
    batch_id: uuid.UUID,
    room_id: uuid.UUID,
    payload: BatchRoomUpdateRequest,
    *,
    admin: AdminUser,
) -> BatchRoomResponse:
    await ensure_batch_access(db, admin, batch_id, message="Departure was not found.")
    await _get_batch_or_404(db, batch_id, for_update=True)
    room = (
        await db.execute(
            select(BatchRoom).where(BatchRoom.id == room_id, BatchRoom.batch_id == batch_id)
        )
    ).scalar_one_or_none()
    if room is None:
        raise NotFoundError("Room was not found.")
    updates = payload.model_dump(exclude_unset=True)
    counts = await _room_counts_for_batch(db, batch_id)
    current_assigned = counts.get(room.id, 0)
    if (
        "capacity" in updates
        and updates["capacity"] is not None
        and updates["capacity"] < current_assigned
    ):
        raise ConflictError(
            f"Cannot reduce capacity below {current_assigned} assigned traveller(s)."
        )
    for field_name, value in updates.items():
        setattr(room, field_name, value)
    _record_audit(
        db,
        admin=admin,
        action="field_ops.room_updated",
        resource_type="batch_room",
        resource_id=str(room.id),
        details={"batch_id": str(batch_id), "fields": sorted(updates.keys())},
    )
    await db.commit()
    await db.refresh(room)
    return _to_room_response(room, current_assigned)


async def delete_batch_room(
    db: AsyncSession,
    batch_id: uuid.UUID,
    room_id: uuid.UUID,
    *,
    admin: AdminUser,
) -> None:
    await ensure_batch_access(db, admin, batch_id, message="Departure was not found.")
    await _get_batch_or_404(db, batch_id, for_update=True)
    room = (
        await db.execute(
            select(BatchRoom).where(BatchRoom.id == room_id, BatchRoom.batch_id == batch_id)
        )
    ).scalar_one_or_none()
    if room is None:
        raise NotFoundError("Room was not found.")
    await db.delete(room)
    _record_audit(
        db,
        admin=admin,
        action="field_ops.room_deleted",
        resource_type="batch_room",
        resource_id=str(room_id),
        details={"batch_id": str(batch_id)},
    )
    await db.commit()


async def update_bulk_assignments(
    db: AsyncSession,
    batch_id: uuid.UUID,
    payload: BulkAssignmentsRequest,
    *,
    admin: AdminUser,
) -> BulkAssignmentsResponse:
    """Bulk-assign travelers on a departure to vehicles/rooms under batch row lock."""
    await ensure_batch_access(db, admin, batch_id, message="Departure was not found.")
    await _get_batch_or_404(db, batch_id, for_update=True)

    batch_travelers = list(
        (
            await db.execute(
                select(Traveler)
                .join(Booking, Booking.id == Traveler.booking_id)
                .where(
                    Booking.batch_id == batch_id,
                    # Cancelled or refunding travellers never hold a seat or a bed.
                    Booking.status.in_(ACTIVE_BOOKING_STATUSES),
                    Traveler.cancelled_at.is_(None),
                )
                # Lock only the travellers: a traveller swapped or cancelled meanwhile drops
                # out here instead of getting a seat or bed back. Bookings stay unlocked so
                # this batch-first path cannot deadlock with booking-first cancellations.
                .with_for_update(of=Traveler)
                .execution_options(populate_existing=True)
            )
        ).scalars()
    )
    travelers_by_id = {t.id: t for t in batch_travelers}

    vehicles = list(
        (await db.execute(select(BatchVehicle).where(BatchVehicle.batch_id == batch_id))).scalars()
    )
    vehicles_by_id = {v.id: v for v in vehicles}

    rooms = list(
        (await db.execute(select(BatchRoom).where(BatchRoom.batch_id == batch_id))).scalars()
    )
    rooms_by_id = {r.id: r for r in rooms}

    for item in payload.assignments:
        if item.traveler_id not in travelers_by_id:
            raise AppError(
                "One or more travellers do not belong to this departure.",
                status_code=422,
                code="invalid_assignment",
            )
        if (
            "vehicle_id" in item.model_fields_set
            and item.vehicle_id is not None
            and item.vehicle_id not in vehicles_by_id
        ):
            raise AppError(
                "One or more vehicles do not belong to this departure.",
                status_code=422,
                code="invalid_assignment",
            )
        if (
            "room_id" in item.model_fields_set
            and item.room_id is not None
            and item.room_id not in rooms_by_id
        ):
            raise AppError(
                "One or more rooms do not belong to this departure.",
                status_code=422,
                code="invalid_assignment",
            )

    next_vehicle: dict[uuid.UUID, uuid.UUID | None] = {t.id: t.vehicle_id for t in batch_travelers}
    next_room: dict[uuid.UUID, uuid.UUID | None] = {t.id: t.room_id for t in batch_travelers}
    for item in payload.assignments:
        if "vehicle_id" in item.model_fields_set:
            next_vehicle[item.traveler_id] = item.vehicle_id
        if "room_id" in item.model_fields_set:
            next_room[item.traveler_id] = item.room_id

    vehicle_counts = Counter(vid for vid in next_vehicle.values() if vid is not None)
    for vehicle_id, count in vehicle_counts.items():
        vehicle = vehicles_by_id.get(vehicle_id)
        if vehicle is not None and vehicle.capacity is not None and count > vehicle.capacity:
            raise ConflictError(
                f"Vehicle '{vehicle.label}' exceeds its capacity of {vehicle.capacity}."
            )

    room_counts = Counter(rid for rid in next_room.values() if rid is not None)
    for room_id, count in room_counts.items():
        room = rooms_by_id.get(room_id)
        if room is not None and count > room.capacity:
            raise ConflictError(f"Room '{room.label}' exceeds its capacity of {room.capacity}.")

    for item in payload.assignments:
        traveler = travelers_by_id[item.traveler_id]
        if "vehicle_id" in item.model_fields_set:
            traveler.vehicle_id = item.vehicle_id
        if "room_id" in item.model_fields_set:
            traveler.room_id = item.room_id

    _record_audit(
        db,
        admin=admin,
        action="field_ops.assignments_updated",
        resource_type="batch",
        resource_id=str(batch_id),
        details={"count": len(payload.assignments)},
    )
    await db.commit()
    return BulkAssignmentsResponse(
        assignments=[
            TravelerAssignmentResponse(
                traveler_id=t.id,
                vehicle_id=t.vehicle_id,
                room_id=t.room_id,
            )
            for t in batch_travelers
        ]
    )


async def _load_admin_names(
    db: AsyncSession, admin_ids: set[uuid.UUID]
) -> dict[uuid.UUID, str]:
    if not admin_ids:
        return {}
    rows = (
        await db.execute(
            select(AdminUser.id, AdminUser.full_name).where(AdminUser.id.in_(admin_ids))
        )
    ).all()
    return {aid: name for aid, name in rows}


def _to_incident_response(
    incident: IncidentReport, names: dict[uuid.UUID, str]
) -> IncidentReportResponse:
    return IncidentReportResponse(
        id=incident.id,
        batch_id=incident.batch_id,
        booking_id=incident.booking_id,
        severity=incident.severity,  # type: ignore[arg-type]
        category=incident.category,  # type: ignore[arg-type]
        occurred_at=incident.occurred_at,
        summary=incident.summary,
        details=incident.details,
        action_taken=incident.action_taken,
        status=incident.status,  # type: ignore[arg-type]
        reported_by=incident.reported_by,
        reported_by_name=names.get(incident.reported_by) if incident.reported_by else None,
        resolved_by=incident.resolved_by,
        resolved_by_name=names.get(incident.resolved_by) if incident.resolved_by else None,
        resolved_at=incident.resolved_at,
        created_at=incident.created_at,
        updated_at=incident.updated_at,
    )


async def list_incidents(
    db: AsyncSession, batch_id: uuid.UUID, *, admin: AdminUser
) -> list[IncidentReportResponse]:
    await ensure_batch_access(db, admin, batch_id, message="Departure was not found.")
    await _get_batch_or_404(db, batch_id)
    rows = list(
        (
            await db.execute(
                select(IncidentReport)
                .where(IncidentReport.batch_id == batch_id)
                .order_by(IncidentReport.occurred_at.desc(), IncidentReport.created_at.desc())
            )
        ).scalars()
    )
    admin_ids: set[uuid.UUID] = set()
    for row in rows:
        if row.reported_by is not None:
            admin_ids.add(row.reported_by)
        if row.resolved_by is not None:
            admin_ids.add(row.resolved_by)
    names = await _load_admin_names(db, admin_ids)
    return [_to_incident_response(row, names) for row in rows]


async def create_incident(
    db: AsyncSession,
    batch_id: uuid.UUID,
    payload: IncidentCreateRequest,
    *,
    admin: AdminUser,
) -> IncidentReportResponse:
    await ensure_batch_access(db, admin, batch_id, message="Departure was not found.")
    batch = await _get_batch_or_404(db, batch_id)
    if payload.booking_id is not None:
        booking_batch_id = await db.scalar(
            select(Booking.batch_id).where(Booking.id == payload.booking_id)
        )
        if booking_batch_id != batch_id:
            raise AppError(
                "Booking does not belong to this departure.",
                status_code=422,
                code="invalid_booking",
            )
    occurred_at = payload.occurred_at
    if occurred_at.tzinfo is None:
        occurred_at = occurred_at.replace(tzinfo=UTC)
    if occurred_at > datetime.now(UTC) + CLOCK_SKEW:
        raise AppError(
            "The incident time cannot be in the future.",
            status_code=422,
            code="validation_error",
        )

    incident = IncidentReport(
        batch_id=batch_id,
        booking_id=payload.booking_id,
        severity=payload.severity,
        category=payload.category,
        occurred_at=occurred_at,
        summary=payload.summary,
        details=payload.details,
        action_taken=payload.action_taken,
        status=IncidentStatus.OPEN.value,
        reported_by=admin.id,
    )
    db.add(incident)
    await db.flush()

    if incident.severity in _ALERT_SEVERITIES:
        recipient_ids = list(
            (
                await db.execute(
                    select(AdminUser.id)
                    .join(AdminRole, AdminRole.id == AdminUser.role_id)
                    .where(
                        AdminUser.is_active.is_(True),
                        AdminRole.slug.in_(
                            (
                                AdminRoleSlug.OPERATIONS_MANAGER.value,
                                AdminRoleSlug.SUPER_ADMIN.value,
                            )
                        ),
                    )
                )
            ).scalars()
        )
        muted_by_admin = await load_muted_kinds(db, recipient_ids)
        # Title holds batch code and severity only (never incident details).
        title = f"{batch.batch_code}: {incident.severity} incident reported"
        for recipient_id in recipient_ids:
            notify(
                db,
                recipient_id,
                "incident.reported",
                title,
                "departures",
                batch_id=batch.id,
                actor_admin_id=admin.id,
                muted_by_admin=muted_by_admin,
            )

    _record_audit(
        db,
        admin=admin,
        action="field_ops.incident_created",
        resource_type="incident_report",
        resource_id=str(incident.id),
        details={
            "batch_id": str(batch_id),
            "severity": incident.severity,
            "category": incident.category,
            "status": incident.status,
        },
    )
    await db.commit()
    await db.refresh(incident)
    names = await _load_admin_names(db, {admin.id})
    return _to_incident_response(incident, names)


async def resolve_incident(
    db: AsyncSession,
    batch_id: uuid.UUID,
    incident_id: uuid.UUID,
    payload: IncidentResolveRequest,
    *,
    admin: AdminUser,
) -> IncidentReportResponse:
    incident = (
        await db.execute(
            select(IncidentReport)
            .where(IncidentReport.id == incident_id, IncidentReport.batch_id == batch_id)
            .with_for_update()
        )
    ).scalar_one_or_none()
    if incident is None:
        raise NotFoundError("Incident report was not found.")
    if incident.status == IncidentStatus.RESOLVED.value:
        raise ConflictError("Incident report is already resolved.")

    incident.status = IncidentStatus.RESOLVED.value
    incident.resolved_by = admin.id
    incident.resolved_at = datetime.now(UTC)
    if payload.action_taken is not None:
        incident.action_taken = payload.action_taken

    _record_audit(
        db,
        admin=admin,
        action="field_ops.incident_resolved",
        resource_type="incident_report",
        resource_id=str(incident.id),
        details={
            "batch_id": str(batch_id),
            "severity": incident.severity,
            "category": incident.category,
            "status": incident.status,
        },
    )
    await db.commit()
    await db.refresh(incident)
    admin_ids = {admin.id}
    if incident.reported_by is not None:
        admin_ids.add(incident.reported_by)
    names = await _load_admin_names(db, admin_ids)
    return _to_incident_response(incident, names)


def _extract_reference(raw_code: str) -> str:
    """Extract a booking public reference from either a bare code or a booking-pass URL."""
    cleaned = raw_code.strip()
    if "://" in cleaned or "/" in cleaned:
        try:
            path = urlparse(cleaned).path
        except ValueError:
            return ""
        segments = [seg.strip() for seg in path.split("/") if seg.strip()]
        for idx, segment in enumerate(segments):
            if segment.lower() in {"booking", "bookings"} and idx + 1 < len(segments):
                return segments[idx + 1].upper()
        if segments:
            return segments[-1].upper()
    return cleaned.upper()


async def scan_checkin_code(
    db: AsyncSession,
    batch_id: uuid.UUID,
    raw_code: str,
    *,
    admin: AdminUser,
) -> DepartureBookingRow:
    """Look up an active booking on this batch by scanned code or URL without checking in."""
    await ensure_batch_access(db, admin, batch_id, message="Departure was not found.")
    reference = _extract_reference(raw_code)
    if not reference:
        raise NotFoundError(_SCAN_NOT_FOUND)

    booking = (
        await db.execute(
            select(Booking)
            .options(selectinload(Booking.travelers), selectinload(Booking.batch))
            .where(
                Booking.batch_id == batch_id,
                Booking.public_reference == reference,
                Booking.status.in_(ACTIVE_BOOKING_STATUSES),
            )
        )
    ).scalar_one_or_none()
    if booking is None:
        raise NotFoundError(_SCAN_NOT_FOUND)

    raw_pickup = booking.package_pickup_location or booking.pickup_point
    return DepartureBookingRow(
        id=booking.id,
        public_reference=booking.public_reference,
        status=booking.status,
        lead_name=booking.lead_name,
        lead_phone=booking.lead_phone,
        seat_count=booking.seat_count,
        balance_due_inr=booking.balance_due_inr,
        pickup_point=raw_pickup,
        forest_permit_taken=booking.forest_permit_taken,
        checked_in_at=booking.checked_in_at,
        gear_summary=_gear_summary(booking),
        details_missing=booking_details_missing(booking),
        pass_access_token=booking.pass_access_token,
        travelers=[
            DepartureTravelerRow(
                id=t.id,
                full_name=t.full_name,
                age=t.age,
                phone=t.phone,
                checked_in_at=t.checked_in_at,
                no_show_at=t.no_show_at,
                forest_permit_taken=t.forest_permit_taken,
                emergency_contact_name=t.emergency_contact_name,
                emergency_contact_phone=t.emergency_contact_phone,
                emergency_contact_relationship=t.emergency_contact_relationship,
                waiver_signed=t.waiver_signed(booking.batch.start_date),
                vehicle_id=t.vehicle_id,
                room_id=t.room_id,
            )
            for t in booking.travelers
        ],
    )
