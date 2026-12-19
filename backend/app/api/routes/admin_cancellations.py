"""Cancellation policy versions, and cancelling some or all seats of a booking."""

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps.auth import require_roles
from app.api.deps.idempotency import require_idempotency_key
from app.core.database import get_db
from app.integrations.whatsapp.client import NotificationGateway, get_notification_service
from app.models import AdminRoleSlug, AdminUser
from app.schemas.cancellation import (
    BookingCancellationResponse,
    CancellationConfirmRequest,
    CancellationConfirmResponse,
    CancellationPolicyPublishRequest,
    CancellationPolicyResponse,
    CancellationPolicyWriteRequest,
    CancellationPreviewRequest,
    CancellationQuoteResponse,
)
from app.services.cancellation_policies import (
    delete_draft,
    list_policies,
    publish_policy,
    retire_policy,
    save_draft,
)
from app.services.cancellations import (
    confirm_cancellation,
    list_booking_cancellations,
    preview_cancellation,
)
from app.services.waitlist import trigger_waitlist_notifications

admin_cancellations_router = APIRouter(prefix="/admin", tags=["admin-cancellations"])

_SUPER_ADMIN_GUARD = require_roles(AdminRoleSlug.SUPER_ADMIN)
_OPS_GUARD = require_roles(AdminRoleSlug.OPERATIONS_MANAGER)
_OPS_OR_FINANCE_GUARD = require_roles(
    AdminRoleSlug.OPERATIONS_MANAGER, AdminRoleSlug.FINANCE_MANAGER
)
_POLICIES = "/cancellation-policies"

Db = Annotated[AsyncSession, Depends(get_db)]
SuperAdmin = Annotated[AdminUser, Depends(_SUPER_ADMIN_GUARD)]
OpsAdmin = Annotated[AdminUser, Depends(_OPS_GUARD)]


@admin_cancellations_router.get(
    _POLICIES,
    response_model=list[CancellationPolicyResponse],
    dependencies=[Depends(_OPS_OR_FINANCE_GUARD)],
)
async def admin_list_policies(db: Db) -> list[CancellationPolicyResponse]:
    return await list_policies(db)


@admin_cancellations_router.post(
    _POLICIES, response_model=CancellationPolicyResponse, status_code=status.HTTP_201_CREATED
)
async def admin_create_policy_draft(
    payload: CancellationPolicyWriteRequest, db: Db, admin: SuperAdmin
) -> CancellationPolicyResponse:
    return await save_draft(db, payload, admin=admin)


@admin_cancellations_router.put(
    _POLICIES + "/{policy_id}", response_model=CancellationPolicyResponse
)
async def admin_update_policy_draft(
    policy_id: uuid.UUID, payload: CancellationPolicyWriteRequest, db: Db, admin: SuperAdmin
) -> CancellationPolicyResponse:
    return await save_draft(db, payload, admin=admin, policy_id=policy_id)


@admin_cancellations_router.delete(
    _POLICIES + "/{policy_id}", status_code=status.HTTP_204_NO_CONTENT
)
async def admin_delete_policy_draft(policy_id: uuid.UUID, db: Db, admin: SuperAdmin) -> None:
    await delete_draft(db, policy_id, admin=admin)


@admin_cancellations_router.post(
    _POLICIES + "/{policy_id}/publish", response_model=CancellationPolicyResponse
)
async def admin_publish_policy(
    policy_id: uuid.UUID, payload: CancellationPolicyPublishRequest, db: Db, admin: SuperAdmin
) -> CancellationPolicyResponse:
    return await publish_policy(db, policy_id, payload, admin=admin)


@admin_cancellations_router.post(
    _POLICIES + "/{policy_id}/retire", response_model=CancellationPolicyResponse
)
async def admin_retire_policy(
    policy_id: uuid.UUID, db: Db, admin: SuperAdmin
) -> CancellationPolicyResponse:
    return await retire_policy(db, policy_id, admin=admin)


@admin_cancellations_router.get(
    "/bookings/{booking_id}/cancellations",
    response_model=list[BookingCancellationResponse],
    dependencies=[Depends(_OPS_OR_FINANCE_GUARD)],
)
async def admin_list_booking_cancellations(
    booking_id: uuid.UUID, db: Db
) -> list[BookingCancellationResponse]:
    return await list_booking_cancellations(db, booking_id)


@admin_cancellations_router.post(
    "/bookings/{booking_id}/cancellations/preview",
    response_model=CancellationQuoteResponse,
    dependencies=[Depends(_OPS_OR_FINANCE_GUARD)],
)
async def admin_preview_cancellation(
    booking_id: uuid.UUID, payload: CancellationPreviewRequest, db: Db
) -> CancellationQuoteResponse:
    """Show what cancelling these seats would cost and return, without changing anything."""
    return await preview_cancellation(db, booking_id, payload)


@admin_cancellations_router.post(
    "/bookings/{booking_id}/cancellations", response_model=CancellationConfirmResponse
)
async def admin_confirm_cancellation(
    booking_id: uuid.UUID,
    payload: CancellationConfirmRequest,
    db: Db,
    admin: OpsAdmin,
    key: Annotated[str, Depends(require_idempotency_key)],
    notifier: Annotated[NotificationGateway, Depends(get_notification_service)],
) -> CancellationConfirmResponse:
    result, batch_id = await confirm_cancellation(
        db, booking_id, payload, idempotency_key=key, admin=admin
    )
    if not result.idempotent_replay:
        await trigger_waitlist_notifications(db, batch_id, notifier=notifier)
    return result
