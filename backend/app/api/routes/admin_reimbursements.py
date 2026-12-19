"""Out-of-pocket staff expense reimbursement routes."""

from typing import Annotated

from fastapi import APIRouter, Depends, Query
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps.auth import get_current_admin, require_roles
from app.core.database import get_db
from app.models import AdminRoleSlug, AdminUser, StaffCapability
from app.schemas.reimbursements import (
    ReimbursementPayRequest,
    ReimbursementPayResponse,
    ReimbursementsListResponse,
    ReimbursementStaffOption,
    ReimbursementStateFilter,
)
from app.services.reimbursements import (
    list_reimbursement_staff,
    list_reimbursements,
    pay_reimbursements,
)

admin_reimbursements_router = APIRouter(
    prefix="/admin/reimbursements", tags=["admin-reimbursements"]
)

_FINANCE_GUARD = require_roles(AdminRoleSlug.FINANCE_MANAGER)
_EXPENSE_GUARD = require_roles(
    AdminRoleSlug.OPERATIONS_MANAGER,
    AdminRoleSlug.FINANCE_MANAGER,
    capability=StaffCapability.MANAGE_EXPENSES,
)


@admin_reimbursements_router.get("/staff", response_model=list[ReimbursementStaffOption])
async def admin_list_reimbursement_staff(
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_EXPENSE_GUARD)],
) -> list[ReimbursementStaffOption]:
    return await list_reimbursement_staff(db, admin=admin)


@admin_reimbursements_router.get("", response_model=ReimbursementsListResponse)
async def admin_list_reimbursements(
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(get_current_admin)],
    state: Annotated[ReimbursementStateFilter, Query()] = "open",
) -> ReimbursementsListResponse:
    return await list_reimbursements(db, admin=admin, state=state)


@admin_reimbursements_router.post("/pay", response_model=ReimbursementPayResponse)
async def admin_pay_reimbursements(
    payload: ReimbursementPayRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_FINANCE_GUARD)],
) -> ReimbursementPayResponse:
    return await pay_reimbursements(db, payload, admin=admin)
