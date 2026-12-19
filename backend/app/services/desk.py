"""Services for WhatsApp Desk drafts, payment link sharing, and offline payment proofs."""

import asyncio
import re
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

from botocore.exceptions import BotoCoreError, ClientError
from sqlalchemy import delete, func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.exceptions import AppError, ConflictError, NotFoundError
from app.integrations.s3.client import S3Presigner
from app.models import (
    TRAVELLING_STATUSES,
    AdminUser,
    AuditLog,
    Batch,
    Booking,
    DeskDraft,
    Payment,
)
from app.schemas.desk import (
    DeskDraftPayload,
    DeskDraftResponse,
    DeskDraftWriteRequest,
    PaymentLinkSharedResponse,
    PaymentProofResponse,
)
from app.schemas.media import IdPhotoViewUrlResponse
from app.services.batch_access import ensure_batch_access
from app.services.media import PAYMENT_PROOF_MAX_BYTES
from app.services.pauses import ensure_online_payments_open

DRAFT_TTL_DAYS = 7
MAX_DRAFTS_PER_ADMIN = 20

_ALLOWED_PROOF_MIMES = {"image/jpeg", "image/png", "image/webp", "application/pdf"}
_PROOF_KEY_RE = re.compile(r"^private/payment_proof/[0-9a-f]{32}\.(jpg|png|webp|pdf)$")


def _as_utc(value: datetime) -> datetime:
    return value.replace(tzinfo=UTC) if value.tzinfo is None else value.astimezone(UTC)


def _to_draft_response(draft: DeskDraft) -> DeskDraftResponse:
    return DeskDraftResponse(
        id=draft.id,
        batch_id=draft.batch_id,
        label=draft.label,
        payload=DeskDraftPayload.model_validate(draft.payload or {}),
        created_at=_as_utc(draft.created_at),
        updated_at=_as_utc(draft.updated_at),
        expires_at=_as_utc(draft.expires_at),
    )


async def purge_expired_desk_drafts(
    db: AsyncSession, *, owner_admin_id: uuid.UUID | None = None
) -> int:
    """Delete expired desk drafts (globally for the worker, or for one owner on list/save)."""
    now = datetime.now(UTC)
    stmt = delete(DeskDraft).where(DeskDraft.expires_at <= now)
    if owner_admin_id is not None:
        stmt = stmt.where(DeskDraft.owner_admin_id == owner_admin_id)
    result = await db.execute(stmt)
    return int(result.rowcount or 0)


async def list_desk_drafts(db: AsyncSession, *, admin: AdminUser) -> list[DeskDraftResponse]:
    """Purge this admin's expired drafts, then return their active drafts newest-first."""
    now = datetime.now(UTC)
    purged = await purge_expired_desk_drafts(db, owner_admin_id=admin.id)
    if purged:
        await db.commit()
    rows = (
        await db.execute(
            select(DeskDraft)
            .where(DeskDraft.owner_admin_id == admin.id, DeskDraft.expires_at > now)
            .order_by(DeskDraft.updated_at.desc(), DeskDraft.id.desc())
        )
    ).scalars().all()
    return [_to_draft_response(draft) for draft in rows]


async def create_desk_draft(
    db: AsyncSession,
    payload: DeskDraftWriteRequest,
    *,
    admin: AdminUser,
) -> DeskDraftResponse:
    """Save a new WhatsApp Desk draft for this admin (max 20 active, expires in 7 days)."""
    # Lock the owner row so concurrent saves cannot exceed MAX_DRAFTS_PER_ADMIN.
    await db.execute(select(AdminUser.id).where(AdminUser.id == admin.id).with_for_update())
    await purge_expired_desk_drafts(db, owner_admin_id=admin.id)

    active_count = int(
        (
            await db.execute(
                select(func.count(DeskDraft.id)).where(DeskDraft.owner_admin_id == admin.id)
            )
        ).scalar_one()
    )
    if active_count >= MAX_DRAFTS_PER_ADMIN:
        raise ConflictError(
            f"You can save up to {MAX_DRAFTS_PER_ADMIN} drafts. Delete an old draft first."
        )

    if payload.batch_id is not None and await db.get(Batch, payload.batch_id) is None:
        raise NotFoundError("Batch was not found.")

    now = datetime.now(UTC)
    draft = DeskDraft(
        owner_admin_id=admin.id,
        batch_id=payload.batch_id,
        label=payload.label,
        payload=payload.payload.model_dump(mode="json", by_alias=True, exclude_none=True),
        expires_at=now + timedelta(days=DRAFT_TTL_DAYS),
    )
    db.add(draft)
    try:
        await db.flush()
    except IntegrityError as exc:
        await db.rollback()
        raise ConflictError(
            "Could not save draft. Check the selected batch and try again."
        ) from exc

    db.add(
        AuditLog(
            actor_admin_id=admin.id,
            action="desk.draft_created",
            resource_type="desk_draft",
            resource_id=str(draft.id),
            details={"batch_id": str(draft.batch_id) if draft.batch_id else None},
        )
    )
    await db.commit()
    await db.refresh(draft)
    return _to_draft_response(draft)


