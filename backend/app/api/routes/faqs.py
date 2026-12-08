"""FAQ endpoints: public listing and content-manager CRUD."""

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps.auth import require_roles
from app.core.database import get_db
from app.models import AdminRoleSlug, AdminUser
from app.schemas.faq import (
    AdminFaqCreateRequest,
    AdminFaqResponse,
    AdminFaqUpdateRequest,
    FaqSchema,
)
from app.services.faqs import (
    create_admin_faq,
    delete_admin_faq,
    list_admin_faqs,
    list_public_faqs,
    update_admin_faq,
)

public_faqs_router = APIRouter(prefix="/public", tags=["faqs"])
admin_faqs_router = APIRouter(prefix="/admin/faqs", tags=["faqs"])

_CONTENT_GUARD = require_roles(AdminRoleSlug.CONTENT_MANAGER)


@public_faqs_router.get("/faqs", response_model=list[FaqSchema])
async def read_faqs(
    db: Annotated[AsyncSession, Depends(get_db)],
    category: Annotated[str | None, Query(max_length=60)] = None,
) -> list[FaqSchema]:
    """Active FAQs in admin-defined order, optionally filtered by category."""
    return await list_public_faqs(db, category=category)


@admin_faqs_router.get("", response_model=list[AdminFaqResponse])
async def admin_list_faqs(
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: Annotated[AdminUser, Depends(_CONTENT_GUARD)],
) -> list[AdminFaqResponse]:
    return await list_admin_faqs(db)


@admin_faqs_router.post("", response_model=AdminFaqResponse, status_code=status.HTTP_201_CREATED)
async def admin_create_faq(
    payload: AdminFaqCreateRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_CONTENT_GUARD)],
) -> AdminFaqResponse:
    return await create_admin_faq(db, payload, admin=admin)


@admin_faqs_router.patch("/{faq_id}", response_model=AdminFaqResponse)
async def admin_patch_faq(
    faq_id: uuid.UUID,
    payload: AdminFaqUpdateRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_CONTENT_GUARD)],
) -> AdminFaqResponse:
    return await update_admin_faq(db, faq_id, payload, admin=admin)


@admin_faqs_router.delete("/{faq_id}", status_code=status.HTTP_204_NO_CONTENT)
async def admin_delete_faq(
    faq_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_CONTENT_GUARD)],
) -> None:
    await delete_admin_faq(db, faq_id, admin=admin)
