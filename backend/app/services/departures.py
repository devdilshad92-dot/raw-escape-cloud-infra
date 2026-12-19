"""Departure readiness evaluation, operations details, checklists, and operations settings."""

import uuid
from collections import defaultdict
from collections.abc import Sequence
from dataclasses import dataclass, field
from datetime import datetime
from typing import Any, Literal

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.clock import today_ist
from app.core.exceptions import ForbiddenError, NotFoundError
from app.core.permissions import has_capability
from app.models import (
    AdminRoleSlug,
    AdminUser,
    AuditLog,
    Batch,
    BatchChecklistTick,
    BatchOperations,
    BatchRoom,
    BatchVehicle,
    Booking,
    BookingStatus,
    IncidentReport,
    IncidentStatus,
    SiteSettings,
    StaffCapability,
    Trip,
    WaiverStatus,
    WaiverVersion,
)
from app.models.batch import is_batch_booking_closed
from app.schemas.admin_cms import AdminBatchPnlRow
from app.schemas.departures import (
    BatchOperationsUpdateRequest,
    ChecklistTickRequest,
    DepartureBookingRow,
    DepartureDetailResponse,
    DepartureOperationsResponse,
    DeparturePickupGroup,
    DepartureSummaryResponse,
    DepartureTravelerRow,
    OperationsConfig,
    ReadinessCheckResponse,
    resolve_operations_config,
)
from app.schemas.field_ops import (
    BatchRoomResponse,
    BatchVehicleResponse,
    TravelerAssignmentResponse,
)
from app.services.batch_access import ensure_batch_access, is_batch_scoped
from app.services.booking_exports import _gear_summary
from app.services.finance import _batch_pnl_rows

ACTIVE_BOOKING_STATUSES: frozenset[str] = frozenset(
    {
        BookingStatus.CONFIRMED.value,
        BookingStatus.COMPLETED.value,
        BookingStatus.PARTIALLY_REFUNDED.value,
    }
)
_ROSTER_BOOKING_STATUSES: frozenset[str] = ACTIVE_BOOKING_STATUSES | {
    BookingStatus.REFUND_PENDING.value
}
_PICKUP_UNSET = "Pickup not set"
_OPS_EDITABLE_FIELDS = (
    "vehicle_type",
    "vehicle_registration",
    "driver_name",
    "driver_phone",
    "stay_name",
    "stay_contact_name",
    "stay_contact_phone",
    "reporting_note",
    "min_seats",
)
_FINANCE_BASE_ROLES = {AdminRoleSlug.OPERATIONS_MANAGER, AdminRoleSlug.FINANCE_MANAGER}


@dataclass(frozen=True)
class ReadinessEvaluation:
    checks: list[ReadinessCheckResponse]
    percent: int
    blocked: bool


@dataclass
class DepartureBulkData:
    operations_by_batch: dict[uuid.UUID, BatchOperations]
    ticks_by_batch: dict[uuid.UUID, dict[str, BatchChecklistTick]]
    bookings_by_batch: dict[uuid.UUID, list[Booking]]
    admins_by_id: dict[uuid.UUID, tuple[str, str | None]]
    roster_bookings_by_batch: dict[uuid.UUID, list[Booking]] = field(default_factory=dict)
    vehicle_seats_by_batch: dict[uuid.UUID, list[int | None]] = field(default_factory=dict)
    room_beds_by_batch: dict[uuid.UUID, list[int]] = field(default_factory=dict)
    waiver_in_force: bool = False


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


def booking_details_missing(booking: Booking) -> int:
    """Count seats lacking a traveller with full name, ID proof type, and ID proof number."""
    complete = sum(
        1
        for t in booking.travelers
        if (t.full_name or "").strip()
        and (t.id_proof_type or "").strip()
        and (t.id_proof_number or "").strip()
    )
    return max(0, booking.seat_count - complete)


def emergency_contacts_missing(booking: Booking) -> int:
    """Count seats whose traveller has no emergency contact name and phone."""
    return max(0, booking.seat_count - sum(t.has_emergency_contact for t in booking.travelers))


