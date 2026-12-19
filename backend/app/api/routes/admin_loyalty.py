"""Admin routes for loyalty settings (super admin only) and manual adjustments."""

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps.auth import require_roles
from app.core.database import get_db
from app.models import AdminUser
from app.schemas.loyalty import (
    LoyaltyAdjustRequest,
    LoyaltyAdjustResponse,
    LoyaltyConfig,
)
from app.services.loyalty import (
    adjust_customer_loyalty,
    get_loyalty_config,
    update_loyalty_config,
)

admin_loyalty_router = APIRouter(prefix="/admin/loyalty", tags=["admin-loyalty"])

# No roles listed => Super Admin only.
_SUPER_GUARD = require_roles()


@admin_loyalty_router.get("/settings", response_model=LoyaltyConfig)
async def admin_get_loyalty_settings(
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: Annotated[AdminUser, Depends(_SUPER_GUARD)],
) -> LoyaltyConfig:
    return await get_loyalty_config(db)


@admin_loyalty_router.put("/settings", response_model=LoyaltyConfig)
async def admin_update_loyalty_settings(
    payload: LoyaltyConfig,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_SUPER_GUARD)],
) -> LoyaltyConfig:
    return await update_loyalty_config(db, payload, admin=admin)


@admin_loyalty_router.post(
    "/customers/{customer_id}/adjust", response_model=LoyaltyAdjustResponse
)
async def admin_adjust_customer_loyalty(
    customer_id: uuid.UUID,
    payload: LoyaltyAdjustRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_SUPER_GUARD)],
) -> LoyaltyAdjustResponse:
    return await adjust_customer_loyalty(db, customer_id, payload, admin=admin)
