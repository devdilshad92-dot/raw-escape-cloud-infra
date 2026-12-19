"""Customer portal sessions (enumeration-safe reference+email verification) and change requests."""

import hmac
import re
import uuid
from datetime import UTC, datetime

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.clock import today_ist
from app.core.exceptions import ConflictError, NotFoundError, UnauthorizedError
from app.core.phone import to_e164
from app.core.rate_limit import portal_session_rate_limiter
from app.core.security import create_booking_lookup_token, create_portal_session_token
from app.models import (
    AdminRole,
    AdminRoleSlug,
    AdminUser,
    AuditLog,
    Batch,
    Booking,
    BookingStatus,
    ChangeRequest,
    ChangeRequestStatus,
)
from app.schemas.portal import (
    AdminChangeRequestResponse,
    AdminChangeRequestUpdateRequest,
    ChangeRequestCreateRequest,
    ChangeRequestResponse,
    PortalSessionRequest,
    PortalSessionResponse,
    PortalTripSummary,
)
from app.services.notifications import notify

_PORTAL_AUTH_ERROR = "Invalid booking reference or email."
_PORTAL_IP_MAX_ATTEMPTS = 10
_PORTAL_REF_MAX_ATTEMPTS = 5
_PORTAL_WINDOW_SECONDS = 900  # 15 minutes
_REQUESTABLE_STATUSES = {
    BookingStatus.CONFIRMED.value,
    BookingStatus.PARTIALLY_REFUNDED.value,
}
_ADMIN_LIST_LIMIT = 200
_DIGITS = re.compile(r"\D+")


def _normalize_phone(raw: str | None) -> str:
    if not raw:
        return ""
    e164 = to_e164(raw)
    if e164:
        return e164
    return _DIGITS.sub("", raw)


async def create_portal_session(
    db: AsyncSession,
    payload: PortalSessionRequest,
    *,
    client_ip: str | None,
) -> PortalSessionResponse:
    """Verify booking reference + email and issue a 30-minute portal session token.

    Every failure returns the exact same 401 message so callers cannot enumerate references.
    """
    ref = payload.public_reference.strip().upper()
    email = payload.email.strip().lower()

    portal_session_rate_limiter.check(
        f"portal:ip:{client_ip or 'unknown'}",
        max_attempts=_PORTAL_IP_MAX_ATTEMPTS,
        window_seconds=_PORTAL_WINDOW_SECONDS,
    )
    portal_session_rate_limiter.check(
        f"portal:ref:{ref}",
        max_attempts=_PORTAL_REF_MAX_ATTEMPTS,
        window_seconds=_PORTAL_WINDOW_SECONDS,
    )

    booking = await db.scalar(select(Booking).where(Booking.public_reference == ref))
    if booking is None:
        raise UnauthorizedError(_PORTAL_AUTH_ERROR)

    stored_email = (booking.lead_email or "").strip().lower()
    if not hmac.compare_digest(email.encode(), stored_email.encode()):
        raise UnauthorizedError(_PORTAL_AUTH_ERROR)

    phone_norm = _normalize_phone(booking.lead_phone)
    if not phone_norm:
        raise UnauthorizedError(_PORTAL_AUTH_ERROR)

    token, expires_in = create_portal_session_token(
        booking.public_reference, stored_email, phone_norm
    )
    return PortalSessionResponse(
        token=token,
        expires_in_seconds=expires_in,
        public_reference=booking.public_reference,
    )


async def _matching_bookings(
    db: AsyncSession,
    *,
    email: str,
    phone_normalized: str,
) -> list[Booking]:
    """Return bookings whose lead email AND normalized phone both match the portal session."""
    stmt = (
        select(Booking)
        .options(selectinload(Booking.batch).selectinload(Batch.trip))
        .where(
            func.lower(Booking.lead_email) == email.strip().lower(),
            # Holds that were never paid for are not trips.
            Booking.status.notin_(
                [BookingStatus.EXPIRED.value, BookingStatus.PAYMENT_FAILED.value]
            ),
        )
        .order_by(Booking.created_at.desc())
    )
    candidates = (await db.execute(stmt)).scalars().all()
    return [b for b in candidates if _normalize_phone(b.lead_phone) == phone_normalized]


