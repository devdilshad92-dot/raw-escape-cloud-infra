import uuid
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Query
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps.auth import get_current_admin, require_roles
from app.core.database import get_db
from app.models import AdminRoleSlug, AdminUser, StaffCapability
from app.schemas.departures import (
    AttentionItem,
    BatchOperationsUpdateRequest,
    ChecklistTickRequest,
    DepartureDetailResponse,
    DepartureSummaryResponse,
    OperationsConfig,
)
from app.services.attention import get_attention_items
from app.services.departures import (
    get_departure_detail,
    get_operations_config,
    list_departures,
    set_checklist_tick,
    update_batch_operations,
    update_operations_config,
)

admin_departures_router = APIRouter(prefix="/admin", tags=["admin-departures"])

_OPS_GUARD = require_roles(AdminRoleSlug.OPERATIONS_MANAGER)
_ROSTER_READ_GUARD = require_roles(
    AdminRoleSlug.OPERATIONS_MANAGER,
    AdminRoleSlug.FINANCE_MANAGER,
    AdminRoleSlug.TREK_LEADER,
)
_DESK_GUARD = require_roles(AdminRoleSlug.OPERATIONS_MANAGER, AdminRoleSlug.TREK_LEADER)
_BATCH_WRITE_GUARD = require_roles(
    AdminRoleSlug.OPERATIONS_MANAGER, capability=StaffCapability.MANAGE_BATCHES
)


@admin_departures_router.get("/operations-settings", response_model=OperationsConfig)
async def admin_get_operations_settings(
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: Annotated[AdminUser, Depends(_OPS_GUARD)],
) -> OperationsConfig:
    return await get_operations_config(db)


@admin_departures_router.put("/operations-settings", response_model=OperationsConfig)
async def admin_update_operations_settings(
    payload: OperationsConfig,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_OPS_GUARD)],
) -> OperationsConfig:
    return await update_operations_config(db, payload, admin=admin)


@admin_departures_router.get("/departures", response_model=list[DepartureSummaryResponse])
async def admin_list_departures(
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_ROSTER_READ_GUARD)],
    view: Literal["upcoming", "past"] = Query(default="upcoming"),
) -> list[DepartureSummaryResponse]:
    return await list_departures(db, admin=admin, view=view)


@admin_departures_router.get("/departures/{batch_id}", response_model=DepartureDetailResponse)
async def admin_get_departure_detail(
    batch_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_ROSTER_READ_GUARD)],
) -> DepartureDetailResponse:
    return await get_departure_detail(db, batch_id, admin=admin)


@admin_departures_router.put(
    "/departures/{batch_id}/operations", response_model=DepartureDetailResponse
)
async def admin_update_departure_operations(
    batch_id: uuid.UUID,
    payload: BatchOperationsUpdateRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_BATCH_WRITE_GUARD)],
) -> DepartureDetailResponse:
    return await update_batch_operations(db, batch_id, payload, admin=admin)


@admin_departures_router.put(
    "/departures/{batch_id}/checklist/{item_key}", response_model=DepartureDetailResponse
)
async def admin_set_departure_checklist_tick(
    batch_id: uuid.UUID,
    item_key: str,
    payload: ChecklistTickRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_DESK_GUARD)],
) -> DepartureDetailResponse:
    return await set_checklist_tick(db, batch_id, item_key, payload, admin=admin)


@admin_departures_router.get("/attention", response_model=list[AttentionItem])
async def admin_get_attention(
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(get_current_admin)],
) -> list[AttentionItem]:
    return await get_attention_items(db, admin=admin)
