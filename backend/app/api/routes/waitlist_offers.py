from typing import Annotated

from fastapi import APIRouter, Depends, Request, Response
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.integrations.whatsapp.client import NotificationGateway, get_notification_service
from app.schemas.waitlist import (
    WaitlistOfferAcceptRequest,
    WaitlistOfferAcceptResponse,
    WaitlistOfferPublicResponse,
    WaitlistOfferTokenRequest,
)
from app.services.waitlist import accept_offer, decline_offer, resolve_offer

public_waitlist_offers_router = APIRouter(
    prefix="/public/waitlist-offers", tags=["waitlist-offers"]
)


@public_waitlist_offers_router.post("/resolve", response_model=WaitlistOfferPublicResponse)
async def resolve_waitlist_offer(
    payload: WaitlistOfferTokenRequest,
    request: Request,
    response: Response,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> WaitlistOfferPublicResponse:
    """Resolve a waitlist offer token from the JSON body (never in URL)."""
    response.headers["Cache-Control"] = "no-store"
    client_ip = request.client.host if request.client else None
    return await resolve_offer(db, payload.token, client_ip=client_ip)


@public_waitlist_offers_router.post("/accept", response_model=WaitlistOfferAcceptResponse)
async def accept_waitlist_offer(
    payload: WaitlistOfferAcceptRequest,
    request: Request,
    response: Response,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> WaitlistOfferAcceptResponse:
    """Convert an active waitlist offer hold into a normal RESERVED website booking."""
    response.headers["Cache-Control"] = "no-store"
    client_ip = request.client.host if request.client else None
    return await accept_offer(
        db,
        payload.token,
        accepted_policy_id=payload.accepted_policy_id,
        package_id=payload.package_id,
        client_ip=client_ip,
    )


@public_waitlist_offers_router.post("/decline", response_model=WaitlistOfferPublicResponse)
async def decline_waitlist_offer(
    payload: WaitlistOfferTokenRequest,
    request: Request,
    response: Response,
    db: Annotated[AsyncSession, Depends(get_db)],
    notifier: Annotated[NotificationGateway, Depends(get_notification_service)],
) -> WaitlistOfferPublicResponse:
    """Decline a waitlist offer, releasing its hold and offering the seats to the next person."""
    response.headers["Cache-Control"] = "no-store"
    client_ip = request.client.host if request.client else None
    return await decline_offer(db, payload.token, notifier=notifier, client_ip=client_ip)
