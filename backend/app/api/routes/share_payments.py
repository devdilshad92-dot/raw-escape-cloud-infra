from typing import Annotated

from fastapi import APIRouter, Depends, Request, Response
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.integrations.razorpay.client import RazorpayGateway, get_razorpay_gateway
from app.schemas.payment import PaymentOrderResponse
from app.schemas.split_payments import (
    SharePaymentPublic,
    ShareTokenRequest,
    ShareVerifyRequest,
)
from app.services.split_payments import (
    create_share_order,
    resolve_share_link,
    verify_share_payment,
)

public_share_payments_router = APIRouter(prefix="/public/share-payments", tags=["share-payments"])


@public_share_payments_router.post("/resolve", response_model=SharePaymentPublic)
async def public_resolve_share_link(
    payload: ShareTokenRequest,
    request: Request,
    response: Response,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> SharePaymentPublic:
    """Resolve a private share payment link token from the JSON body."""
    response.headers["Cache-Control"] = "no-store"
    client_ip = request.client.host if request.client else None
    return await resolve_share_link(db, payload.token, client_ip=client_ip)


@public_share_payments_router.post("/order", response_model=PaymentOrderResponse)
async def public_create_share_order(
    payload: ShareTokenRequest,
    request: Request,
    response: Response,
    db: Annotated[AsyncSession, Depends(get_db)],
    gateway: Annotated[RazorpayGateway, Depends(get_razorpay_gateway)],
) -> PaymentOrderResponse:
    """Create or reuse a Razorpay order for one traveller share's remaining due."""
    response.headers["Cache-Control"] = "no-store"
    client_ip = request.client.host if request.client else None
    return await create_share_order(db, payload.token, gateway=gateway, client_ip=client_ip)


@public_share_payments_router.post("/verify", response_model=SharePaymentPublic)
async def public_verify_share_payment(
    payload: ShareVerifyRequest,
    request: Request,
    response: Response,
    db: Annotated[AsyncSession, Depends(get_db)],
    gateway: Annotated[RazorpayGateway, Depends(get_razorpay_gateway)],
) -> SharePaymentPublic:
    """Verify Razorpay signature and capture status, returning the refreshed share view."""
    response.headers["Cache-Control"] = "no-store"
    client_ip = request.client.host if request.client else None
    return await verify_share_payment(
        db, payload.token, payload, gateway=gateway, client_ip=client_ip
    )
