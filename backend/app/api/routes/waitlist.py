import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, Query, Request, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps.auth import require_roles
from app.core.database import get_db
from app.models import AdminRoleSlug, AdminUser
from app.schemas.waitlist import (
    AdminWaitlistEntryResponse,
    WaitlistJoinRequest,
    WaitlistJoinResponse,
)
from app.services.waitlist import delete_waitlist_entry, join_waitlist, list_admin_waitlist

public_waitlist_router = APIRouter(prefix="/public/batches", tags=["waitlist"])
admin_waitlist_router = APIRouter(prefix="/admin/waitlist", tags=["waitlist"])

_OPS_GUARD = require_roles(AdminRoleSlug.OPERATIONS_MANAGER)


@public_waitlist_router.post(
    "/{batch_id}/waitlist",
    response_model=WaitlistJoinResponse,
    status_code=status.HTTP_201_CREATED,
)
async def join_batch_waitlist(
    batch_id: uuid.UUID,
    payload: WaitlistJoinRequest,
    request: Request,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> WaitlistJoinResponse:
    """Join the waitlist for a sold-out batch (rate limited per client)."""
    client_ip = request.client.host if request.client else None
    return await join_waitlist(db, batch_id, payload, client_ip=client_ip)


@admin_waitlist_router.get("", response_model=list[AdminWaitlistEntryResponse])
async def admin_list_waitlist(
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: Annotated[AdminUser, Depends(_OPS_GUARD)],
    batch_id: Annotated[uuid.UUID | None, Query()] = None,
) -> list[AdminWaitlistEntryResponse]:
    return await list_admin_waitlist(db, batch_id=batch_id)


@admin_waitlist_router.delete("/{entry_id}", status_code=status.HTTP_204_NO_CONTENT)
async def admin_delete_waitlist_entry(
    entry_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_OPS_GUARD)],
) -> None:
    await delete_waitlist_entry(db, entry_id, admin=admin)
