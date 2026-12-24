import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, Header, Request, Response, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps.booking_access import BookingEmail, BookingToken
from app.api.deps.rate_limit import limit_payment_calls
from app.core.database import get_db
from app.core.exceptions import NotFoundError
from app.integrations.razorpay.client import RazorpayGateway, get_razorpay_gateway
from app.integrations.s3.client import S3Presigner, get_s3_presigner
from app.integrations.whatsapp.client import NotificationGateway, get_notification_service
from app.models import Booking
from app.schemas.booking import (
    BalanceVerifyRequest,
    BookingCancelRequest,
    BookingCreateRequest,
    BookingReservationResponse,
    CustomerRosterUpdateRequest,
    EmergencyContactsUpdateRequest,
    PriceQuoteRequest,
    PriceQuoteResponse,
    SafetyProfileUpdateRequest,
)
from app.schemas.invitations import (
    GroupProgressResponse,
    InvitationCreateRequest,
    InvitationCreateResponse,
    InvitationListItem,
)
from app.schemas.media import (
    IdPhotoConfirmRequest,
    IdPhotoUploadRequest,
    IdPhotoUploadUrlResponse,
)
from app.schemas.payment import (
    AddonOrderRequest,
    AddonOrderResponse,
    AddonVerifyRequest,
    AddonVerifyResponse,
    PaymentOrderResponse,
)
from app.services.addons import create_addon_order, verify_addon_payment
from app.services.booking import (
    _is_authorized_for_booking,
    cancel_booking_reservation,
    create_seat_reservation,
    get_booking_by_reference,
    quote_booking_price,
    update_customer_roster,
    update_emergency_contacts,
    update_safety_profile,
)
from app.services.id_photos import confirm_id_photo_upload, issue_id_photo_upload_url
from app.services.invitations import (
    create_invitations_response,
    group_progress,
    list_invitations,
    revoke_invitation,
)
from app.services.payment import create_balance_order, verify_balance_payment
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
    email: BookingEmail = None,
    token: BookingToken = None,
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
    email: BookingEmail = None,
    token: BookingToken = None,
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


@bookings_router.put(
    "/{public_reference}/roster",
    response_model=BookingReservationResponse,
)
async def save_customer_roster(
    public_reference: str,
    payload: CustomerRosterUpdateRequest,
    request: Request,
    db: Annotated[AsyncSession, Depends(get_db)],
    token: BookingToken = None,
) -> BookingReservationResponse:
    """Customer adds or edits co-travellers via the booking share link (token required)."""
    return await update_customer_roster(
        db,
        public_reference.strip().upper(),
        payload,
        share_token=token,
        client_ip=request.client.host if request.client else None,
    )


async def _load_coordinator_booking(
    db: AsyncSession,
    public_reference: str,
    token: str | None,
) -> Booking:
    booking = (
        await db.execute(
            select(Booking).where(Booking.public_reference == public_reference.strip().upper())
        )
    ).scalar_one_or_none()
    if (
        booking is None
        or not token
        or not _is_authorized_for_booking(booking, email=None, lookup_token=token)
    ):
        raise NotFoundError("Booking was not found.")
    return booking


@bookings_router.post(
    "/{public_reference}/invitations",
    response_model=InvitationCreateResponse,
    status_code=status.HTTP_201_CREATED,
)
async def coordinator_create_invitations(
    public_reference: str,
    payload: InvitationCreateRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    response: Response,
    token: BookingToken = None,
) -> InvitationCreateResponse:
    response.headers["Cache-Control"] = "no-store"
    booking = await _load_coordinator_booking(db, public_reference, token)
    return await create_invitations_response(
        db,
        booking,
        count=payload.count,
        expires_in_days=payload.expires_in_days,
        labels=payload.labels,
        created_via="COORDINATOR",
        admin_id=None,
    )


@bookings_router.get(
    "/{public_reference}/invitations",
    response_model=list[InvitationListItem],
)
async def coordinator_list_invitations(
    public_reference: str,
    db: Annotated[AsyncSession, Depends(get_db)],
    token: BookingToken = None,
) -> list[InvitationListItem]:
    booking = await _load_coordinator_booking(db, public_reference, token)
    return await list_invitations(db, booking.id)


@bookings_router.post(
    "/{public_reference}/invitations/{invitation_id}/revoke",
    response_model=InvitationListItem,
)
async def coordinator_revoke_invitation(
    public_reference: str,
    invitation_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    token: BookingToken = None,
) -> InvitationListItem:
    booking = await _load_coordinator_booking(db, public_reference, token)
    return await revoke_invitation(db, booking.id, invitation_id)


@bookings_router.get(
    "/{public_reference}/group-progress",
    response_model=GroupProgressResponse,
)
async def coordinator_get_group_progress(
    public_reference: str,
    db: Annotated[AsyncSession, Depends(get_db)],
    token: BookingToken = None,
) -> GroupProgressResponse:
    booking = await _load_coordinator_booking(db, public_reference, token)
    return await group_progress(db, booking)