async def list_portal_trips(
    db: AsyncSession,
    *,
    session_email: str,
    session_phone: str,
) -> list[PortalTripSummary]:
    bookings = await _matching_bookings(
        db, email=session_email, phone_normalized=session_phone
    )
    if not bookings:
        return []
    booking_ids = [b.id for b in bookings]
    open_requests = (
        await db.execute(
            select(ChangeRequest)
            .where(
                ChangeRequest.booking_id.in_(booking_ids),
                ChangeRequest.status == ChangeRequestStatus.OPEN.value,
            )
            .order_by(ChangeRequest.created_at.desc())
        )
    ).scalars().all()
    by_booking: dict[uuid.UUID, list[ChangeRequestResponse]] = {}
    for req in open_requests:
        by_booking.setdefault(req.booking_id, []).append(
            ChangeRequestResponse.model_validate(req)
        )

    out: list[PortalTripSummary] = []
    for booking in bookings:
        batch = booking.batch
        trip = batch.trip
        out.append(
            PortalTripSummary(
                booking_id=booking.id,
                public_reference=booking.public_reference,
                status=booking.status,
                trip_slug=trip.slug,
                trip_title=trip.title,
                batch_code=batch.batch_code,
                start_date=batch.start_date,
                end_date=batch.end_date,
                seat_count=booking.seat_count,
                total_amount_inr=booking.total_amount_inr,
                balance_due_inr=booking.balance_due_inr,
                share_token=create_booking_lookup_token(booking.public_reference),
                open_change_requests=by_booking.get(booking.id, []),
            )
        )
    return out


async def _load_owned_booking(
    db: AsyncSession,
    *,
    public_reference: str,
    session_email: str,
    session_phone: str,
) -> Booking:
    ref = public_reference.strip().upper()
    booking = await db.scalar(
        select(Booking)
        .options(selectinload(Booking.batch).selectinload(Batch.trip))
        .where(Booking.public_reference == ref)
    )
    if booking is None:
        raise NotFoundError("Booking was not found.")
    if (
        (booking.lead_email or "").strip().lower() != session_email.strip().lower()
        or _normalize_phone(booking.lead_phone) != session_phone
    ):
        raise NotFoundError("Booking was not found.")
    return booking


async def _notify_ops(
    db: AsyncSession,
    *,
    booking: Booking,
    kind: str,
) -> None:
    ops_ids = (
        await db.execute(
            select(AdminUser.id)
            .join(AdminRole, AdminRole.id == AdminUser.role_id)
            .where(
                AdminUser.is_active.is_(True),
                AdminRole.slug.in_(
                    [AdminRoleSlug.OPERATIONS_MANAGER.value, AdminRoleSlug.SUPER_ADMIN.value]
                ),
            )
        )
    ).scalars().all()
    label = kind.replace("_", " ").lower()
    for admin_id in ops_ids:
        notify(
            db,
            admin_id,
            "change_request",
            f"Change request ({label}) on {booking.public_reference}",
            "bookings",
            batch_id=booking.batch_id,
        )


async def create_change_request(
    db: AsyncSession,
    *,
    public_reference: str,
    payload: ChangeRequestCreateRequest,
    session_email: str,
    session_phone: str,
) -> ChangeRequestResponse:
    booking = await _load_owned_booking(
        db,
        public_reference=public_reference,
        session_email=session_email,
        session_phone=session_phone,
    )
    # Waits for a second click on the same booking, so only one request can be open per kind.
    await db.execute(select(Booking.id).where(Booking.id == booking.id).with_for_update())
    if booking.status not in _REQUESTABLE_STATUSES:
        raise ConflictError("This booking cannot be changed any more.")
    if booking.batch.start_date <= today_ist():
        raise ConflictError("Change requests can only be submitted before departure.")

    existing_open = await db.scalar(
        select(ChangeRequest.id).where(
            ChangeRequest.booking_id == booking.id,
            ChangeRequest.kind == payload.kind,
            ChangeRequest.status == ChangeRequestStatus.OPEN.value,
        )
    )
    if existing_open is not None:
        kind_label = payload.kind.replace("_", " ").lower()
        raise ConflictError(
            f"You already have an open {kind_label} request for this booking."
        )

    req = ChangeRequest(
        booking_id=booking.id,
        kind=payload.kind,
        message=payload.message,
        status=ChangeRequestStatus.OPEN.value,
    )
    db.add(req)
    await db.flush()
    await _notify_ops(db, booking=booking, kind=payload.kind)
    await db.commit()
    await db.refresh(req)
    return ChangeRequestResponse.model_validate(req)