def effective_min_seats(
    operations: BatchOperations | None, config: OperationsConfig
) -> int | None:
    if operations is not None and operations.min_seats is not None:
        return operations.min_seats
    return config.default_min_seats


def evaluate_readiness(
    *,
    batch: Batch,
    requires_permit: bool,
    operations: BatchOperations | None,
    config: OperationsConfig,
    active_bookings: list[Booking],
    ticks: dict[str, tuple[datetime | None, str | None]],
    vehicle_seats: Sequence[int | None] = (),
    room_beds: Sequence[int] = (),
    waiver_in_force: bool = False,
) -> ReadinessEvaluation:
    """Evaluate all auto and manual readiness checks for a departure batch."""
    active_seats = sum(b.seat_count for b in active_bookings)
    has_active = len(active_bookings) > 0
    checks: list[ReadinessCheckResponse] = []

    checks.append(
        ReadinessCheckResponse(
            key="leader_assigned",
            fix="leader",
            label="Trek leader assigned",
            kind="auto",
            mandatory=True,
            done=batch.coordinator_admin_id is not None,
            detail=None if batch.coordinator_admin_id is not None else "No trek leader assigned",
        )
    )

    min_seats = effective_min_seats(operations, config)
    if min_seats is not None:
        checks.append(
            ReadinessCheckResponse(
                key="min_seats",
                fix="roster",
                label="Minimum seats reached",
                kind="auto",
                mandatory=True,
                done=active_seats >= min_seats,
                detail=f"{active_seats} / {min_seats} seats",
            )
        )

    balance_due_total = sum(b.balance_due_inr for b in active_bookings)
    due_booking_count = sum(1 for b in active_bookings if b.balance_due_inr > 0)
    balance_done = (not has_active) or balance_due_total == 0
    checks.append(
        ReadinessCheckResponse(
            key="balances_cleared",
            fix="roster",
            label="Balances collected",
            kind="auto",
            mandatory=False,
            done=balance_done,
            detail=(
                f"₹{balance_due_total:,} due from {due_booking_count} booking(s)"
                if balance_due_total > 0
                else None
            ),
        )
    )

    missing_total = sum(booking_details_missing(b) for b in active_bookings)
    details_done = has_active and missing_total == 0
    if not has_active:
        details_detail: str | None = "No active bookings"
    elif missing_total > 0:
        details_detail = f"{missing_total} of {active_seats} missing"
    else:
        details_detail = None
    checks.append(
        ReadinessCheckResponse(
            key="traveller_details",
            fix="roster",
            label="Traveller details complete",
            kind="auto",
            mandatory=True,
            done=details_done,
            detail=details_detail,
        )
    )

    missing_ec = sum(emergency_contacts_missing(b) for b in active_bookings)
    ec_done = has_active and missing_ec == 0
    if not has_active:
        ec_detail: str | None = "No active bookings"
    elif missing_ec > 0:
        ec_detail = f"{missing_ec} of {active_seats} traveller(s) missing"
    else:
        ec_detail = None
    checks.append(
        ReadinessCheckResponse(
            key="emergency_contacts",
            fix="roster",
            label="Emergency contacts added",
            kind="auto",
            mandatory=True,
            done=ec_done,
            detail=ec_detail,
        )
    )

    if waiver_in_force:
        unsigned = active_seats - sum(
            t.waiver_signed(batch.start_date) for b in active_bookings for t in b.travelers
        )
        if not has_active:
            waiver_detail: str | None = "No active bookings"
        elif unsigned > 0:
            waiver_detail = f"{unsigned} of {active_seats} traveller(s) have not signed"
        else:
            waiver_detail = None
        checks.append(
            ReadinessCheckResponse(
                key="waivers_signed",
                fix="roster",
                label="Waivers signed",
                kind="auto",
                mandatory=True,
                done=has_active and unsigned <= 0,
                detail=waiver_detail,
            )
        )

    if requires_permit:
        missing_permits = sum(1 for b in active_bookings if not b.forest_permit_taken)
        permits_done = has_active and missing_permits == 0
        if not has_active:
            permits_detail: str | None = "No active bookings"
        elif missing_permits > 0:
            permits_detail = f"{missing_permits} of {len(active_bookings)} booking(s) pending"
        else:
            permits_detail = None
        checks.append(
            ReadinessCheckResponse(
                key="permits_taken",
                fix="roster",
                label="Forest permits taken",
                kind="auto",
                mandatory=True,
                done=permits_done,
                detail=permits_detail,
            )
        )

    # Checked only once someone starts listing them; many treks use neither.
    if vehicle_seats:
        unknown = sum(1 for seats in vehicle_seats if seats is None)
        known = sum(seats or 0 for seats in vehicle_seats)
        checks.append(
            ReadinessCheckResponse(
                key="vehicle_seats",
                fix="logistics",
                label="Vehicle seats for everyone",
                kind="auto",
                mandatory=False,
                done=known >= active_seats,
                detail=f"{known} seats for {active_seats} travellers"
                + (f", {unknown} vehicle(s) without a seat count" if unknown else ""),
            )
        )
    if room_beds:
        checks.append(
            ReadinessCheckResponse(
                key="room_beds",
                fix="logistics",
                label="Beds for everyone",
                kind="auto",
                mandatory=False,
                done=sum(room_beds) >= active_seats,
                detail=f"{sum(room_beds)} beds for {active_seats} travellers",
            )
        )

    for item in config.checklist:
        tick = ticks.get(item.key)
        if tick is not None:
            done_at, done_by_name = tick
            checks.append(
                ReadinessCheckResponse(
                    key=item.key,
                    fix="checklist",
                    label=item.label,
                    kind="manual",
                    mandatory=item.mandatory,
                    done=True,
                    done_at=done_at,
                    done_by_name=done_by_name,
                )
            )
        else:
            checks.append(
                ReadinessCheckResponse(
                    key=item.key,
                    fix="checklist",
                    label=item.label,
                    kind="manual",
                    mandatory=item.mandatory,
                    done=False,
                )
            )

    total = len(checks)
    done_count = sum(1 for c in checks if c.done)
    percent = (done_count * 100 // total) if total > 0 else 0
    blocked = any(c.mandatory and not c.done for c in checks)
    return ReadinessEvaluation(checks=checks, percent=percent, blocked=blocked)


async def get_operations_config(db: AsyncSession) -> OperationsConfig:
    row = await db.scalar(select(SiteSettings).order_by(SiteSettings.id.asc()).limit(1))
    return resolve_operations_config(row.operations_config if row is not None else None)


async def update_operations_config(
    db: AsyncSession,
    payload: OperationsConfig,
    *,
    admin: AdminUser,
) -> OperationsConfig:
    row = await db.scalar(select(SiteSettings).order_by(SiteSettings.id.asc()).limit(1))
    if row is None:
        raise NotFoundError("Site settings have not been initialized yet.")
    old_config = resolve_operations_config(row.operations_config)
    old_dump = old_config.model_dump(mode="json")
    new_dump = payload.model_dump(mode="json")
    # A client that does not know this field must neither clear it nor be refused.
    threshold_sent = "expense_approval_threshold_inr" in payload.model_fields_set
    if not threshold_sent:
        new_dump["expense_approval_threshold_inr"] = old_config.expense_approval_threshold_inr
    if (
        threshold_sent
        and payload.expense_approval_threshold_inr != old_config.expense_approval_threshold_inr
        and admin.role.slug
        not in {AdminRoleSlug.SUPER_ADMIN.value, AdminRoleSlug.FINANCE_MANAGER.value}
    ):
        raise ForbiddenError(
            "Only finance or super admin may change the expense approval threshold."
        )
    changed_fields = sorted(key for key in new_dump if new_dump[key] != old_dump.get(key))
    row.operations_config = new_dump
    _record_audit(
        db,
        admin=admin,
        action="operations.settings_updated",
        resource_type="site_settings",
        resource_id=str(row.id),
        details={"fields": changed_fields},
    )
    await db.commit()
    await db.refresh(row)
    return resolve_operations_config(row.operations_config)


async def load_departure_bulk_data(
    db: AsyncSession, batches: list[Batch]
) -> DepartureBulkData:
    """Load operations rows, checklist ticks, active bookings/travelers, and staff names in bulk."""
    batch_ids = [b.id for b in batches]
    if not batch_ids:
        return DepartureBulkData({}, {}, {}, {})

    ops_rows = (
        await db.execute(select(BatchOperations).where(BatchOperations.batch_id.in_(batch_ids)))
    ).scalars()
    operations_by_batch = {row.batch_id: row for row in ops_rows}

    tick_rows = list(
        (
            await db.execute(
                select(BatchChecklistTick).where(BatchChecklistTick.batch_id.in_(batch_ids))
            )
        ).scalars()
    )
    ticks_by_batch: dict[uuid.UUID, dict[str, BatchChecklistTick]] = defaultdict(dict)
    admin_ids: set[uuid.UUID] = set()
    for batch in batches:
        if batch.coordinator_admin_id is not None:
            admin_ids.add(batch.coordinator_admin_id)
    for tick in tick_rows:
        ticks_by_batch[tick.batch_id][tick.item_key] = tick
        if tick.done_by_admin_id is not None:
            admin_ids.add(tick.done_by_admin_id)

    booking_rows = (
        await db.execute(
            select(Booking)
            .options(selectinload(Booking.travelers))
            .where(
                Booking.batch_id.in_(batch_ids),
                Booking.status.in_(_ROSTER_BOOKING_STATUSES),
            )
            .order_by(Booking.created_at.asc())
        )
    ).scalars()
    bookings_by_batch: dict[uuid.UUID, list[Booking]] = defaultdict(list)
    roster_bookings_by_batch: dict[uuid.UUID, list[Booking]] = defaultdict(list)
    for booking in booking_rows:
        roster_bookings_by_batch[booking.batch_id].append(booking)
        if booking.status in ACTIVE_BOOKING_STATUSES:
            bookings_by_batch[booking.batch_id].append(booking)

    vehicle_seats: dict[uuid.UUID, list[int | None]] = defaultdict(list)
    for batch_id, capacity in (
        await db.execute(
            select(BatchVehicle.batch_id, BatchVehicle.capacity).where(
                BatchVehicle.batch_id.in_(batch_ids)
            )
        )
    ).all():
        vehicle_seats[batch_id].append(capacity)
    room_beds: dict[uuid.UUID, list[int]] = defaultdict(list)
    for batch_id, beds in (
        await db.execute(
            select(BatchRoom.batch_id, BatchRoom.capacity).where(BatchRoom.batch_id.in_(batch_ids))
        )
    ).all():
        room_beds[batch_id].append(beds)

    waiver_in_force = (
        await db.scalar(
            select(WaiverVersion.id).where(WaiverVersion.status == WaiverStatus.PUBLISHED.value)
        )
    ) is not None

    admins_by_id: dict[uuid.UUID, tuple[str, str | None]] = {}
    if admin_ids:
        admin_rows = (
            await db.execute(
                select(AdminUser.id, AdminUser.full_name, AdminUser.phone).where(
                    AdminUser.id.in_(admin_ids)
                )
            )
        ).all()
        admins_by_id = {aid: (name, phone) for aid, name, phone in admin_rows}

    return DepartureBulkData(
        operations_by_batch=operations_by_batch,
        ticks_by_batch=ticks_by_batch,
        bookings_by_batch=bookings_by_batch,
        admins_by_id=admins_by_id,
        roster_bookings_by_batch=roster_bookings_by_batch,
        vehicle_seats_by_batch=vehicle_seats,
        room_beds_by_batch=room_beds,
        waiver_in_force=waiver_in_force,
    )


def ticks_for_evaluation(
    ticks: dict[str, BatchChecklistTick],
    admins_by_id: dict[uuid.UUID, tuple[str, str | None]],
) -> dict[str, tuple[datetime | None, str | None]]:
    return {
        key: (
            tick.done_at,
            admins_by_id[tick.done_by_admin_id][0]
            if tick.done_by_admin_id in admins_by_id
            else None,
        )
        for key, tick in ticks.items()
    }


def readiness_for(
    batch: Batch, trip: Trip, bulk: DepartureBulkData, config: OperationsConfig
) -> ReadinessEvaluation:
    return evaluate_readiness(
        batch=batch,
        requires_permit=trip.requires_permit,
        operations=bulk.operations_by_batch.get(batch.id),
        config=config,
        active_bookings=bulk.bookings_by_batch.get(batch.id, []),
        ticks=ticks_for_evaluation(bulk.ticks_by_batch.get(batch.id, {}), bulk.admins_by_id),
        vehicle_seats=bulk.vehicle_seats_by_batch.get(batch.id, []),
        room_beds=bulk.room_beds_by_batch.get(batch.id, []),
        waiver_in_force=bulk.waiver_in_force,
    )


def _build_summary(
    batch: Batch,
    trip: Trip,
    bulk: DepartureBulkData,
    config: OperationsConfig,
) -> tuple[DepartureSummaryResponse, ReadinessEvaluation]:
    active_bookings = bulk.bookings_by_batch.get(batch.id, [])
    readiness = readiness_for(batch, trip, bulk, config)
    checked_in_count = sum(
        1 for b in active_bookings for t in b.travelers if t.checked_in_at is not None
    )
    coordinator_name = (
        bulk.admins_by_id[batch.coordinator_admin_id][0]
        if batch.coordinator_admin_id in bulk.admins_by_id
        else None
    )
    summary = DepartureSummaryResponse(
        batch_id=batch.id,
        trip_id=batch.trip_id,
        trip_title=trip.title,
        batch_code=batch.batch_code,
        start_date=batch.start_date,
        end_date=batch.end_date,
        status=batch.status,
        total_seats=batch.total_seats,
        booked_seats=batch.booked_seats,
        blocked_seats=batch.blocked_seats,
        booking_closes_at=batch.booking_closes_at,
        booking_closed=is_batch_booking_closed(batch),
        active_seats=sum(b.seat_count for b in active_bookings),
        checked_in_count=checked_in_count,
        balance_due_inr=sum(b.balance_due_inr for b in active_bookings),
        coordinator_admin_id=batch.coordinator_admin_id,
        coordinator_name=coordinator_name,
        readiness_percent=readiness.percent,
        blocked=readiness.blocked,
        open_checks=[c.label for c in readiness.checks if c.mandatory and not c.done],
    )
    return summary, readiness


async def list_departures(
    db: AsyncSession,
    *,
    admin: AdminUser,
    view: Literal["upcoming", "past"] = "upcoming",
) -> list[DepartureSummaryResponse]:
    today = today_ist()
    stmt = select(Batch, Trip).join(Trip, Trip.id == Batch.trip_id)
    if is_batch_scoped(admin):
        stmt = stmt.where(Batch.coordinator_admin_id == admin.id)
    if view == "past":
        stmt = (
            stmt.where(Batch.end_date < today)
            .order_by(Batch.end_date.desc(), Batch.start_date.desc(), Batch.batch_code.asc())
            .limit(50)
        )
    else:
        stmt = stmt.where(Batch.end_date >= today, Batch.status != "CANCELLED").order_by(
            Batch.start_date.asc(), Batch.batch_code.asc()
        )
    pairs = list((await db.execute(stmt)).all())
    if not pairs:
        return []
    config = await get_operations_config(db)
    bulk = await load_departure_bulk_data(db, [batch for batch, _ in pairs])
    return [_build_summary(batch, trip, bulk, config)[0] for batch, trip in pairs]


async def get_departure_detail(
    db: AsyncSession,
    batch_id: uuid.UUID,
    *,
    admin: AdminUser,
) -> DepartureDetailResponse:
    await ensure_batch_access(db, admin, batch_id, message="Departure was not found.")
    row = (
        await db.execute(
            select(Batch, Trip).join(Trip, Trip.id == Batch.trip_id).where(Batch.id == batch_id)
        )
    ).first()
    if row is None:
        raise NotFoundError("Departure was not found.")
    batch, trip = row
    config = await get_operations_config(db)
    bulk = await load_departure_bulk_data(db, [batch])
    summary, readiness = _build_summary(batch, trip, bulk, config)
    operations = bulk.operations_by_batch.get(batch.id)
    roster_bookings = bulk.roster_bookings_by_batch.get(batch.id, [])

    groups: dict[str, list[DepartureBookingRow]] = defaultdict(list)
    for booking in roster_bookings:
        raw_pickup = booking.package_pickup_location or booking.pickup_point
        group_name = (raw_pickup or "").strip() or _PICKUP_UNSET
        groups[group_name].append(
            DepartureBookingRow(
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
                        waiver_signed=t.waiver_signed(batch.start_date),
                        vehicle_id=t.vehicle_id,
                        room_id=t.room_id,
                    )
                    for t in booking.travelers
                ],
            )
        )

    sorted_group_keys = sorted(
        groups.keys(),
        key=lambda name: (name == _PICKUP_UNSET, name.casefold()),
    )
    pickup_groups = [
        DeparturePickupGroup(pickup_point=name, bookings=groups[name])
        for name in sorted_group_keys
    ]

    coordinator_phone = (
        bulk.admins_by_id[batch.coordinator_admin_id][1]
        if batch.coordinator_admin_id in bulk.admins_by_id
        else None
    )

    finance_row: AdminBatchPnlRow | None = None
    if has_capability(admin, StaffCapability.MANAGE_EXPENSES, _FINANCE_BASE_ROLES):
        finance_row = (await _batch_pnl_rows(db, [(batch, trip.title)]))[0]

    ops_response = DepartureOperationsResponse(
        vehicle_type=operations.vehicle_type if operations else None,
        vehicle_registration=operations.vehicle_registration if operations else None,
        driver_name=operations.driver_name if operations else None,
        driver_phone=operations.driver_phone if operations else None,
        stay_name=operations.stay_name if operations else None,
        stay_contact_name=operations.stay_contact_name if operations else None,
        stay_contact_phone=operations.stay_contact_phone if operations else None,
        reporting_note=operations.reporting_note if operations else None,
        min_seats=operations.min_seats if operations else None,
        effective_min_seats=effective_min_seats(operations, config),
        updated_by_admin_id=operations.updated_by_admin_id if operations else None,
        updated_at=operations.updated_at if operations else None,
    )

    vehicle_rows = list(
        (
            await db.execute(
                select(BatchVehicle)
                .where(BatchVehicle.batch_id == batch.id)
                .order_by(BatchVehicle.sort_order.asc(), BatchVehicle.created_at.asc())
            )
        ).scalars()
    )
    room_rows = list(
        (
            await db.execute(
                select(BatchRoom)
                .where(BatchRoom.batch_id == batch.id)
                .order_by(BatchRoom.label.asc(), BatchRoom.created_at.asc())
            )
        ).scalars()
    )
    vehicle_counts: dict[uuid.UUID, int] = defaultdict(int)
    room_counts: dict[uuid.UUID, int] = defaultdict(int)
    assignments: list[TravelerAssignmentResponse] = []
    for booking in roster_bookings:
        if booking.status not in ACTIVE_BOOKING_STATUSES:
            continue
        for t in booking.travelers:
            if t.vehicle_id is not None:
                vehicle_counts[t.vehicle_id] += 1
            if t.room_id is not None:
                room_counts[t.room_id] += 1
            assignments.append(
                TravelerAssignmentResponse(
                    traveler_id=t.id,
                    vehicle_id=t.vehicle_id,
                    room_id=t.room_id,
                )
            )
    open_incident_count = int(
        await db.scalar(
            select(func.count(IncidentReport.id)).where(
                IncidentReport.batch_id == batch.id,
                IncidentReport.status == IncidentStatus.OPEN.value,
            )
        )
        or 0
    )

    return DepartureDetailResponse(
        **summary.model_dump(),
        requires_permit=trip.requires_permit,
        checks=readiness.checks,
        operations=ops_response,
        coordinator_phone=coordinator_phone,
        pickup_groups=pickup_groups,
        finance=finance_row,
        vehicles=[
            BatchVehicleResponse(
                id=v.id,
                batch_id=v.batch_id,
                vendor_id=v.vendor_id,
                label=v.label,
                registration=v.registration,
                driver_name=v.driver_name,
                driver_phone=v.driver_phone,
                capacity=v.capacity,
                sort_order=v.sort_order,
                assigned_count=vehicle_counts.get(v.id, 0),
            )
            for v in vehicle_rows
        ],
        rooms=[
            BatchRoomResponse(
                id=r.id,
                batch_id=r.batch_id,
                label=r.label,
                capacity=r.capacity,
                notes=r.notes,
                assigned_count=room_counts.get(r.id, 0),
            )
            for r in room_rows
        ],
        assignments=assignments,
        open_incident_count=open_incident_count,
    )