@bookings_router.post(
    "/{public_reference}/travelers/{traveler_id}/id-photo/upload-url",
    response_model=IdPhotoUploadUrlResponse,
)
async def create_id_photo_upload_url(
    public_reference: str,
    traveler_id: uuid.UUID,
    payload: IdPhotoUploadRequest,
    request: Request,
    db: Annotated[AsyncSession, Depends(get_db)],
    presigner: Annotated[S3Presigner, Depends(get_s3_presigner)],
    token: BookingToken = None,
) -> IdPhotoUploadUrlResponse:
    """Presigned PUT URL for a traveller's ID photo on a permit trek (share-link token)."""
    return await issue_id_photo_upload_url(
        db,
        public_reference.strip().upper(),
        traveler_id,
        payload,
        share_token=token,
        client_ip=request.client.host if request.client else None,
        presigner=presigner,
    )


@bookings_router.put(
    "/{public_reference}/travelers/{traveler_id}/id-photo",
    status_code=status.HTTP_204_NO_CONTENT,
)
async def confirm_id_photo(
    public_reference: str,
    traveler_id: uuid.UUID,
    payload: IdPhotoConfirmRequest,
    request: Request,
    db: Annotated[AsyncSession, Depends(get_db)],
    token: BookingToken = None,
) -> Response:
    """Record the uploaded ID photo on the traveller once the browser PUT succeeded."""
    await confirm_id_photo_upload(
        db,
        public_reference.strip().upper(),
        traveler_id,
        payload.object_key,
        share_token=token,
        client_ip=request.client.host if request.client else None,
    )
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@bookings_router.put(
    "/{public_reference}/emergency-contacts",
    response_model=BookingReservationResponse,
)
async def save_emergency_contacts(
    public_reference: str,
    payload: EmergencyContactsUpdateRequest,
    request: Request,
    db: Annotated[AsyncSession, Depends(get_db)],
    email: BookingEmail = None,
    token: BookingToken = None,
) -> BookingReservationResponse:
    """Add or change travellers' emergency contacts on a confirmed booking before departure."""
    return await update_emergency_contacts(
        db,
        public_reference.strip().upper(),
        payload,
        email=email,
        lookup_token=token,
        client_ip=request.client.host if request.client else None,
    )


@bookings_router.post(
    "/{public_reference}/addons/order",
    dependencies=[Depends(limit_payment_calls)],
    response_model=AddonOrderResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_gear_addon_order(
    public_reference: str,
    payload: AddonOrderRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    gateway: Annotated[RazorpayGateway, Depends(get_razorpay_gateway)],
    email: BookingEmail = None,
    token: BookingToken = None,
) -> AddonOrderResponse:
    """Open a Razorpay order for gear added to a confirmed booking before the trek starts."""
    return await create_addon_order(
        db,
        booking_reference=public_reference,
        payload=payload,
        gateway=gateway,
        email=email,
        lookup_token=token,
    )


@bookings_router.post(
    "/{public_reference}/addons/verify",
    dependencies=[Depends(limit_payment_calls)],
    response_model=AddonVerifyResponse,
)
async def verify_gear_addon_payment(
    public_reference: str,
    payload: AddonVerifyRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    gateway: Annotated[RazorpayGateway, Depends(get_razorpay_gateway)],
    email: BookingEmail = None,
    token: BookingToken = None,
) -> AddonVerifyResponse:
    """Add the gear once the signature checks out and Razorpay reports the capture."""
    return await verify_addon_payment(
        db,
        booking_reference=public_reference,
        payload=payload,
        gateway=gateway,
        email=email,
        lookup_token=token,
    )


@bookings_router.put(
    "/{public_reference}/safety-profile",
    response_model=BookingReservationResponse,
)
async def save_safety_profile(
    public_reference: str,
    payload: SafetyProfileUpdateRequest,
    request: Request,
    db: Annotated[AsyncSession, Depends(get_db)],
    email: BookingEmail = None,
    token: BookingToken = None,
) -> BookingReservationResponse:
    """Save emergency contact, blood group, medical notes, waiver, and co-traveler details."""
    return await update_safety_profile(
        db,
        public_reference.strip().upper(),
        payload,
        email=email,
        lookup_token=token,
        client_ip=request.client.host if request.client else None,
    )


@bookings_router.post(
    "/{public_reference}/balance/order",
    dependencies=[Depends(limit_payment_calls)],
    response_model=PaymentOrderResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_booking_balance_order(
    public_reference: str,
    db: Annotated[AsyncSession, Depends(get_db)],
    gateway: Annotated[RazorpayGateway, Depends(get_razorpay_gateway)],
    email: BookingEmail = None,
    token: BookingToken = None,
) -> PaymentOrderResponse:
    """Create a Razorpay order for the remaining balance due on an advance booking."""
    return await create_balance_order(
        db,
        booking_reference=public_reference,
        gateway=gateway,
        email=email,
        lookup_token=token,
    )


@bookings_router.post(
    "/{public_reference}/balance/verify",
    dependencies=[Depends(limit_payment_calls)],
    response_model=BookingReservationResponse,
)
async def verify_booking_balance_payment(
    public_reference: str,
    payload: BalanceVerifyRequest,
    db: Annotated[AsyncSession, Depends(get_db)],
    gateway: Annotated[RazorpayGateway, Depends(get_razorpay_gateway)],
    email: BookingEmail = None,
    token: BookingToken = None,
) -> BookingReservationResponse:
    """Verify Razorpay signature and capture status, then mark balance due as paid."""
    return await verify_balance_payment(
        db,
        booking_reference=public_reference,
        payload=payload,
        gateway=gateway,
        email=email,
        lookup_token=token,
    )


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
