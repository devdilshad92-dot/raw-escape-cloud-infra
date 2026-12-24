"""Private per-participant invitation links and group onboarding progress."""

import hashlib
import secrets
import uuid
from datetime import UTC, datetime, time, timedelta

from fastapi import status
from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.clock import BUSINESS_TZ, today_ist
from app.core.config import get_settings
from app.core.exceptions import AppError, ConflictError, NotFoundError
from app.core.rate_limit import booking_update_rate_limiter
from app.models import (
    Batch,
    Booking,
    BookingSource,
    BookingStatus,
    Traveler,
    TravelerInvitation,
)
from app.models.invitation import InvitationCreator
from app.schemas.invitations import (
    GroupProgressResponse,
    InvitationCompleteRequest,
    InvitationCreatedItem,
    InvitationCreateResponse,
    InvitationListItem,
    InvitationMyDetails,
    InvitationPublicResponse,
    InvitationStatus,
)
from app.services.roster_revision import bump_roster_revision

_UNAVAILABLE_MESSAGE = (
    "This invitation link has expired or was withdrawn. Ask your group coordinator for a new one."
)
_REMOVED_MESSAGE = (
    "Your details were removed from this group. Ask your coordinator for a new link."
)
_INVALID_PHONE_MESSAGE = (
    "Enter a valid mobile number, e.g. 98450 12345 or +44 7911 123456."
)
_RESOLVABLE_BOOKING_STATUSES = frozenset(
    {
        BookingStatus.CONFIRMED.value,
        BookingStatus.RESERVED.value,
        BookingStatus.PAYMENT_PENDING.value,
    }
)
_PAID_STATUSES = frozenset(
    {
        BookingStatus.CONFIRMED.value,
        BookingStatus.COMPLETED.value,
        BookingStatus.PARTIALLY_REFUNDED.value,
        BookingStatus.REFUND_PENDING.value,
        BookingStatus.REFUNDED.value,
    }
)