async def update_batch_operations(
    db: AsyncSession,
    batch_id: uuid.UUID,
    payload: BatchOperationsUpdateRequest,
    *,
    admin: AdminUser,
) -> DepartureDetailResponse:
    await ensure_batch_access(db, admin, batch_id, message="Departure was not found.")
    batch = (
        await db.execute(select(Batch).where(Batch.id == batch_id).with_for_update())
    ).scalar_one_or_none()
    if batch is None:
        raise NotFoundError("Departure was not found.")

    ops = await db.get(BatchOperations, batch.id)
    data = payload.model_dump()
    if ops is None:
        changed_fields = sorted(field for field in _OPS_EDITABLE_FIELDS if data[field] is not None)
        ops = BatchOperations(batch_id=batch.id, updated_by_admin_id=admin.id, **data)
        db.add(ops)
    else:
        changed_fields = sorted(
            field for field in _OPS_EDITABLE_FIELDS if getattr(ops, field) != data[field]
        )
        for field in _OPS_EDITABLE_FIELDS:
            setattr(ops, field, data[field])
        ops.updated_by_admin_id = admin.id

    _record_audit(
        db,
        admin=admin,
        action="departure.operations_updated",
        resource_type="batch",
        resource_id=str(batch.id),
        details={"fields": changed_fields},
    )
    await db.commit()
    return await get_departure_detail(db, batch.id, admin=admin)


