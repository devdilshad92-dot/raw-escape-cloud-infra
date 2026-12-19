"""Admin routes for field operations: vehicles, rooms, assignments, incidents, check-in scan."""

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, Response, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps.auth import require_roles
from app.core.database import get_db
from app.models import AdminRoleSlug, AdminUser, StaffCapability
from app.schemas.departures import DepartureBookingRow
from app.schemas.field_ops import (
    BatchRoomCreateRequest,
    BatchRoomResponse,
    BatchRoomUpdateRequest,
    BatchVehicleCreateRequest,
    BatchVehicleResponse,
    BatchVehicleUpdateRequest,
    BulkAssignmentsRequest,
    BulkAssignmentsResponse,
    CheckInScanRequest,
    IncidentCreateRequest,
    IncidentReportResponse,
    IncidentResolveRequest,
)
from app.services.field_ops import (
    create_batch_room,
    create_batch_vehicle,
    create_incident,
    delete_batch_room,
    delete_batch_vehicle,
    list_batch_rooms,
    list_batch_vehicles,
    list_incidents,
    resolve_incident,
    scan_checkin_code,
    update_batch_room,
    update_batch_vehicle,
    update_bulk_assignments,
)

admin_field_ops_router = APIRouter(prefix="/admin/departures", tags=["admin-field-ops"])

_OPS_GUARD = require_roles(AdminRoleSlug.OPERATIONS_MANAGER)
_DESK_GUARD = require_roles(AdminRoleSlug.OPERATIONS_MANAGER, AdminRoleSlug.TREK_LEADER)
_BATCH_WRITE_GUARD = require_roles(
    AdminRoleSlug.OPERATIONS_MANAGER, capability=StaffCapability.MANAGE_BATCHES
)


@admin_field_ops_router.get(
    "/{batch_id}/vehicles", response_model=list[BatchVehicleResponse]
)
async def admin_list_batch_vehicles(
    batch_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_DESK_GUARD)],
) -> list[BatchVehicleResponse]:
    return await list_batch_vehicles(db, batch_id, admin=admin)


@admin_field_ops_router.post(
    "/{batch_id}/vehicles",
    response_model=BatchVehicleResponse,
    status_code=status.HTTP_201_CREATED,
)
async def admin_create_batch_vehicle(
    batch_id: uuid.UUID,
    payload: BatchVehicleCreateRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_BATCH_WRITE_GUARD)],
) -> BatchVehicleResponse:
    return await create_batch_vehicle(db, batch_id, payload, admin=admin)


@admin_field_ops_router.patch(
    "/{batch_id}/vehicles/{vehicle_id}", response_model=BatchVehicleResponse
)
async def admin_update_batch_vehicle(
    batch_id: uuid.UUID,
    vehicle_id: uuid.UUID,
    payload: BatchVehicleUpdateRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_BATCH_WRITE_GUARD)],
) -> BatchVehicleResponse:
    return await update_batch_vehicle(db, batch_id, vehicle_id, payload, admin=admin)


@admin_field_ops_router.delete(
    "/{batch_id}/vehicles/{vehicle_id}", status_code=status.HTTP_204_NO_CONTENT
)
async def admin_delete_batch_vehicle(
    batch_id: uuid.UUID,
    vehicle_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_BATCH_WRITE_GUARD)],
) -> Response:
    await delete_batch_vehicle(db, batch_id, vehicle_id, admin=admin)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@admin_field_ops_router.get("/{batch_id}/rooms", response_model=list[BatchRoomResponse])
async def admin_list_batch_rooms(
    batch_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_DESK_GUARD)],
) -> list[BatchRoomResponse]:
    return await list_batch_rooms(db, batch_id, admin=admin)


@admin_field_ops_router.post(
    "/{batch_id}/rooms",
    response_model=BatchRoomResponse,
    status_code=status.HTTP_201_CREATED,
)
async def admin_create_batch_room(
    batch_id: uuid.UUID,
    payload: BatchRoomCreateRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_BATCH_WRITE_GUARD)],
) -> BatchRoomResponse:
    return await create_batch_room(db, batch_id, payload, admin=admin)


@admin_field_ops_router.patch(
    "/{batch_id}/rooms/{room_id}", response_model=BatchRoomResponse
)
async def admin_update_batch_room(
    batch_id: uuid.UUID,
    room_id: uuid.UUID,
    payload: BatchRoomUpdateRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_BATCH_WRITE_GUARD)],
) -> BatchRoomResponse:
    return await update_batch_room(db, batch_id, room_id, payload, admin=admin)


@admin_field_ops_router.delete(
    "/{batch_id}/rooms/{room_id}", status_code=status.HTTP_204_NO_CONTENT
)
async def admin_delete_batch_room(
    batch_id: uuid.UUID,
    room_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_BATCH_WRITE_GUARD)],
) -> Response:
    await delete_batch_room(db, batch_id, room_id, admin=admin)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@admin_field_ops_router.put(
    "/{batch_id}/assignments", response_model=BulkAssignmentsResponse
)
async def admin_update_bulk_assignments(
    batch_id: uuid.UUID,
    payload: BulkAssignmentsRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_DESK_GUARD)],
) -> BulkAssignmentsResponse:
    return await update_bulk_assignments(db, batch_id, payload, admin=admin)


@admin_field_ops_router.get(
    "/{batch_id}/incidents", response_model=list[IncidentReportResponse]
)
async def admin_list_incidents(
    batch_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_DESK_GUARD)],
) -> list[IncidentReportResponse]:
    return await list_incidents(db, batch_id, admin=admin)


@admin_field_ops_router.post(
    "/{batch_id}/incidents",
    response_model=IncidentReportResponse,
    status_code=status.HTTP_201_CREATED,
)
async def admin_create_incident(
    batch_id: uuid.UUID,
    payload: IncidentCreateRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_DESK_GUARD)],
) -> IncidentReportResponse:
    return await create_incident(db, batch_id, payload, admin=admin)


@admin_field_ops_router.post(
    "/{batch_id}/incidents/{incident_id}/resolve",
    response_model=IncidentReportResponse,
)
async def admin_resolve_incident(
    batch_id: uuid.UUID,
    incident_id: uuid.UUID,
    payload: IncidentResolveRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_OPS_GUARD)],
) -> IncidentReportResponse:
    return await resolve_incident(db, batch_id, incident_id, payload, admin=admin)


@admin_field_ops_router.post(
    "/{batch_id}/checkin-scan", response_model=DepartureBookingRow
)
async def admin_scan_checkin_code(
    batch_id: uuid.UUID,
    payload: CheckInScanRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_DESK_GUARD)],
) -> DepartureBookingRow:
    return await scan_checkin_code(db, batch_id, payload.code, admin=admin)
