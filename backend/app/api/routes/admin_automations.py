"""Admin routes for internal staff automation rules, dry-runs, and run history."""

import uuid
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Query, Response, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps.auth import require_roles
from app.core.database import get_db
from app.models import AdminRoleSlug, AdminUser
from app.schemas.analytics_automation import (
    AutomationDryRunResponse,
    AutomationMetaResponse,
    AutomationRuleCreateRequest,
    AutomationRuleResponse,
    AutomationRuleUpdateRequest,
    AutomationRunResponse,
)
from app.services.automations import (
    create_automation_rule,
    delete_automation_rule,
    dry_run_automation_rule,
    get_automation_meta,
    list_automation_rules,
    list_automation_runs,
    update_automation_rule,
)

admin_automations_router = APIRouter(prefix="/admin/automations", tags=["admin-automations"])

_READ_GUARD = require_roles(AdminRoleSlug.OPERATIONS_MANAGER)
_SUPER_GUARD = require_roles(AdminRoleSlug.SUPER_ADMIN)


@admin_automations_router.get("/meta", response_model=AutomationMetaResponse)
async def admin_automation_meta(
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: Annotated[AdminUser, Depends(_READ_GUARD)],
) -> AutomationMetaResponse:
    return await get_automation_meta(db)


@admin_automations_router.get("/rules", response_model=list[AutomationRuleResponse])
async def admin_list_automation_rules(
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: Annotated[AdminUser, Depends(_READ_GUARD)],
) -> list[AutomationRuleResponse]:
    return await list_automation_rules(db)


@admin_automations_router.post(
    "/rules", response_model=AutomationRuleResponse, status_code=status.HTTP_201_CREATED
)
async def admin_create_automation_rule(
    payload: AutomationRuleCreateRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_SUPER_GUARD)],
) -> AutomationRuleResponse:
    return await create_automation_rule(db, payload, admin=admin)


@admin_automations_router.patch("/rules/{rule_id}", response_model=AutomationRuleResponse)
async def admin_update_automation_rule(
    rule_id: uuid.UUID,
    payload: AutomationRuleUpdateRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_SUPER_GUARD)],
) -> AutomationRuleResponse:
    return await update_automation_rule(db, rule_id, payload, admin=admin)


@admin_automations_router.delete("/rules/{rule_id}", status_code=status.HTTP_204_NO_CONTENT)
async def admin_delete_automation_rule(
    rule_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_SUPER_GUARD)],
) -> Response:
    await delete_automation_rule(db, rule_id, admin=admin)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@admin_automations_router.post("/rules/{rule_id}/dry-run", response_model=AutomationDryRunResponse)
async def admin_dry_run_automation_rule(
    rule_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: Annotated[AdminUser, Depends(_READ_GUARD)],
) -> AutomationDryRunResponse:
    return await dry_run_automation_rule(db, rule_id)


@admin_automations_router.get("/runs", response_model=list[AutomationRunResponse])
async def admin_list_automation_runs(
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: Annotated[AdminUser, Depends(_READ_GUARD)],
    rule_id: Annotated[uuid.UUID | None, Query()] = None,
    status_filter: Annotated[
        Literal["DONE", "FAILED", "SKIPPED"] | None, Query(alias="status")
    ] = None,
    limit: int = Query(default=100, ge=1, le=200),
) -> list[AutomationRunResponse]:
    return await list_automation_runs(
        db, rule_id=rule_id, status_filter=status_filter, limit=limit
    )