async def update_desk_draft(
    db: AsyncSession,
    draft_id: uuid.UUID,
    payload: DeskDraftWriteRequest,
    *,
    admin: AdminUser,
) -> DeskDraftResponse:
    """Update an owned desk draft and reset its 7-day expiry. Own drafts only (even super)."""
    now = datetime.now(UTC)
    draft = (
        await db.execute(
            select(DeskDraft)
            .where(
                DeskDraft.id == draft_id,
                DeskDraft.owner_admin_id == admin.id,
                DeskDraft.expires_at > now,
            )
            .with_for_update()
        )
    ).scalar_one_or_none()
    if draft is None:
        raise NotFoundError("Draft was not found.")

    if payload.batch_id is not None and await db.get(Batch, payload.batch_id) is None:
        raise NotFoundError("Batch was not found.")

    draft.batch_id = payload.batch_id
    draft.label = payload.label
    draft.payload = payload.payload.model_dump(mode="json", by_alias=True, exclude_none=True)
    draft.expires_at = now + timedelta(days=DRAFT_TTL_DAYS)
    db.add(
        AuditLog(
            actor_admin_id=admin.id,
            action="desk.draft_updated",
            resource_type="desk_draft",
            resource_id=str(draft.id),
            details={"batch_id": str(draft.batch_id) if draft.batch_id else None},
        )
    )
    try:
        await db.commit()
    except IntegrityError as exc:
        await db.rollback()
        raise ConflictError(
            "Could not update draft. Check the selected batch and try again."
        ) from exc
    await db.refresh(draft)
    return _to_draft_response(draft)


async def delete_desk_draft(
    db: AsyncSession,
    draft_id: uuid.UUID,
    *,
    admin: AdminUser,
) -> None:
    """Delete an owned desk draft. Own drafts only (even super admin)."""
    draft = (
        await db.execute(
            select(DeskDraft)
            .where(DeskDraft.id == draft_id, DeskDraft.owner_admin_id == admin.id)
            .with_for_update()
        )
    ).scalar_one_or_none()
    if draft is None:
        raise NotFoundError("Draft was not found.")
    draft_id_str = str(draft.id)
    await db.delete(draft)
    db.add(
        AuditLog(
            actor_admin_id=admin.id,
            action="desk.draft_deleted",
            resource_type="desk_draft",
            resource_id=draft_id_str,
            details={},
        )
    )
    await db.commit()


# --- Part B: Payment link sharing audit ---


