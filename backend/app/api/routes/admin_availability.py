"""Staff availability (time off) management and team availability board routes."""

import uuid
from datetime import date
from typing import Annotated

from fastapi import APIRouter, Depends, Query, Response, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps.auth import get_current_admin, require_roles
from app.core.database import get_db
from app.models import AdminRoleSlug, AdminUser
from app.schemas.availability import (
    AvailabilityBoardResponse,
    StaffTimeOffCreateRequest,
    StaffTimeOffManagerCreateRequest,
    StaffTimeOffResponse,
    StaffTimeOffUpdateRequest,
)
from app.services.availability import (
    create_manager_time_off,
    create_time_off,
    delete_time_off,
    get_availability_board,
    list_my_time_off,
    update_my_time_off,
)

admin_availability_router = APIRouter(prefix="/admin/availability", tags=["admin-availability"])

_OPS_GUARD = require_roles(AdminRoleSlug.OPERATIONS_MANAGER)


@admin_availability_router.get("/mine", response_model=list[StaffTimeOffResponse])
async def admin_list_my_time_off(
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(get_current_admin)],
    from_date: Annotated[date | None, Query(alias="from")] = None,
    to_date: Annotated[date | None, Query(alias="to")] = None,
) -> list[StaffTimeOffResponse]:
    return await list_my_time_off(db, admin=admin, from_date=from_date, to_date=to_date)


@admin_availability_router.post(
    "/mine",
    response_model=StaffTimeOffResponse,
    status_code=status.HTTP_201_CREATED,
)
async def admin_create_my_time_off(
    payload: StaffTimeOffCreateRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(get_current_admin)],
) -> StaffTimeOffResponse:
    return await create_time_off(db, target_admin_id=admin.id, payload=payload, actor=admin)


@admin_availability_router.patch("/mine/{entry_id}", response_model=StaffTimeOffResponse)
async def admin_update_my_time_off(
    entry_id: uuid.UUID,
    payload: StaffTimeOffUpdateRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(get_current_admin)],
) -> StaffTimeOffResponse:
    return await update_my_time_off(db, entry_id, payload, admin=admin)


@admin_availability_router.delete("/mine/{entry_id}", status_code=status.HTTP_204_NO_CONTENT)
async def admin_delete_my_time_off(
    entry_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(get_current_admin)],
) -> Response:
    await delete_time_off(db, entry_id, actor=admin, only_own=True)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@admin_availability_router.get("", response_model=AvailabilityBoardResponse)
async def admin_get_availability_board(
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: Annotated[AdminUser, Depends(_OPS_GUARD)],
    from_date: Annotated[date | None, Query(alias="from")] = None,
    to_date: Annotated[date | None, Query(alias="to")] = None,
) -> AvailabilityBoardResponse:
    return await get_availability_board(db, from_date=from_date, to_date=to_date)


@admin_availability_router.post(
    "",
    response_model=StaffTimeOffResponse,
    status_code=status.HTTP_201_CREATED,
)
async def admin_create_staff_time_off(
    payload: StaffTimeOffManagerCreateRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_OPS_GUARD)],
) -> StaffTimeOffResponse:
    return await create_manager_time_off(db, payload, actor=admin)


@admin_availability_router.delete("/{entry_id}", status_code=status.HTTP_204_NO_CONTENT)
async def admin_delete_staff_time_off(
    entry_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_OPS_GUARD)],
) -> Response:
    await delete_time_off(db, entry_id, actor=admin, only_own=False)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
