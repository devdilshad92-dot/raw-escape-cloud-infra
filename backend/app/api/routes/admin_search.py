from typing import Annotated

from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps.auth import get_current_admin, require_roles
from app.core.database import get_db
from app.models import AdminRoleSlug, AdminUser
from app.schemas.admin_search import (
    AdminSearchRequest,
    AdminSearchResponse,
    CustomerLookupRequest,
    CustomerLookupResponse,
)
from app.services.admin_search import lookup_customer_by_phone, search_admin

admin_search_router = APIRouter(prefix="/admin", tags=["admin-search"])

_OPS_GUARD = require_roles(AdminRoleSlug.OPERATIONS_MANAGER)


@admin_search_router.post("/search", response_model=AdminSearchResponse)
async def admin_global_search(
    payload: AdminSearchRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(get_current_admin)],
) -> AdminSearchResponse:
    return await search_admin(db, payload, admin=admin)


@admin_search_router.post("/customers/lookup", response_model=CustomerLookupResponse)
async def admin_customer_lookup(
    payload: CustomerLookupRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: Annotated[AdminUser, Depends(_OPS_GUARD)],
) -> CustomerLookupResponse:
    return await lookup_customer_by_phone(db, payload)
