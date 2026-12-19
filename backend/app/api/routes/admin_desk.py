"""Admin routes for WhatsApp Desk server-side drafts."""

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, Response, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps.auth import require_roles
from app.core.database import get_db
from app.models import AdminRoleSlug, AdminUser
from app.schemas.desk import DeskDraftResponse, DeskDraftWriteRequest
from app.services.desk import (
    create_desk_draft,
    delete_desk_draft,
    list_desk_drafts,
    update_desk_draft,
)

admin_desk_router = APIRouter(prefix="/admin/desk", tags=["admin-desk"])

_DESK_GUARD = require_roles(AdminRoleSlug.OPERATIONS_MANAGER, AdminRoleSlug.TREK_LEADER)


@admin_desk_router.get("/drafts", response_model=list[DeskDraftResponse])
async def admin_list_desk_drafts(
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_DESK_GUARD)],
) -> list[DeskDraftResponse]:
    return await list_desk_drafts(db, admin=admin)


@admin_desk_router.post(
    "/drafts",
    response_model=DeskDraftResponse,
    status_code=status.HTTP_201_CREATED,
)
async def admin_create_desk_draft(
    payload: DeskDraftWriteRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_DESK_GUARD)],
) -> DeskDraftResponse:
    return await create_desk_draft(db, payload, admin=admin)


@admin_desk_router.put("/drafts/{draft_id}", response_model=DeskDraftResponse)
async def admin_update_desk_draft(
    draft_id: uuid.UUID,
    payload: DeskDraftWriteRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_DESK_GUARD)],
) -> DeskDraftResponse:
    return await update_desk_draft(db, draft_id, payload, admin=admin)


@admin_desk_router.delete("/drafts/{draft_id}", status_code=status.HTTP_204_NO_CONTENT)
async def admin_delete_desk_draft(
    draft_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_DESK_GUARD)],
) -> Response:
    await delete_desk_draft(db, draft_id, admin=admin)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
