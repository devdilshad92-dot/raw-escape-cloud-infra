"""Admin inbox notification routes (always scoped to the authenticated admin)."""

from typing import Annotated

from fastapi import APIRouter, Depends, Query
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps.auth import get_current_admin
from app.core.database import get_db
from app.models import AdminUser
from app.schemas.notification_prefs import (
    NotificationPreferencesResponse,
    NotificationPreferencesUpdateRequest,
)
from app.schemas.productivity import (
    AdminNotificationsListResponse,
    AdminNotificationsReadRequest,
    AdminNotificationsReadResponse,
)
from app.services.notifications import (
    get_notification_preferences,
    list_notifications,
    mark_notifications_read,
    update_notification_preferences,
)

admin_notifications_router = APIRouter(prefix="/admin/notifications", tags=["admin-notifications"])


@admin_notifications_router.get("/preferences", response_model=NotificationPreferencesResponse)
async def admin_get_notification_preferences(
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(get_current_admin)],
) -> NotificationPreferencesResponse:
    return await get_notification_preferences(db, admin=admin)


@admin_notifications_router.put("/preferences", response_model=NotificationPreferencesResponse)
async def admin_update_notification_preferences(
    payload: NotificationPreferencesUpdateRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(get_current_admin)],
) -> NotificationPreferencesResponse:
    return await update_notification_preferences(db, payload, admin=admin)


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
