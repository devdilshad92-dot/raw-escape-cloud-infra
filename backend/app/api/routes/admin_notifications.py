"""Admin inbox notification routes (always scoped to the authenticated admin)."""

from typing import Annotated

from fastapi import APIRouter, Depends, Query
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps.auth import get_current_admin
from app.core.database import get_db
from app.models import AdminUser
from app.schemas.productivity import (
    AdminNotificationsListResponse,
    AdminNotificationsReadRequest,
    AdminNotificationsReadResponse,
)
from app.services.notifications import list_notifications, mark_notifications_read

admin_notifications_router = APIRouter(prefix="/admin/notifications", tags=["admin-notifications"])


@admin_notifications_router.get("", response_model=AdminNotificationsListResponse)
async def admin_list_notifications(
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(get_current_admin)],
    limit: Annotated[int, Query(ge=1, le=50)] = 20,
) -> AdminNotificationsListResponse:
    return await list_notifications(db, admin=admin, limit=limit)


@admin_notifications_router.post("/read", response_model=AdminNotificationsReadResponse)
async def admin_mark_notifications_read(
    payload: AdminNotificationsReadRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(get_current_admin)],
) -> AdminNotificationsReadResponse:
    return await mark_notifications_read(db, payload, admin=admin)