async def set_checklist_tick(
    db: AsyncSession,
    batch_id: uuid.UUID,
    item_key: str,
    payload: ChecklistTickRequest,
    *,
    admin: AdminUser,
) -> DepartureDetailResponse:
    await ensure_batch_access(db, admin, batch_id, message="Departure was not found.")
    config = await get_operations_config(db)
    if item_key not in {item.key for item in config.checklist}:
        raise NotFoundError("Checklist item was not found.")

    batch = (
        await db.execute(select(Batch).where(Batch.id == batch_id).with_for_update())
    ).scalar_one_or_none()
    if batch is None:
        raise NotFoundError("Departure was not found.")

    existing = await db.scalar(
        select(BatchChecklistTick).where(
            BatchChecklistTick.batch_id == batch.id,
            BatchChecklistTick.item_key == item_key,
        )
    )
    if payload.done:
        if existing is None:
            db.add(
                BatchChecklistTick(
                    batch_id=batch.id,
                    item_key=item_key,
                    done_by_admin_id=admin.id,
                )
            )
    elif existing is not None:
        await db.delete(existing)

    _record_audit(
        db,
        admin=admin,
        action="departure.checklist_updated",
        resource_type="batch",
        resource_id=str(batch.id),
        details={"item_key": item_key, "done": payload.done},
    )
    await db.commit()
    return await get_departure_detail(db, batch.id, admin=admin)
