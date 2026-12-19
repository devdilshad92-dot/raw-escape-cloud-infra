import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, Header, Request, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps.auth import require_roles
from app.api.deps.booking_access import BookingEmail, BookingToken
from app.api.deps.idempotency import require_idempotency_key
from app.api.deps.rate_limit import limit_payment_calls
from app.core.database import get_db
from app.integrations.razorpay.client import RazorpayGateway, get_razorpay_gateway
from app.models import AdminRoleSlug, AdminUser, StaffCapability
from app.schemas.payment import (
    PaymentOrderCreateRequest,
    PaymentOrderResponse,
    PaymentVerifyRequest,
    PaymentVerifyResponse,
    RefundCreateRequest,
    RefundResponse,
    WebhookProcessResponse,
)
from app.services.payment import (
    create_payment_order,
    initiate_admin_refund,
    process_razorpay_webhook,
    retry_unconfirmed_refund,
    verify_payment_callback,
)

public_payments_router = APIRouter(prefix="/public/payments", tags=["payments"])
webhooks_router = APIRouter(prefix="/webhooks", tags=["webhooks"])
admin_payments_router = APIRouter(prefix="/admin/bookings", tags=["admin-payments"])

_REFUND_GUARD = require_roles(
    AdminRoleSlug.FINANCE_MANAGER, capability=StaffCapability.ISSUE_REFUNDS
)


@public_payments_router.post(
    "/order",
    dependencies=[Depends(limit_payment_calls)],
    response_model=PaymentOrderResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_order(
    payload: PaymentOrderCreateRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    gateway: Annotated[RazorpayGateway, Depends(get_razorpay_gateway)],
    email: BookingEmail = None,
    token: BookingToken = None,
) -> PaymentOrderResponse:
    """Create (or return existing) Razorpay payment order for an authorized reservation."""
    return await create_payment_order(
        db,
        booking_reference=payload.booking_reference,
        gateway=gateway,
        email=email,
        lookup_token=token,
    )


@public_payments_router.post(
    "/verify",
    response_model=PaymentVerifyResponse,
    dependencies=[Depends(limit_payment_calls)],
)
async def verify_payment(
    payload: PaymentVerifyRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    gateway: Annotated[RazorpayGateway, Depends(get_razorpay_gateway)],
    email: BookingEmail = None,
    token: BookingToken = None,
) -> PaymentVerifyResponse:
    """Verify Razorpay checkout signature and confirm only when gateway confirms capture."""
    return await verify_payment_callback(
        db,
        payload=payload,
        gateway=gateway,
        email=email,
        lookup_token=token,
    )


@webhooks_router.post("/razorpay", response_model=WebhookProcessResponse)
async def razorpay_webhook(
    request: Request,
    db: Annotated[AsyncSession, Depends(get_db)],
    x_razorpay_signature: Annotated[str | None, Header(alias="X-Razorpay-Signature")] = None,
    x_razorpay_event_id: Annotated[str | None, Header(alias="X-Razorpay-Event-Id")] = None,
) -> WebhookProcessResponse:
    """Verify raw-body webhook HMAC signature and process payment/refund events idempotently."""
    raw_body = await request.body()
    return await process_razorpay_webhook(
        db,
        raw_body=raw_body,
        signature=x_razorpay_signature,
        event_id_header=x_razorpay_event_id,
    )


@admin_payments_router.post(
    "/{booking_id}/refund",
    response_model=RefundResponse,
    status_code=status.HTTP_202_ACCEPTED,
)
async def request_booking_refund(
    booking_id: uuid.UUID,
    payload: RefundCreateRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    gateway: Annotated[RazorpayGateway, Depends(get_razorpay_gateway)],
    admin: Annotated[AdminUser, Depends(_REFUND_GUARD)],
    idempotency_key: Annotated[str, Depends(require_idempotency_key)],
) -> RefundResponse:
    """Initiate a Razorpay refund (restricted to Finance Manager / Super Admin)."""
    return await initiate_admin_refund(
        db,
        booking_id=booking_id,
        payload=payload,
        admin=admin,
        gateway=gateway,
        idempotency_key=idempotency_key,
    )


@admin_payments_router.post(
    "/{booking_id}/refunds/{refund_id}/retry",
    response_model=RefundResponse,
    status_code=status.HTTP_202_ACCEPTED,
)
async def retry_booking_refund(
    booking_id: uuid.UUID,
    refund_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    gateway: Annotated[RazorpayGateway, Depends(get_razorpay_gateway)],
    admin: Annotated[AdminUser, Depends(_REFUND_GUARD)],
) -> RefundResponse:
    """Ask Razorpay again for a saved refund it never confirmed; it can only be paid once."""
    return await retry_unconfirmed_refund(
        db, booking_id=booking_id, refund_id=refund_id, admin=admin, gateway=gateway
    )
