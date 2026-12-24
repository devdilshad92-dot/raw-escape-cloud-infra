import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, Response
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps.auth import require_roles
from app.core.database import get_db
from app.models import AdminRoleSlug, AdminUser
from app.schemas.payment_schedule import PaymentScheduleResponse, PaymentScheduleUpdateRequest
from app.services.payment_schedule import get_payment_schedule, replace_payment_schedule

admin_payment_schedule_router = APIRouter(prefix="/admin", tags=["admin-payment-schedule"])

# Collections are agreed by sales and chased by finance; trek leaders do not see terms.
_GUARD = require_roles(AdminRoleSlug.OPERATIONS_MANAGER, AdminRoleSlug.FINANCE_MANAGER)


@admin_payment_schedule_router.get(
    "/bookings/{booking_id}/payment-schedule", response_model=PaymentScheduleResponse
)
async def admin_get_payment_schedule(
    booking_id: uuid.UUID,
    response: Response,
    db: Annotated[AsyncSession, Depends(get_db)],
    _admin: Annotated[AdminUser, Depends(_GUARD)],
) -> PaymentScheduleResponse:
    response.headers["Cache-Control"] = "no-store"
    return await get_payment_schedule(db, booking_id)


@admin_payment_schedule_router.put(
    "/bookings/{booking_id}/payment-schedule", response_model=PaymentScheduleResponse
)
async def admin_replace_payment_schedule(
    booking_id: uuid.UUID,
    payload: PaymentScheduleUpdateRequest,
    response: Response,
    db: Annotated[AsyncSession, Depends(get_db)],
    admin: Annotated[AdminUser, Depends(_GUARD)],
) -> PaymentScheduleResponse:
    response.headers["Cache-Control"] = "no-store"
    return await replace_payment_schedule(db, booking_id, payload, admin=admin)