def _hash(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def _as_utc(value: datetime | None) -> datetime | None:
    if value is None:
        return None
    if value.tzinfo is None:
        return value.replace(tzinfo=UTC)
    return value.astimezone(UTC)


def _unavailable() -> AppError:
    return AppError(
        status_code=status.HTTP_410_GONE,
        code="invitation_unavailable",
        message=_UNAVAILABLE_MESSAGE,
    )


def _derive_status(inv: TravelerInvitation, now: datetime) -> InvitationStatus:
    if inv.completed_at is not None:
        return "COMPLETED"
    if inv.revoked_at is not None:
        return "REVOKED"
    expires_at = _as_utc(inv.expires_at)
    if expires_at is not None and expires_at <= now:
        return "EXPIRED"
    return "PENDING"


def _mask_phone(phone: str | None) -> str | None:
    if not phone:
        return None
    stripped = phone.strip()
    if not stripped:
        return None
    if len(stripped) <= 4:
        return "•" * len(stripped)
    return f"{'•' * (len(stripped) - 4)}{stripped[-4:]}"


def _is_masked_phone(value: str | None) -> bool:
    return value is not None and ("•" in value or "*" in value)


def _matches_masked_phone(submitted: str, stored: str | None) -> bool:
    expected = _mask_phone(stored)
    if expected is None:
        return False
    return submitted.replace("*", "•") == expected


def _resolve_phone_value(
    submitted: str | None, stored: str | None, *, is_update: bool
) -> str | None:
    if submitted is None:
        return stored if is_update else None
    if _is_masked_phone(submitted):
        if is_update and _matches_masked_phone(submitted, stored):
            return stored
        raise AppError(
            status_code=422,
            code="invalid_phone",
            message=_INVALID_PHONE_MESSAGE,
        )
    return submitted


def _organizer_first_name(lead_name: str) -> str:
    parts = lead_name.strip().split()
    return parts[0] if parts else "Organizer"


def _check_invite_rate_limit(client_ip: str | None) -> None:
    settings = get_settings()
    booking_update_rate_limiter.check(
        f"invite:{client_ip or 'unknown'}",
        max_attempts=settings.booking_update_rate_limit_max_attempts,
        window_seconds=settings.booking_update_rate_limit_window_seconds,
    )


def _to_list_item(
    inv: TravelerInvitation,
    now: datetime,
    traveler_name: str | None,
) -> InvitationListItem:
    return InvitationListItem(
        id=inv.id,
        label=inv.label,
        status=_derive_status(inv, now),
        created_via="COORDINATOR" if inv.created_via == "COORDINATOR" else "STAFF",
        expires_at=_as_utc(inv.expires_at) or inv.expires_at,
        completed_at=_as_utc(inv.completed_at),
        last_opened_at=_as_utc(inv.last_opened_at),
        opened=inv.last_opened_at is not None,
        traveler_name=traveler_name,
    )


def _to_public_response(
    inv: TravelerInvitation,
    booking: Booking,
    batch: Batch,
    traveler: Traveler | None,
) -> InvitationPublicResponse:
    my_details: InvitationMyDetails | None = None
    if traveler is not None:
        my_details = InvitationMyDetails(
            full_name=traveler.full_name,
            dob=traveler.dob,
            gender=traveler.gender,
            phone=_mask_phone(traveler.phone),
            emergency_contact_name=traveler.emergency_contact_name,
            emergency_contact_phone=_mask_phone(traveler.emergency_contact_phone),
            emergency_contact_relationship=traveler.emergency_contact_relationship,
            has_medical_notes=bool(traveler.medical_notes),
        )
    return InvitationPublicResponse(
        trip_title=batch.trip.title,
        batch_code=batch.batch_code,
        start_date=batch.start_date,
        end_date=batch.end_date,
        organizer_first_name=_organizer_first_name(booking.lead_name),
        label=inv.label,
        completed=inv.completed_at is not None,
        my_details=my_details,
    )


async def pending_invitation_count(
    db: AsyncSession, booking_id: uuid.UUID, now: datetime
) -> int:
    """Count active PENDING invitations (not revoked, not completed, not expired)."""
    return int(
        (
            await db.scalar(
                select(func.count(TravelerInvitation.id)).where(
                    TravelerInvitation.booking_id == booking_id,
                    TravelerInvitation.revoked_at.is_(None),
                    TravelerInvitation.completed_at.is_(None),
                    TravelerInvitation.expires_at > now,
                )
            )
        )
        or 0
    )


async def trim_pending_invitations(
    db: AsyncSession, booking: Booking, now: datetime
) -> int:
    """Revoke the newest pending invitations until active travelers + pending <= seat_count.

    Caller must hold the Booking row lock (SELECT ... FOR UPDATE).
    """
    active_travelers = int(
        (
            await db.scalar(
                select(func.count(Traveler.id)).where(
                    Traveler.booking_id == booking.id,
                    Traveler.cancelled_at.is_(None),
                )
            )
        )
        or 0
    )
    allowed_pending = max(0, booking.seat_count - active_travelers)
    pending_invs = list(
        (
            await db.scalars(
                select(TravelerInvitation)
                .where(
                    TravelerInvitation.booking_id == booking.id,
                    TravelerInvitation.revoked_at.is_(None),
                    TravelerInvitation.completed_at.is_(None),
                    TravelerInvitation.expires_at > now,
                )
                .order_by(TravelerInvitation.created_at.desc(), TravelerInvitation.id.desc())
            )
        ).all()
    )
    excess = len(pending_invs) - allowed_pending
    if excess <= 0:
        return 0
    for inv in pending_invs[:excess]:
        inv.revoked_at = now
    await db.flush()
    return excess


async def revoke_all_pending_invitations(
    db: AsyncSession, booking_id: uuid.UUID, now: datetime
) -> int:
    """Revoke all pending invitations for a booking (e.g., on full cancellation)."""
    result = await db.execute(
        update(TravelerInvitation)
        .where(
            TravelerInvitation.booking_id == booking_id,
            TravelerInvitation.revoked_at.is_(None),
            TravelerInvitation.completed_at.is_(None),
            TravelerInvitation.expires_at > now,
        )
        .values(revoked_at=now)
    )
    return int(result.rowcount or 0)


async def _count_open_slots(db: AsyncSession, booking: Booking, now: datetime) -> int:
    active_travelers = int(
        (
            await db.scalar(
                select(func.count(Traveler.id)).where(
                    Traveler.booking_id == booking.id,
                    Traveler.cancelled_at.is_(None),
                )
            )
        )
        or 0
    )
    active_invitations = await pending_invitation_count(db, booking.id, now)
    return max(0, booking.seat_count - active_travelers - active_invitations)


async def create_invitations(
    db: AsyncSession,
    booking: Booking,
    *,
    count: int,
    expires_in_days: int = 7,
    labels: list[str] | None = None,
    created_via: InvitationCreator,
    admin_id: uuid.UUID | None = None,
) -> list[tuple[TravelerInvitation, str]]:
    """Create private participant links for a confirmed (or offline held) booking.

    Locks the booking row FOR UPDATE before computing open slots so concurrent calls
    cannot over-issue invitations beyond seat capacity.
    """
    locked = (
        await db.execute(
            select(Booking)
            .options(selectinload(Booking.batch))
            .where(Booking.id == booking.id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
    ).scalar_one_or_none()
    if locked is None:
        raise NotFoundError("Booking was not found.")

    eligible = locked.status == BookingStatus.CONFIRMED.value or (
        locked.status in {BookingStatus.RESERVED.value, BookingStatus.PAYMENT_PENDING.value}
        and locked.booking_source != BookingSource.WEBSITE.value
    )
    if not eligible:
        raise ConflictError("Invitations open once the booking is confirmed.")

    if locked.batch.start_date < today_ist():
        raise ConflictError("This trek has already started.")

    now = datetime.now(UTC)
    start_midnight_utc = datetime.combine(
        locked.batch.start_date, time.min, tzinfo=BUSINESS_TZ
    ).astimezone(UTC)
    if start_midnight_utc <= now:
        raise ConflictError("Invitations close on departure day.")

    open_slots = await _count_open_slots(db, locked, now)
    if count < 1 or count > min(open_slots, 500):
        raise ConflictError(f"Only {open_slots} traveller slots are open.")

    if expires_in_days < 1 or expires_in_days > 30:
        raise ConflictError("Expiry must be between 1 and 30 days.")

    expires_at = min(now + timedelta(days=expires_in_days), start_midnight_utc)
    label_list = labels or []
    created: list[tuple[TravelerInvitation, str]] = []
    for idx in range(count):
        raw_token = secrets.token_urlsafe(32)
        raw_label = label_list[idx].strip()[:80] if idx < len(label_list) else ""
        invitation = TravelerInvitation(
            booking_id=locked.id,
            token_hash=_hash(raw_token),
            label=raw_label or None,
            created_via=created_via,
            created_by_admin_id=admin_id,
            expires_at=expires_at,
        )
        db.add(invitation)
        created.append((invitation, raw_token))

    await db.commit()
    for inv, _ in created:
        await db.refresh(inv)
    return created


async def create_invitations_response(
    db: AsyncSession,
    booking: Booking,
    *,
    count: int,
    expires_in_days: int = 7,
    labels: list[str] | None = None,
    created_via: InvitationCreator,
    admin_id: uuid.UUID | None = None,
) -> InvitationCreateResponse:
    """Create invitations and return the API response with remaining open slots."""
    created = await create_invitations(
        db,
        booking,
        count=count,
        expires_in_days=expires_in_days,
        labels=labels,
        created_via=created_via,
        admin_id=admin_id,
    )
    open_slots_after = await _count_open_slots(db, booking, datetime.now(UTC))
    return InvitationCreateResponse(
        items=[
            InvitationCreatedItem(
                id=inv.id,
                label=inv.label,
                expires_at=_as_utc(inv.expires_at) or inv.expires_at,
                url_token=raw_token,
            )
            for inv, raw_token in created
        ],
        open_slots_after=open_slots_after,
    )


async def list_invitations(db: AsyncSession, booking_id: uuid.UUID) -> list[InvitationListItem]:
    """List invitations for a booking with derived statuses and completed traveller names."""
    rows = (
        await db.execute(
            select(TravelerInvitation, Traveler.full_name, Traveler.cancelled_at)
            .outerjoin(Traveler, Traveler.id == TravelerInvitation.traveler_id)
            .where(TravelerInvitation.booking_id == booking_id)
            .order_by(TravelerInvitation.created_at.asc(), TravelerInvitation.id.asc())
        )
    ).all()
    now = datetime.now(UTC)
    return [
        _to_list_item(inv, now, full_name if cancelled_at is None else None)
        for inv, full_name, cancelled_at in rows
    ]


async def revoke_invitation(
    db: AsyncSession,
    booking_id: uuid.UUID,
    invitation_id: uuid.UUID,
) -> InvitationListItem:
    """Revoke a pending invitation (idempotent if already revoked)."""
    inv = (
        await db.execute(
            select(TravelerInvitation)
            .where(
                TravelerInvitation.id == invitation_id,
                TravelerInvitation.booking_id == booking_id,
            )
            .with_for_update()
        )
    ).scalar_one_or_none()
    if inv is None:
        raise NotFoundError("Invitation was not found on this booking.")

    now = datetime.now(UTC)
    if inv.revoked_at is None:
        derived = _derive_status(inv, now)
        if derived != "PENDING":
            raise ConflictError("Only pending invitations can be revoked.")
        inv.revoked_at = now
        await db.commit()
        await db.refresh(inv)

    traveler_name: str | None = None
    if inv.traveler_id is not None:
        traveler_row = (
            await db.execute(
                select(Traveler.full_name, Traveler.cancelled_at).where(
                    Traveler.id == inv.traveler_id
                )
            )
        ).first()
        if traveler_row is not None and traveler_row.cancelled_at is None:
            traveler_name = traveler_row.full_name
    return _to_list_item(inv, now, traveler_name)


def _check_resolvable(
    inv: TravelerInvitation | None, booking: Booking | None, now: datetime
) -> None:
    if inv is None or booking is None:
        raise _unavailable()
    if inv.revoked_at is not None:
        raise _unavailable()
    expires_at = _as_utc(inv.expires_at)
    if expires_at is not None and expires_at <= now:
        raise _unavailable()
    if booking.status not in _RESOLVABLE_BOOKING_STATUSES:
        raise _unavailable()
    if booking.batch.start_date <= today_ist():
        raise _unavailable()


async def resolve_invitation(
    db: AsyncSession,
    token: str,
    *,
    client_ip: str | None = None,
) -> InvitationPublicResponse:
    """Resolve a participant's private link without exposing other travellers or lead contact."""
    _check_invite_rate_limit(client_ip)
    inv = (
        await db.execute(
            select(TravelerInvitation).where(TravelerInvitation.token_hash == _hash(token))
        )
    ).scalar_one_or_none()
    if inv is None:
        raise _unavailable()

    booking = (
        await db.execute(
            select(Booking)
            .options(selectinload(Booking.batch).selectinload(Batch.trip))
            .where(Booking.id == inv.booking_id)
        )
    ).scalar_one_or_none()

    now = datetime.now(UTC)
    _check_resolvable(inv, booking, now)
    assert booking is not None

    inv.last_opened_at = now
    await db.commit()

    traveler: Traveler | None = None
    if inv.traveler_id is not None:
        traveler = (
            await db.execute(
                select(Traveler).where(
                    Traveler.id == inv.traveler_id,
                    Traveler.cancelled_at.is_(None),
                )
            )
        ).scalar_one_or_none()
    return _to_public_response(inv, booking, booking.batch, traveler)


async def complete_invitation(
    db: AsyncSession,
    token: str,
    payload: InvitationCompleteRequest,
    *,
    client_ip: str | None = None,
) -> InvitationPublicResponse:
    """Submit or update the invited participant's own details without touching others."""
    _check_invite_rate_limit(client_ip)
    preview = (
        await db.execute(
            select(TravelerInvitation.id, TravelerInvitation.booking_id).where(
                TravelerInvitation.token_hash == _hash(token)
            )
        )
    ).first()
    if preview is None:
        raise _unavailable()

    # Lock booking first, then invitation, to keep lock ordering consistent across routes.
    booking = (
        await db.execute(
            select(Booking)
            .options(selectinload(Booking.batch).selectinload(Batch.trip))
            .where(Booking.id == preview.booking_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
    ).scalar_one_or_none()
    inv = (
        await db.execute(
            select(TravelerInvitation)
            .where(TravelerInvitation.id == preview.id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
    ).scalar_one_or_none()

    now = datetime.now(UTC)
    _check_resolvable(inv, booking, now)
    assert booking is not None and inv is not None
    # A participant's own save is a second roster writer: open editors must reload.
    bump_roster_revision(booking)

    traveler: Traveler | None = None
    if inv.traveler_id is not None:
        traveler = (
            await db.execute(
                select(Traveler)
                .where(
                    Traveler.id == inv.traveler_id,
                    # A traveller moved to another booking is no longer this link's to edit.
                    Traveler.booking_id == booking.id,
                    Traveler.cancelled_at.is_(None),
                )
                .with_for_update()
            )
        ).scalar_one_or_none()

    if inv.completed_at is not None and traveler is None:
        raise AppError(
            status_code=status.HTTP_410_GONE,
            code="invitation_unavailable",
            message=_REMOVED_MESSAGE,
        )

    if traveler is not None:
        new_phone = _resolve_phone_value(payload.phone, traveler.phone, is_update=True)
        new_ec_phone = _resolve_phone_value(
            payload.emergency_contact_phone, traveler.emergency_contact_phone, is_update=True
        )
        traveler.full_name = payload.full_name
        traveler.dob = payload.dob
        traveler.gender = payload.gender
        traveler.phone = new_phone
        traveler.emergency_contact_name = payload.emergency_contact_name
        traveler.emergency_contact_phone = new_ec_phone
        traveler.emergency_contact_relationship = payload.emergency_contact_relationship
        if payload.medical_notes is not None:
            traveler.medical_notes = payload.medical_notes or None
    else:
        new_phone = _resolve_phone_value(payload.phone, None, is_update=False)
        new_ec_phone = _resolve_phone_value(
            payload.emergency_contact_phone, None, is_update=False
        )
        active_travelers = int(
            (
                await db.scalar(
                    select(func.count(Traveler.id)).where(
                        Traveler.booking_id == booking.id,
                        Traveler.cancelled_at.is_(None),
                    )
                )
            )
            or 0
        )
        if active_travelers >= booking.seat_count:
            raise ConflictError("This group is already full.")

        max_pos = await db.scalar(
            select(func.max(Traveler.position)).where(Traveler.booking_id == booking.id)
        )
        next_pos = (max_pos if max_pos is not None else -1) + 1
        traveler = Traveler(
            booking_id=booking.id,
            position=next_pos,
            full_name=payload.full_name,
            dob=payload.dob,
            gender=payload.gender,
            phone=new_phone,
            emergency_contact_name=payload.emergency_contact_name,
            emergency_contact_phone=new_ec_phone,
            emergency_contact_relationship=payload.emergency_contact_relationship,
            medical_notes=payload.medical_notes or None,
        )
        db.add(traveler)
        await db.flush()
        inv.traveler_id = traveler.id

    if inv.completed_at is None:
        inv.completed_at = now
    inv.last_opened_at = now
    await db.commit()
    await db.refresh(traveler)
    await db.refresh(inv)
    return _to_public_response(inv, booking, booking.batch, traveler)


async def group_progress(db: AsyncSession, booking: Booking) -> GroupProgressResponse:
    """Compute participant onboarding, safety readiness, and payment totals for a booking."""
    batch = (
        await db.execute(select(Batch).where(Batch.id == booking.batch_id))
    ).scalar_one()
    travelers = list(
        (
            await db.scalars(
                select(Traveler).where(
                    Traveler.booking_id == booking.id,
                    Traveler.cancelled_at.is_(None),
                )
            )
        ).all()
    )
    invitations = list(
        (
            await db.scalars(
                select(TravelerInvitation).where(TravelerInvitation.booking_id == booking.id)
            )
        ).all()
    )

    now = datetime.now(UTC)
    pending = 0
    completed = 0
    expired = 0
    revoked = 0
    for inv in invitations:
        derived = _derive_status(inv, now)
        if derived == "PENDING":
            pending += 1
        elif derived == "COMPLETED":
            completed += 1
        elif derived == "EXPIRED":
            expired += 1
        else:
            revoked += 1

    named = len(travelers)
    waivers_signed = sum(1 for t in travelers if t.waiver_signed(batch.start_date))
    emergency_contacts = sum(1 for t in travelers if t.has_emergency_contact)
    id_photos = sum(1 for t in travelers if t.id_photo_uploaded)
    checked_in = sum(1 for t in travelers if t.checked_in_at is not None)

    if (
        booking.status in _PAID_STATUSES
        or booking.booking_source != BookingSource.WEBSITE.value
    ):
        paid_amount_inr = max(0, booking.total_amount_inr - booking.balance_due_inr)
    else:
        paid_amount_inr = 0

    return GroupProgressResponse(
        seats=booking.seat_count,
        named=named,
        invited=pending + completed + expired,
        invitation_pending=pending,
        invitation_completed=completed,
        invitation_expired=expired,
        invitation_revoked=revoked,
        waivers_signed=waivers_signed,
        emergency_contacts=emergency_contacts,
        id_photos=id_photos,
        checked_in=checked_in,
        missing_details=max(0, booking.seat_count - named),
        total_amount_inr=booking.total_amount_inr,
        paid_amount_inr=paid_amount_inr,
        balance_due_inr=booking.balance_due_inr,
    )
