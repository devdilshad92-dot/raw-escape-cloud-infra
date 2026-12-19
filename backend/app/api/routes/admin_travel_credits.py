"""Travel credit, moving seats between departures, and gear handover."""

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, Query
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps.auth import require_roles
from app.api.deps.idempotency import require_idempotency_key
from app.core.database import get_db
from app.integrations.whatsapp.client import NotificationGateway, get_notification_service
from app.models import AdminRoleSlug, AdminUser, StaffCapability
from app.schemas.travel_credit import (
    BookingCreditsResponse,
    BookingMoveConfirmRequest,
    BookingMoveQuoteResponse,
    BookingMoveRequest,
    BookingMoveResponse,
    GearFulfilmentLine,
    GearFulfilmentRequest,
    MovedMoneyReturnResponse,
    ReasonRequest,
    TravelCreditConfig,
    TravelCreditIssueRequest,
    TravelCreditListResponse,
    TravelCreditRedeemRequest,
    TravelCreditResponse,
    TravelCreditRestoreRequest,
)
from app.services.booking_moves import (
    confirm_move,
    list_gear,
    preview_move,
    return_moved_money,
    set_gear_status,
)
from app.services.travel_credits import (
    booking_credits,
    cancel_credit,
    get_travel_credit_config,
    issue_credit,
    list_credits,
    redeem_credit,
    restore_credit,
    update_travel_credit_config,
)
from app.services.waitlist import trigger_waitlist_notifications

admin_travel_credits_router = APIRouter(prefix="/admin", tags=["admin-travel-credits"])

_OPS = require_roles(AdminRoleSlug.OPERATIONS_MANAGER)
_OPS_OR_FINANCE = require_roles(AdminRoleSlug.OPERATIONS_MANAGER, AdminRoleSlug.FINANCE_MANAGER)
_FIELD = require_roles(AdminRoleSlug.OPERATIONS_MANAGER, AdminRoleSlug.TREK_LEADER)
# The same permission as refunds: both return the customer's money.
_REFUND = require_roles(AdminRoleSlug.FINANCE_MANAGER, capability=StaffCapability.ISSUE_REFUNDS)

Db = Annotated[AsyncSession, Depends(get_db)]
Key = Annotated[str, Depends(require_idempotency_key)]
SuperAdmin = Annotated[AdminUser, Depends(require_roles(AdminRoleSlug.SUPER_ADMIN))]
OpsAdmin = Annotated[AdminUser, Depends(_OPS)]
OpsOrFinance = Annotated[AdminUser, Depends(_OPS_OR_FINANCE)]
RefundAdmin = Annotated[AdminUser, Depends(_REFUND)]
FieldAdmin = Annotated[AdminUser, Depends(_FIELD)]
_BOOKING = "/bookings/{booking_id}"


@admin_travel_credits_router.get(
    "/travel-credit-settings",
    response_model=TravelCreditConfig,
    dependencies=[Depends(_OPS_OR_FINANCE)],
)
async def admin_get_credit_settings(db: Db) -> TravelCreditConfig:
    return await get_travel_credit_config(db)


@admin_travel_credits_router.put("/travel-credit-settings", response_model=TravelCreditConfig)
async def admin_update_credit_settings(
    payload: TravelCreditConfig, db: Db, admin: SuperAdmin
) -> TravelCreditConfig:
    return await update_travel_credit_config(db, payload, admin=admin)


