import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps.auth import require_roles
from app.core.database import get_db
from app.models import AdminRoleSlug, AdminUser
from app.schemas.promo_code import (
    AdminPromoCodeCreateRequest,
    AdminPromoCodeResponse,
    AdminPromoCodeUpdateRequest,
)
from app.services.promo_codes import (
    create_admin_promo_code,
    delete_admin_promo_code,
    list_admin_promo_codes,
    update_admin_promo_code,
)

admin_promo_codes_router = APIRouter(prefix="/admin/promo-codes", tags=["admin-promo-codes"])

# Discounts change revenue, so operations and finance manage them.
_PROMO_GUARD = require_roles(AdminRoleSlug.OPERATIONS_MANAGER, AdminRoleSlug.FINANCE_MANAGER)


@admin_promo_codes_router.get("", response_model=list[AdminPromoCodeResponse])
async def admin_list_promo_codes(
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: Annotated[AdminUser, Depends(_PROMO_GUARD)],
) -> list[AdminPromoCodeResponse]:
    return await list_admin_promo_codes(db)


@admin_promo_codes_router.post(
    "", response_model=AdminPromoCodeResponse, status_code=status.HTTP_201_CREATED
)
async def admin_create_promo_code(
    payload: AdminPromoCodeCreateRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_PROMO_GUARD)],
) -> AdminPromoCodeResponse:
    return await create_admin_promo_code(db, payload, admin=admin)


@admin_promo_codes_router.patch("/{promo_id}", response_model=AdminPromoCodeResponse)
async def admin_update_promo_code(
    promo_id: uuid.UUID,
    payload: AdminPromoCodeUpdateRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_PROMO_GUARD)],
) -> AdminPromoCodeResponse:
    return await update_admin_promo_code(db, promo_id, payload, admin=admin)


@admin_promo_codes_router.delete("/{promo_id}", status_code=status.HTTP_204_NO_CONTENT)
async def admin_delete_promo_code(
    promo_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_PROMO_GUARD)],
) -> None:
    await delete_admin_promo_code(db, promo_id, admin=admin)
