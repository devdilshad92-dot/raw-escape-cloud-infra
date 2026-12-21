"""Participant substitution: a new person takes an existing traveller's seat.

The old traveller row is retired, not edited. It keeps everything that belonged to that
person (waiver signatures, ID photo, invitation link, history) and drops out of the
roster because ``Booking.travelers`` only loads rows without ``cancelled_at``. It gets no
``cancellation_id``, so no refund or credit flow treats it as a cancellation. The new
row starts with no waiver, ID, permit, check-in or medical details.
"""

import uuid
from datetime import UTC, datetime, time, timedelta

from sqlalchemy import and_, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.clock import BUSINESS_TZ
from app.core.config import get_settings
from app.core.exceptions import ConflictError, NotFoundError
from app.models import (
    TRAVELLING_STATUSES,
    AdminUser,
    AuditLog,
    Booking,
    BookingShare,
    Payment,
    Traveler,
    TravelerInvitation,
    TravelerSubstitution,
    TrekCertificate,
)
from app.schemas.substitutions import TravelerSubstituteRequest, TravelerSubstitutionResponse
from app.services.batch_access import ensure_batch_access
from app.services.roster_revision import bump_roster_revision, check_roster_revision

OPEN_CHECKOUT_MINUTES = 30


def substitution_deadline(start_date) -> datetime:  # type: ignore[no-untyped-def]
    """Last moment (UTC) staff can swap a traveller for a departure."""
    start = datetime.combine(start_date, time.min, tzinfo=BUSINESS_TZ).astimezone(UTC)
    return start - timedelta(hours=get_settings().substitution_cutoff_hours)


async def substitute_traveler(
    db: AsyncSession,
    booking_id: uuid.UUID,
    traveler_id: uuid.UUID,
    payload: TravelerSubstituteRequest,
    *,
    admin: AdminUser,
) -> uuid.UUID:
    """Swap one traveller for a new person under the booking lock. Commits."""
    booking = (
        await db.execute(
            select(Booking)
            .options(selectinload(Booking.travelers), selectinload(Booking.batch))
            .where(Booking.id == booking_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
    ).scalar_one_or_none()
    if booking is None:
        raise NotFoundError("Booking was not found.")
    await ensure_batch_access(db, admin, booking.batch_id)
    check_roster_revision(booking, payload.expected_roster_revision)

    if booking.status not in TRAVELLING_STATUSES:
        raise ConflictError("Travellers can only be swapped on a confirmed booking.")
    now = datetime.now(UTC)
    if now >= substitution_deadline(booking.batch.start_date):
        raise ConflictError(
            "It is too close to departure to swap a traveller. Cancel the seat instead."
        )

    old = next((t for t in booking.travelers if t.id == traveler_id), None)
    if old is None:
        raise NotFoundError("Traveller was not found on this booking.")
    if old.checked_in_at is not None or old.no_show_at is not None:
        raise ConflictError("This traveller has already been checked in or marked absent.")
    if await db.scalar(select(TrekCertificate.id).where(TrekCertificate.traveler_id == old.id)):
        raise ConflictError("This traveller already has a trek certificate.")

    share = (
        await db.execute(
            select(BookingShare)
            .where(BookingShare.traveler_id == old.id, BookingShare.status == "ACTIVE")
            .with_for_update()
        )
    ).scalar_one_or_none()
    if share is not None and await db.scalar(
        select(Payment.id).where(
            Payment.share_id == share.id,
            or_(
                Payment.status == "AUTHORIZED",
                # A checkout opened in the last half hour may still be paid in the old
                # person's name; wait for it rather than swap under it. Older unpaid orders
                # are abandoned: a late capture still pays this seat's share.
                and_(
                    Payment.status == "CREATED",
                    Payment.created_at > now - timedelta(minutes=OPEN_CHECKOUT_MINUTES),
                ),
            ),
        )
    ):
        raise ConflictError(
            "A payment for this traveller's share is still in progress. Try again shortly."
        )

    old_name = old.full_name
    position = old.position
    old.cancelled_at = now
    await db.flush()

    new = Traveler(
        booking_id=booking.id,
        position=position,
        full_name=payload.full_name,
        phone=payload.phone,
        dob=payload.dob,
        gender=payload.gender,
        forest_permit_taken=False,
        vehicle_id=old.vehicle_id,
    )
    db.add(new)
    await db.flush()
    old.replaced_by_id = new.id
    old.vehicle_id = None
    old.room_id = None

    if share is not None:
        share.traveler_id = new.id
        share.label = payload.full_name
        # The old person's private pay link must stop working.
        share.pay_token_hash = None
        share.pay_token_expires_at = None

    # Links that were the old person's can no longer reach this seat.
    await db.execute(
        update(TravelerInvitation)
        .where(
            TravelerInvitation.traveler_id == old.id,
            TravelerInvitation.revoked_at.is_(None),
        )
        .values(revoked_at=now)
        .execution_options(synchronize_session=False)
    )

    db.expire(booking, ["travelers"])
    await db.refresh(booking, ["travelers"])
    booking.forest_permit_taken = bool(booking.travelers) and all(
        t.forest_permit_taken for t in booking.travelers
    )
    bump_roster_revision(booking)

    db.add(
        TravelerSubstitution(
            booking_id=booking.id,
            old_traveler_id=old.id,
            new_traveler_id=new.id,
            old_name=old_name,
            new_name=payload.full_name,
            reason=payload.reason,
            admin_id=admin.id,
        )
    )
    db.add(
        AuditLog(
            actor_admin_id=admin.id,
            action="booking.traveler_substituted",
            resource_type="booking",
            resource_id=str(booking.id),
            details={"position": position, "reason": payload.reason},
        )
    )
    await db.commit()
    return booking.id


async def list_substitutions(
    db: AsyncSession, booking_id: uuid.UUID, *, admin: AdminUser
) -> list[TravelerSubstitutionResponse]:
    booking = await db.get(Booking, booking_id)
    if booking is None:
        raise NotFoundError("Booking was not found.")
    await ensure_batch_access(db, admin, booking.batch_id)
    rows = (
        await db.execute(
            select(TravelerSubstitution, AdminUser.full_name, AdminUser.is_hidden)
            .outerjoin(AdminUser, AdminUser.id == TravelerSubstitution.admin_id)
            .where(TravelerSubstitution.booking_id == booking_id)
            .order_by(TravelerSubstitution.created_at.desc())
        )
    ).all()
    return [
        TravelerSubstitutionResponse(
            id=row.id,
            old_traveler_id=row.old_traveler_id,
            new_traveler_id=row.new_traveler_id,
            old_name=row.old_name,
            new_name=row.new_name,
            reason=row.reason,
            # The hidden platform admin is never named to other staff.
            admin_name=None if hidden else admin_name,
            created_at=row.created_at,
        )
        for row, admin_name, hidden in rows
    ]
