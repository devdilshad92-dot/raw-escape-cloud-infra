import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, Query, Request, Response, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps.auth import require_roles
from app.core.database import get_db
from app.models import AdminRoleSlug, AdminUser
from app.schemas.waitlist import (
    AdminWaitlistEntryResponse,
    AdminWaitlistOfferLinkResponse,
    WaitlistJoinRequest,
    WaitlistJoinResponse,
)
from app.services.waitlist import (
    admin_offer_waitlist_entry,
    admin_regenerate_waitlist_offer_link,
    admin_withdraw_waitlist_offer,
    delete_waitlist_entry,
    join_waitlist,
    list_admin_waitlist,
)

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


@admin_waitlist_router.post(
    "/{entry_id}/offer",
    response_model=AdminWaitlistOfferLinkResponse,
)
async def admin_offer_seats(
    entry_id: uuid.UUID,
    response: Response,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_OPS_GUARD)],
) -> AdminWaitlistOfferLinkResponse:
    """Hold seats for this specific WAITING entry and return the offer link once."""
    response.headers["Cache-Control"] = "no-store"
    return await admin_offer_waitlist_entry(db, entry_id, admin=admin)


@admin_waitlist_router.post(
    "/{entry_id}/withdraw-offer",
    response_model=AdminWaitlistEntryResponse,
)
async def admin_withdraw_offer(
    entry_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_OPS_GUARD)],
) -> AdminWaitlistEntryResponse:
    """Withdraw an active offer (OFFERED -> EXPIRED) and release held seats."""
    return await admin_withdraw_waitlist_offer(db, entry_id, admin=admin)


@admin_waitlist_router.post(
    "/{entry_id}/offer-link",
    response_model=AdminWaitlistOfferLinkResponse,
)
async def admin_regenerate_offer_link(
    entry_id: uuid.UUID,
    response: Response,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_OPS_GUARD)],
) -> AdminWaitlistOfferLinkResponse:
    """Rotate the offer link token for an active OFFERED entry and return it once."""
    response.headers["Cache-Control"] = "no-store"
    return await admin_regenerate_waitlist_offer_link(db, entry_id, admin=admin)


@admin_waitlist_router.delete("/{entry_id}", status_code=status.HTTP_204_NO_CONTENT)
async def admin_delete_waitlist_entry(
    entry_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_OPS_GUARD)],
) -> None:
    await delete_waitlist_entry(db, entry_id, admin=admin)
