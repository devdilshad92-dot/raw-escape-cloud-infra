import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, Query, Response, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps.auth import require_roles
from app.core.database import get_db
from app.integrations.whatsapp.client import NotificationGateway, get_notification_service
from app.models import AdminRoleSlug, AdminUser, StaffCapability
from app.schemas.seat_holds import (
    SeatHoldCreateRequest,
    SeatHoldExtendRequest,
    SeatHoldReleaseRequest,
    SeatHoldResponse,
    SeatHoldStatusLiteral,
)
from app.services.seat_holds import create_hold, extend_hold, list_holds, release_hold
from app.services.waitlist import trigger_waitlist_notifications

admin_seat_holds_router = APIRouter(prefix="/admin/seat-holds", tags=["admin-seat-holds"])

_BATCH_READ_GUARD = require_roles(
    AdminRoleSlug.OPERATIONS_MANAGER,
    AdminRoleSlug.FINANCE_MANAGER,
    AdminRoleSlug.TREK_LEADER,
    granted_by=StaffCapability.MANAGE_BATCHES,
)
_BATCH_WRITE_GUARD = require_roles(
    AdminRoleSlug.OPERATIONS_MANAGER, capability=StaffCapability.MANAGE_BATCHES
)


@admin_seat_holds_router.get("", response_model=list[SeatHoldResponse])
async def admin_list_seat_holds(
    response: Response,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_BATCH_READ_GUARD)],
    batch_id: Annotated[uuid.UUID | None, Query(alias="batchId")] = None,
    hold_status: Annotated[SeatHoldStatusLiteral | None, Query(alias="status")] = None,
) -> list[SeatHoldResponse]:
    response.headers["Cache-Control"] = "no-store"
    return await list_holds(db, admin=admin, batch_id=batch_id, status=hold_status)


@admin_seat_holds_router.post(
    "",
    response_model=SeatHoldResponse,
    status_code=status.HTTP_201_CREATED,
)
async def admin_create_seat_hold(
    payload: SeatHoldCreateRequest,
    response: Response,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_BATCH_WRITE_GUARD)],
) -> SeatHoldResponse:
    response.headers["Cache-Control"] = "no-store"
    return await create_hold(db, payload, admin=admin)


@admin_seat_holds_router.post("/{hold_id}/extend", response_model=SeatHoldResponse)
async def admin_extend_seat_hold(
    hold_id: uuid.UUID,
    payload: SeatHoldExtendRequest,
    response: Response,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_BATCH_WRITE_GUARD)],
) -> SeatHoldResponse:
    response.headers["Cache-Control"] = "no-store"
    return await extend_hold(db, hold_id, payload.expires_at, admin=admin)


@admin_seat_holds_router.post("/{hold_id}/release", response_model=SeatHoldResponse)
async def admin_release_seat_hold(
    hold_id: uuid.UUID,
    payload: SeatHoldReleaseRequest,
    response: Response,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_BATCH_WRITE_GUARD)],
    notifier: Annotated[NotificationGateway, Depends(get_notification_service)],
) -> SeatHoldResponse:
    response.headers["Cache-Control"] = "no-store"
    released = await release_hold(db, hold_id, admin=admin, reason=payload.reason)
    await trigger_waitlist_notifications(db, released.batch_id, notifier=notifier)
    return released
