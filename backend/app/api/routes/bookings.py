import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, Header, Query, Request, Response, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.integrations.whatsapp.client import NotificationGateway, get_notification_service
from app.schemas.booking import (
    BookingCancelRequest,
    BookingCreateRequest,
    BookingReservationResponse,
    PriceQuoteRequest,
    PriceQuoteResponse,
)
from app.services.booking import (
    cancel_booking_reservation,
    create_seat_reservation,
    get_booking_by_reference,
    quote_booking_price,
)
from app.services.waitlist import trigger_waitlist_notifications

bookings_router = APIRouter(prefix="/public/bookings", tags=["bookings"])


@bookings_router.post(
    "",
    response_model=BookingReservationResponse,
    status_code=status.HTTP_201_CREATED,
)
async def reserve_seats(
    payload: BookingCreateRequest,
    request: Request,
    response: Response,
    db: Annotated[AsyncSession, Depends(get_db)],
    idempotency_key: Annotated[str | None, Header(alias="Idempotency-Key")] = None,
) -> BookingReservationResponse:
    """Create a temporary atomic seat reservation for a departure batch."""
    client_ip = request.client.host if request.client else None
    booking_response, created = await create_seat_reservation(
        db,
        payload,
        idempotency_key=idempotency_key,
        client_ip=client_ip,
    )
    if not created:
        response.status_code = status.HTTP_200_OK
    return booking_response


@bookings_router.get("/{public_reference}", response_model=BookingReservationResponse)
async def lookup_booking(
    public_reference: str,
    db: Annotated[AsyncSession, Depends(get_db)],
    email: Annotated[str | None, Query(max_length=255)] = None,
    token: Annotated[str | None, Query(max_length=1024)] = None,
) -> BookingReservationResponse:
    """Retrieve a booking summary after verifying ownership via email or lookup token."""
    return await get_booking_by_reference(
        db,
        public_reference.strip().upper(),
        email=email,
        lookup_token=token,
    )


@bookings_router.post(
    "/{public_reference}/cancel",
    response_model=BookingReservationResponse,
)
async def cancel_reservation(
    public_reference: str,
    db: Annotated[AsyncSession, Depends(get_db)],
    notifier: Annotated[NotificationGateway, Depends(get_notification_service)],
    body: BookingCancelRequest | None = None,
    email: Annotated[str | None, Query(max_length=255)] = None,
    token: Annotated[str | None, Query(max_length=1024)] = None,
) -> BookingReservationResponse:
    """Cancel an unpaid seat reservation and release seats back to the batch."""
    cancelled = await cancel_booking_reservation(
        db,
        public_reference.strip().upper(),
        email=email,
        lookup_token=token,
        reason=body.reason if body else None,
    )
    # Released seats may let waitlisted travellers book.
    await trigger_waitlist_notifications(db, uuid.UUID(cancelled.batch.id), notifier=notifier)
    return cancelled


pricing_router = APIRouter(prefix="/public/pricing", tags=["bookings"])


@pricing_router.post("/quote", response_model=PriceQuoteResponse)
async def quote_price(
    payload: PriceQuoteRequest,
    request: Request,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> PriceQuoteResponse:
    """Live checkout breakdown: subtotal, group discount, promo discount, and total."""
    client_ip = request.client.host if request.client else None
    return await quote_booking_price(db, payload, client_ip=client_ip)
