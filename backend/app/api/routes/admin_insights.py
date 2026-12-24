"""Suggestions and checks calculated from existing records."""

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps.auth import require_roles
from app.core.clock import today_ist
from app.core.database import get_db
from app.models import AdminRoleSlug, AdminUser, StaffCapability
from app.schemas.insights import (
    BatchCostPlanResponse,
    CashFlowResponse,
    CostEstimatesRequest,
    DemandResponse,
    DepartureProjection,
    FinanceReviewResponse,
    FollowUpItem,
    InsightsConfig,
    LeaderSuggestion,
    LeadPrioritiesResponse,
    TodaySnapshot,
    TripQuality,
    WaitlistMatch,
)
from app.services.insights.content import data_quality
from app.services.insights.demand import get_demand
from app.services.insights.finance_review import cash_flow, finance_review
from app.services.insights.money import get_cost_plan, list_projections, save_cost_plan
from app.services.insights.sales import follow_ups, lead_priorities, waitlist_matches
from app.services.insights.settings import get_insights_config, update_insights_config
from app.services.insights.staffing import suggest_leaders
from app.services.insights.today import today_snapshot

admin_insights_router = APIRouter(prefix="/admin", tags=["admin-insights"])

_SUPER = require_roles(AdminRoleSlug.SUPER_ADMIN)
_OPS = Depends(require_roles(AdminRoleSlug.OPERATIONS_MANAGER))
_FINANCE = Depends(require_roles(AdminRoleSlug.FINANCE_MANAGER))
_CONTENT = Depends(
    require_roles(AdminRoleSlug.OPERATIONS_MANAGER, AdminRoleSlug.CONTENT_MANAGER)
)
# The same people who see a departure's profit and log its expenses.
_MONEY = require_roles(
    AdminRoleSlug.OPERATIONS_MANAGER,
    AdminRoleSlug.FINANCE_MANAGER,
    capability=StaffCapability.MANAGE_EXPENSES,
)
_OPS_OR_FINANCE = Depends(
    require_roles(AdminRoleSlug.OPERATIONS_MANAGER, AdminRoleSlug.FINANCE_MANAGER)
)
Db = Annotated[AsyncSession, Depends(get_db)]


@admin_insights_router.get(
    "/insights-settings", response_model=InsightsConfig, dependencies=[Depends(_SUPER)]
)
async def read_insights_settings(db: Db) -> InsightsConfig:
    return await get_insights_config(db)


@admin_insights_router.put("/insights-settings", response_model=InsightsConfig)
async def write_insights_settings(
    payload: InsightsConfig, db: Db, admin: Annotated[AdminUser, Depends(_SUPER)]
) -> InsightsConfig:
    return await update_insights_config(db, payload, admin=admin)


@admin_insights_router.get(
    "/insights/projections",
    response_model=list[DepartureProjection],
    dependencies=[Depends(_MONEY)],
)
async def read_projections(db: Db) -> list[DepartureProjection]:
    return await list_projections(db, today=today_ist())


@admin_insights_router.get(
    "/batches/{batch_id}/cost-estimates",
    response_model=BatchCostPlanResponse,
    dependencies=[Depends(_MONEY)],
)
async def read_cost_plan(batch_id: uuid.UUID, db: Db) -> BatchCostPlanResponse:
    return await get_cost_plan(db, batch_id)


@admin_insights_router.put(
    "/batches/{batch_id}/cost-estimates", response_model=BatchCostPlanResponse
)
async def write_cost_plan(
    batch_id: uuid.UUID,
    payload: CostEstimatesRequest,
    db: Db,
    admin: Annotated[AdminUser, Depends(_MONEY)],
) -> BatchCostPlanResponse:
    return await save_cost_plan(db, batch_id, payload, admin=admin)


@admin_insights_router.get("/insights/today", response_model=TodaySnapshot)
async def read_today(
    db: Db,
    admin: Annotated[
        AdminUser,
        Depends(require_roles(AdminRoleSlug.OPERATIONS_MANAGER, AdminRoleSlug.FINANCE_MANAGER)),
    ],
) -> TodaySnapshot:
    return await today_snapshot(db, admin=admin)


@admin_insights_router.get(
    "/insights/demand", response_model=DemandResponse, dependencies=[_OPS_OR_FINANCE]
)
async def read_demand(db: Db) -> DemandResponse:
    return await get_demand(db)


@admin_insights_router.get(
    "/insights/waitlist-matches", response_model=list[WaitlistMatch], dependencies=[_OPS]
)
async def read_waitlist_matches(db: Db) -> list[WaitlistMatch]:
    return await waitlist_matches(db)


@admin_insights_router.get(
    "/insights/lead-priorities", response_model=LeadPrioritiesResponse, dependencies=[_OPS]
)
async def read_lead_priorities(db: Db) -> LeadPrioritiesResponse:
    return await lead_priorities(db)


@admin_insights_router.get(
    "/insights/follow-ups", response_model=list[FollowUpItem], dependencies=[_OPS]
)
async def read_follow_ups(db: Db) -> list[FollowUpItem]:
    return await follow_ups(db)


@admin_insights_router.get(
    "/finance/review", response_model=FinanceReviewResponse, dependencies=[_FINANCE]
)
async def read_finance_review(db: Db) -> FinanceReviewResponse:
    return await finance_review(db)


@admin_insights_router.get(
    "/finance/cash-flow", response_model=CashFlowResponse, dependencies=[_FINANCE]
)
async def read_cash_flow(db: Db) -> CashFlowResponse:
    return await cash_flow(db)


@admin_insights_router.get(
    "/batches/{batch_id}/leader-suggestions",
    response_model=list[LeaderSuggestion],
    dependencies=[_OPS],
)
async def read_leader_suggestions(batch_id: uuid.UUID, db: Db) -> list[LeaderSuggestion]:
    return await suggest_leaders(db, batch_id)


@admin_insights_router.get(
    "/data-quality", response_model=list[TripQuality], dependencies=[_CONTENT]
)
async def read_data_quality(db: Db) -> list[TripQuality]:
    return await data_quality(db)