@admin_travel_credits_router.get(
    "/travel-credits",
    response_model=TravelCreditListResponse,
    dependencies=[Depends(_OPS_OR_FINANCE)],
)
async def admin_list_credits(
    db: Db,
    limit: Annotated[int, Query(ge=1, le=200)] = 100,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> TravelCreditListResponse:
    return await list_credits(db, limit=limit, offset=offset)


@admin_travel_credits_router.post(
    "/travel-credits/{credit_id}/cancel", response_model=TravelCreditResponse
)
async def admin_cancel_credit(
    credit_id: uuid.UUID, payload: ReasonRequest, db: Db, admin: RefundAdmin
) -> TravelCreditResponse:
    return await cancel_credit(db, credit_id, reason=payload.reason, admin=admin)


@admin_travel_credits_router.get(
    _BOOKING + "/travel-credits",
    response_model=BookingCreditsResponse,
    dependencies=[Depends(_OPS_OR_FINANCE)],
)
async def admin_booking_credits(booking_id: uuid.UUID, db: Db) -> BookingCreditsResponse:
    return await booking_credits(db, booking_id)


@admin_travel_credits_router.post(
    _BOOKING + "/travel-credits", response_model=BookingCreditsResponse
)
async def admin_issue_credit(
    booking_id: uuid.UUID, payload: TravelCreditIssueRequest, db: Db, admin: RefundAdmin, key: Key
) -> BookingCreditsResponse:
    return await issue_credit(db, booking_id, payload, idempotency_key=key, admin=admin)


@admin_travel_credits_router.post(
    _BOOKING + "/travel-credits/redeem", response_model=BookingCreditsResponse
)
async def admin_redeem_credit(
    booking_id: uuid.UUID, payload: TravelCreditRedeemRequest, db: Db, admin: OpsOrFinance, key: Key
) -> BookingCreditsResponse:
    return await redeem_credit(
        db,
        booking_id,
        credit_id=payload.credit_id,
        amount_inr=payload.amount_inr,
        idempotency_key=key,
        admin=admin,
    )


@admin_travel_credits_router.post(
    _BOOKING + "/travel-credits/restore", response_model=BookingCreditsResponse
)
async def admin_restore_credit(
    booking_id: uuid.UUID, payload: TravelCreditRestoreRequest, db: Db, admin: OpsOrFinance
) -> BookingCreditsResponse:
    return await restore_credit(db, booking_id, credit_id=payload.credit_id, admin=admin)


@admin_travel_credits_router.post(
    _BOOKING + "/moves/preview",
    response_model=BookingMoveQuoteResponse,
    dependencies=[Depends(_OPS)],
)
async def admin_preview_move(
    booking_id: uuid.UUID, payload: BookingMoveRequest, db: Db
) -> BookingMoveQuoteResponse:
    """Show the price and money effect of moving these seats, without changing anything."""
    return await preview_move(db, booking_id, payload)


@admin_travel_credits_router.post(_BOOKING + "/moves", response_model=BookingMoveResponse)
async def admin_confirm_move(
    booking_id: uuid.UUID,
    payload: BookingMoveConfirmRequest,
    db: Db,
    admin: OpsAdmin,
    key: Key,
    notifier: Annotated[NotificationGateway, Depends(get_notification_service)],
) -> BookingMoveResponse:
    result, left_batch_id = await confirm_move(
        db, booking_id, payload, idempotency_key=key, admin=admin
    )
    if not result.idempotent_replay:
        await trigger_waitlist_notifications(db, left_batch_id, notifier=notifier)
    return result


@admin_travel_credits_router.post(
    _BOOKING + "/cancellations/{cancellation_id}/return-moved-money",
    response_model=MovedMoneyReturnResponse,
)
async def admin_return_moved_money(
    booking_id: uuid.UUID, cancellation_id: uuid.UUID, db: Db, admin: RefundAdmin
) -> MovedMoneyReturnResponse:
    return await return_moved_money(db, booking_id, cancellation_id, admin=admin)


@admin_travel_credits_router.get(_BOOKING + "/gear", response_model=list[GearFulfilmentLine])
async def admin_list_gear(
    booking_id: uuid.UUID, db: Db, admin: FieldAdmin
) -> list[GearFulfilmentLine]:
    return await list_gear(db, booking_id, admin=admin)


@admin_travel_credits_router.put(_BOOKING + "/gear", response_model=list[GearFulfilmentLine])
async def admin_set_gear_status(
    booking_id: uuid.UUID, payload: GearFulfilmentRequest, db: Db, admin: FieldAdmin
) -> list[GearFulfilmentLine]:
    return await set_gear_status(db, booking_id, payload, admin=admin)