async def mark_payment_link_shared(
    db: AsyncSession,
    booking_id: uuid.UUID,
    *,
    admin: AdminUser,
) -> PaymentLinkSharedResponse:
    """Record an audit/timeline entry that the balance payment link was shared."""
    booking = (
        await db.execute(
            select(Booking)
            .where(Booking.id == booking_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
    ).scalar_one_or_none()
    if booking is None:
        raise NotFoundError("Booking was not found.")
    await ensure_batch_access(db, admin, booking.batch_id)
    if booking.status not in TRAVELLING_STATUSES:
        raise ConflictError("Payment link can only be shared for confirmed bookings.")
    if booking.balance_due_inr <= 0:
        raise ConflictError("This booking has no balance due.")

    settings = get_settings()
    await ensure_online_payments_open(db)
    if not (settings.razorpay_key_id and settings.razorpay_key_secret):
        raise ConflictError("Online payment is not set up.")

    now = datetime.now(UTC)
    db.add(
        AuditLog(
            actor_admin_id=admin.id,
            action="booking.payment_link_shared",
            resource_type="booking",
            resource_id=str(booking.id),
            details={"balance_due_inr": booking.balance_due_inr},
        )
    )
    await db.commit()
    return PaymentLinkSharedResponse(ok=True, shared_at=now)


# --- Part C: Offline payment proof ---


def _private_bucket() -> str:
    bucket = get_settings().s3_private_bucket
    if not bucket:
        raise AppError(
            "Private document storage is not configured.",
            status_code=503,
            code="storage_unconfigured",
        )
    return bucket


def _validate_proof_object_head(presigner: S3Presigner, bucket: str, object_key: str) -> None:
    """Verify the uploaded S3 object exists and meets type/size rules via HEAD."""
    try:
        meta: dict[str, Any] = presigner.head_object(bucket=bucket, object_key=object_key)
    except ClientError as exc:
        code = str(exc.response.get("Error", {}).get("Code", ""))
        if code in {"404", "NoSuchKey", "NotFound"}:
            raise AppError(
                "Uploaded proof file was not found in storage.",
                status_code=422,
                code="proof_not_found",
            ) from exc
        raise AppError(
            "Could not verify the uploaded proof file.",
            status_code=502,
            code="storage_error",
        ) from exc
    except BotoCoreError as exc:
        raise AppError(
            "Document storage could not be reached. Please try again.",
            status_code=502,
            code="storage_error",
        ) from exc

    size = int(meta.get("ContentLength") or 0)
    if size <= 0:
        raise AppError("Uploaded proof file is empty.", status_code=422, code="empty_upload")
    if size > PAYMENT_PROOF_MAX_BYTES:
        raise AppError(
            "Payment proof must be 5 MB or smaller.",
            status_code=413,
            code="file_too_large",
        )
    content_type = str(meta.get("ContentType") or "").split(";", 1)[0].strip().lower()
    if content_type not in _ALLOWED_PROOF_MIMES:
        raise AppError(
            "Payment proof must be a JPEG, PNG, WebP image or PDF.",
            status_code=422,
            code="unsupported_media_type",
        )


async def attach_payment_proof(
    db: AsyncSession,
    booking_id: uuid.UUID,
    payment_id: uuid.UUID,
    object_key: str,
    *,
    admin: AdminUser,
    presigner: S3Presigner,
) -> PaymentProofResponse:
    """Attach or replace a private proof object key on an offline payment."""
    if not _PROOF_KEY_RE.fullmatch(object_key):
        raise AppError("Invalid payment proof object key.", status_code=422)

    booking = await db.get(Booking, booking_id)
    if booking is None:
        raise NotFoundError("Booking was not found.")
    await ensure_batch_access(db, admin, booking.batch_id)

    stmt = select(Payment).where(Payment.id == payment_id, Payment.booking_id == booking.id)
    payment = await db.scalar(stmt)
    if payment is None:
        raise NotFoundError("Payment was not found.")
    if not payment.provider.startswith("offline_"):
        raise ConflictError("Payment proof can only be attached to offline payments.")

    # The storage call is slow and blocking: run it off the event loop and before any row lock.
    await asyncio.to_thread(
        _validate_proof_object_head, presigner, _private_bucket(), object_key
    )
    payment = (
        await db.execute(stmt.with_for_update().execution_options(populate_existing=True))
    ).scalar_one()

    replaced = bool(payment.proof_object_key)
    payment.proof_object_key = object_key
    db.add(
        AuditLog(
            actor_admin_id=admin.id,
            action="payment.proof_replaced" if replaced else "payment.proof_attached",
            resource_type="payment",
            resource_id=str(payment.id),
            details={"booking_id": str(booking.id), "replaced": replaced},
        )
    )
    await db.commit()
    return PaymentProofResponse(payment_id=payment.id, has_proof=True)


async def issue_payment_proof_view_url(
    db: AsyncSession,
    booking_id: uuid.UUID,
    payment_id: uuid.UUID,
    *,
    admin: AdminUser,
    presigner: S3Presigner,
) -> IdPhotoViewUrlResponse:
    """Issue a short-lived presigned GET URL for an offline payment's private proof."""
    booking = await db.get(Booking, booking_id)
    if booking is None:
        raise NotFoundError("Booking was not found.")
    await ensure_batch_access(db, admin, booking.batch_id)

    payment = await db.scalar(
        select(Payment).where(Payment.id == payment_id, Payment.booking_id == booking.id)
    )
    if payment is None or not payment.proof_object_key:
        raise NotFoundError("No payment proof was found for this payment.")

    settings = get_settings()
    bucket = _private_bucket()
    expires_in = settings.s3_presigned_expire_seconds
    view_url = presigner.generate_presigned_get_url(
        bucket=bucket,
        object_key=payment.proof_object_key,
        expires_in=expires_in,
    )
    db.add(
        AuditLog(
            actor_admin_id=admin.id,
            action="payment.proof_viewed",
            resource_type="payment",
            resource_id=str(payment.id),
            details={"booking_id": str(booking.id)},
        )
    )
    await db.commit()
    return IdPhotoViewUrlResponse(view_url=view_url, expires_in_seconds=expires_in)
