"""Local-only dev routes for simulating Razorpay payment outcomes."""

import uuid
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Response
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.integrations.razorpay.simulator import simulate
from app.schemas.public import CamelModel
from app.services.payment import process_razorpay_webhook

dev_payments_router = APIRouter(
    prefix="/api/dev/payment-simulator",
    tags=["dev-payment-simulator"],
)


class SimulatePaymentRequest(CamelModel):
    outcome: Literal["captured", "failed"]
    send_webhook: bool = True
    duplicate_webhook: bool = False


class SimulatePaymentResponse(CamelModel):
    callback: dict[str, str] | None = None
    webhook_results: list[str]


@dev_payments_router.post("/{order_id}", response_model=SimulatePaymentResponse)
async def simulate_payment(
    order_id: str,
    payload: SimulatePaymentRequest,
    response: Response,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> SimulatePaymentResponse:
    """Trigger a simulated Razorpay capture/failure and optionally fire signed webhooks."""
    response.headers["Cache-Control"] = "no-store"
    callback, raw_body, signature = simulate(order_id, payload.outcome)

    webhook_results: list[str] = []
    if payload.send_webhook:
        event_id = f"evt_sim_{uuid.uuid4().hex}"
        first = await process_razorpay_webhook(
            db,
            raw_body=raw_body,
            signature=signature,
            event_id_header=event_id,
        )
        webhook_results.append(first.status)
        if payload.duplicate_webhook:
            second = await process_razorpay_webhook(
                db,
                raw_body=raw_body,
                signature=signature,
                event_id_header=event_id,
            )
            webhook_results.append(second.status)

    return SimulatePaymentResponse(callback=callback, webhook_results=webhook_results)
