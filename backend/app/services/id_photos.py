"""Traveller ID photos for forest-permit treks, stored privately in S3.

Customers upload through the booking share link; only admins can read them back, through
short-lived presigned GET URLs. Object keys and ID details are never logged.
"""

import logging
import re
import uuid

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.clock import today_ist
from app.core.config import get_settings
from app.core.exceptions import AppError, ConflictError, NotFoundError
from app.core.rate_limit import booking_update_rate_limiter
from app.integrations.s3.client import S3Presigner
from app.models import AdminUser, AuditLog, Booking, Traveler
from app.schemas.media import (
    IdPhotoUploadRequest,
    IdPhotoUploadUrlResponse,
    IdPhotoViewUrlResponse,
)
from app.services.batch_access import ensure_batch_access
from app.services.booking import (
    _ROSTER_EDITABLE_STATUSES,
    _is_authorized_for_booking,
    _load_booking_with_relations,
)

logger = logging.getLogger(__name__)

ID_PHOTO_MAX_BYTES = 5 * 1024 * 1024
_EXTENSIONS = {"image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp"}
_KEY_SUFFIX = re.compile(r"^[0-9a-f]{32}\.(jpg|png|webp)$")


def _key_prefix(public_reference: str, traveler_id: uuid.UUID) -> str:
    return f"permits/bookings/{public_reference}/{traveler_id}/"


def _private_bucket() -> str:
    bucket = get_settings().s3_private_bucket
    if not bucket:
        raise AppError(
            "Private document storage is not configured.",
            status_code=503,
            code="storage_unconfigured",
        )
    return bucket


async def _load_customer_traveler(
    db: AsyncSession,
    public_reference: str,
    traveler_id: uuid.UUID,
    *,
    share_token: str | None,
    client_ip: str | None,
) -> tuple[Booking, Traveler]:
    settings = get_settings()
    booking_update_rate_limiter.check(
        f"booking-update:{client_ip or 'unknown'}",
        max_attempts=settings.booking_update_rate_limit_max_attempts,
        window_seconds=settings.booking_update_rate_limit_window_seconds,
    )
    booking = await _load_booking_with_relations(
        db, public_reference=public_reference, for_update=True
    )
    if (
        booking is None
        or not share_token
        or not _is_authorized_for_booking(booking, email=None, lookup_token=share_token)
    ):
        raise NotFoundError("Booking was not found.")
    if not booking.batch.trip.requires_permit:
        raise ConflictError("This trek does not need ID photos.")
    if booking.status not in _ROSTER_EDITABLE_STATUSES:
        raise ConflictError("ID photos can only be added to an active booking.")
    if booking.batch.start_date <= today_ist():
        raise ConflictError("This trek has already started. Message us to share ID photos.")
    traveler = next((t for t in booking.travelers if t.id == traveler_id), None)
    if traveler is None:
        raise NotFoundError("Traveller was not found on this booking.")
    return booking, traveler


async def issue_id_photo_upload_url(
    db: AsyncSession,
    public_reference: str,
    traveler_id: uuid.UUID,
    payload: IdPhotoUploadRequest,
    *,
    share_token: str | None,
    client_ip: str | None,
    presigner: S3Presigner,
) -> IdPhotoUploadUrlResponse:
    """Issue a presigned PUT URL for a server-chosen key under the traveller's permit prefix."""
    booking, traveler = await _load_customer_traveler(
        db, public_reference, traveler_id, share_token=share_token, client_ip=client_ip
    )
    if payload.file_size > ID_PHOTO_MAX_BYTES:
        raise AppError("ID photo must be 5 MB or smaller.", status_code=413, code="file_too_large")
    bucket = _private_bucket()
    object_key = (
        f"{_key_prefix(booking.public_reference, traveler.id)}"
        f"{uuid.uuid4().hex}{_EXTENSIONS[payload.content_type]}"
    )
    expires_in = get_settings().s3_presigned_expire_seconds
    upload_url = presigner.generate_presigned_put_url(
        bucket=bucket,
        object_key=object_key,
        content_type=payload.content_type,
        content_length=payload.file_size,
        expires_in=expires_in,
    )
    await db.rollback()  # release the row lock; nothing is saved until confirmation
    return IdPhotoUploadUrlResponse(
        upload_url=upload_url, object_key=object_key, expires_in_seconds=expires_in
    )


async def confirm_id_photo_upload(
    db: AsyncSession,
    public_reference: str,
    traveler_id: uuid.UUID,
    object_key: str,
    *,
    share_token: str | None,
    client_ip: str | None,
) -> None:
    """Save the uploaded key on the traveller, accepting only keys this API could have issued."""
    booking, traveler = await _load_customer_traveler(
        db, public_reference, traveler_id, share_token=share_token, client_ip=client_ip
    )
    prefix = _key_prefix(booking.public_reference, traveler.id)
    if not object_key.startswith(prefix) or not _KEY_SUFFIX.match(object_key[len(prefix) :]):
        raise AppError("Invalid ID photo reference.", status_code=422, code="invalid_object_key")
    traveler.id_photo_object_key = object_key
    await db.commit()
    logger.info("ID photo saved for a traveller on booking %s", booking.public_reference)


async def issue_id_photo_view_url(
    db: AsyncSession,
    booking_id: uuid.UUID,
    traveler_id: uuid.UUID,
    *,
    admin: AdminUser,
    presigner: S3Presigner,
) -> IdPhotoViewUrlResponse:
    """Short-lived presigned GET URL for an admin to inspect a traveller's ID photo."""
    traveler = await db.scalar(
        select(Traveler)
        .options(selectinload(Traveler.booking))
        .where(Traveler.id == traveler_id, Traveler.booking_id == booking_id)
    )
    if traveler is None or not traveler.id_photo_object_key:
        raise NotFoundError("No ID photo was found for this traveller.")
    await ensure_batch_access(
        db, admin, traveler.booking.batch_id, message="No ID photo was found for this traveller."
    )
    bucket = _private_bucket()
    expires_in = get_settings().s3_presigned_expire_seconds
    view_url = presigner.generate_presigned_get_url(
        bucket=bucket, object_key=traveler.id_photo_object_key, expires_in=expires_in
    )
    db.add(
        AuditLog(
            actor_admin_id=admin.id,
            action="traveler.id_photo_viewed",
            resource_type="traveler",
            resource_id=str(traveler.id),
            details={"booking_reference": traveler.booking.public_reference},
        )
    )
    await db.commit()
    return IdPhotoViewUrlResponse(view_url=view_url, expires_in_seconds=expires_in)
