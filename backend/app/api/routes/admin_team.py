"""Team & Roles management endpoints (super admin only)."""

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps.auth import require_roles
from app.core.database import get_db
from app.models import AdminRoleSlug, AdminUser
from app.schemas.admin_team import (
    AdminRoleOption,
    AdminStaffCreateRequest,
    AdminStaffResponse,
    AdminStaffUpdateRequest,
)
from app.services.admin_team import create_staff, list_role_options, list_staff, update_staff

admin_team_router = APIRouter(prefix="/admin/team", tags=["admin-team"])

_SUPER_ADMIN_GUARD = require_roles(AdminRoleSlug.SUPER_ADMIN)


@admin_team_router.get("/roles", response_model=list[AdminRoleOption])
async def admin_list_roles(
    _admin: Annotated[AdminUser, Depends(_SUPER_ADMIN_GUARD)],
) -> list[AdminRoleOption]:
    return list_role_options()


@admin_team_router.get("", response_model=list[AdminStaffResponse])
async def admin_list_staff(
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: Annotated[AdminUser, Depends(_SUPER_ADMIN_GUARD)],
) -> list[AdminStaffResponse]:
    return await list_staff(db)


@admin_team_router.post("", response_model=AdminStaffResponse, status_code=status.HTTP_201_CREATED)
async def admin_create_staff(
    payload: AdminStaffCreateRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_SUPER_ADMIN_GUARD)],
) -> AdminStaffResponse:
    return await create_staff(db, payload, actor=admin)


@admin_team_router.patch("/{staff_id}", response_model=AdminStaffResponse)
async def admin_update_staff(
    staff_id: uuid.UUID,
    payload: AdminStaffUpdateRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_SUPER_ADMIN_GUARD)],
) -> AdminStaffResponse:
    return await update_staff(db, staff_id, payload, actor=admin)
