import uuid
from typing import Annotated

from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps.auth import require_roles
from app.core.database import get_db
from app.models import AdminRoleSlug, AdminUser
from app.schemas.customers import (
    CustomerDetailResponse,
    CustomerMergeCandidate,
    CustomerMergeRequest,
    CustomerMergeResponse,
    CustomerSearchRequest,
    CustomerSearchResponse,
    CustomerUpdateRequest,
)
from app.services.customers import (
    get_customer_detail,
    list_customer_tags,
    list_merge_candidates,
    merge_customers,
    search_customers,
    update_customer,
)

admin_customers_router = APIRouter(prefix="/admin/customers", tags=["admin-customers"])

_OPS_GUARD = require_roles(AdminRoleSlug.OPERATIONS_MANAGER)


@admin_customers_router.post("/search", response_model=CustomerSearchResponse)
async def admin_search_customers(
    payload: CustomerSearchRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: Annotated[AdminUser, Depends(_OPS_GUARD)],
) -> CustomerSearchResponse:
    return await search_customers(db, payload)


@admin_customers_router.get("/tags", response_model=list[str])
async def admin_list_customer_tags(
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: Annotated[AdminUser, Depends(_OPS_GUARD)],
) -> list[str]:
    return await list_customer_tags(db)


@admin_customers_router.get("/{customer_id}", response_model=CustomerDetailResponse)
async def admin_get_customer(
    customer_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: Annotated[AdminUser, Depends(_OPS_GUARD)],
) -> CustomerDetailResponse:
    return await get_customer_detail(db, customer_id)


@admin_customers_router.patch("/{customer_id}", response_model=CustomerDetailResponse)
async def admin_update_customer(
    customer_id: uuid.UUID,
    payload: CustomerUpdateRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_OPS_GUARD)],
) -> CustomerDetailResponse:
    return await update_customer(db, customer_id, payload, admin=admin)


@admin_customers_router.get(
    "/{customer_id}/merge-candidates", response_model=list[CustomerMergeCandidate]
)
async def admin_customer_merge_candidates(
    customer_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: Annotated[AdminUser, Depends(_OPS_GUARD)],
) -> list[CustomerMergeCandidate]:
    return await list_merge_candidates(db, customer_id)


@admin_customers_router.post("/{customer_id}/merge", response_model=CustomerMergeResponse)
async def admin_merge_customers(
    customer_id: uuid.UUID,
    payload: CustomerMergeRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_OPS_GUARD)],
) -> CustomerMergeResponse:
    return await merge_customers(db, customer_id, payload, admin=admin)