async def list_customer_change_requests(
    db: AsyncSession,
    *,
    public_reference: str,
    session_email: str,
    session_phone: str,
) -> list[ChangeRequestResponse]:
    booking = await _load_owned_booking(
        db,
        public_reference=public_reference,
        session_email=session_email,
        session_phone=session_phone,
    )
    rows = (
        await db.execute(
            select(ChangeRequest)
            .where(ChangeRequest.booking_id == booking.id)
            .order_by(ChangeRequest.created_at.desc())
        )
    ).scalars().all()
    return [ChangeRequestResponse.model_validate(r) for r in rows]


async def list_admin_change_requests(
    db: AsyncSession,
    *,
    status: str | None = None,
    kind: str | None = None,
    booking_id: uuid.UUID | None = None,
) -> list[AdminChangeRequestResponse]:
    stmt = (
        select(ChangeRequest, Booking, Batch)
        .join(Booking, Booking.id == ChangeRequest.booking_id)
        .join(Batch, Batch.id == Booking.batch_id)
        .options(selectinload(Batch.trip))
        .order_by(
            (ChangeRequest.status == ChangeRequestStatus.OPEN.value).desc(),
            ChangeRequest.created_at.desc(),
        )
        .limit(_ADMIN_LIST_LIMIT)
    )
    if status:
        stmt = stmt.where(ChangeRequest.status == status)
    if kind:
        stmt = stmt.where(ChangeRequest.kind == kind)
    if booking_id is not None:
        stmt = stmt.where(ChangeRequest.booking_id == booking_id)

    rows = (await db.execute(stmt)).all()
    return [
        AdminChangeRequestResponse(
            id=req.id,
            booking_id=req.booking_id,
            kind=req.kind,
            message=req.message,
            status=req.status,
            staff_note=req.staff_note,
            handled_by=req.handled_by,
            handled_at=req.handled_at,
            created_at=req.created_at,
            updated_at=req.updated_at,
            public_reference=booking.public_reference,
            trip_title=batch.trip.title,
            batch_code=batch.batch_code,
            lead_name=booking.lead_name,
            start_date=batch.start_date,
        )
        for req, booking, batch in rows
    ]


async def update_admin_change_request(
    db: AsyncSession,
    request_id: uuid.UUID,
    payload: AdminChangeRequestUpdateRequest,
    *,
    admin: AdminUser,
) -> AdminChangeRequestResponse:
    """Update a change request's status/note without modifying the booking itself."""
    req = await db.scalar(
        select(ChangeRequest).where(ChangeRequest.id == request_id).with_for_update()
    )
    if req is None:
        raise NotFoundError("Change request was not found.")

    req.status = payload.status
    if "staff_note" in payload.model_fields_set:
        req.staff_note = payload.staff_note
    req.handled_by = admin.id
    req.handled_at = datetime.now(UTC)

    db.add(
        AuditLog(
            actor_admin_id=admin.id,
            action="change_request.updated",
            resource_type="change_request",
            resource_id=str(req.id),
            details={"status": req.status, "booking_id": str(req.booking_id)},
        )
    )
    await db.commit()
    await db.refresh(req)

    booking = await db.scalar(
        select(Booking)
        .options(selectinload(Booking.batch).selectinload(Batch.trip))
        .where(Booking.id == req.booking_id)
    )
    assert booking is not None
    return AdminChangeRequestResponse(
        id=req.id,
        booking_id=req.booking_id,
        kind=req.kind,
        message=req.message,
        status=req.status,
        staff_note=req.staff_note,
        handled_by=req.handled_by,
        handled_at=req.handled_at,
        created_at=req.created_at,
        updated_at=req.updated_at,
        public_reference=booking.public_reference,
        trip_title=booking.batch.trip.title,
        batch_code=booking.batch.batch_code,
        lead_name=booking.lead_name,
        start_date=booking.batch.start_date,
    )
