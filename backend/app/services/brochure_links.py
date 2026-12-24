"""Private links to a finished brochure: they expire, can be stopped, and never change.

Staff previews and Studio exports do not go through a link, so they are never counted. Staff who
open the customer's own link are counted like the customer, because the page has no sign-in.
"""

import hashlib
import logging
import secrets
import uuid
from datetime import UTC, datetime, timedelta

from sqlalchemy import or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.exceptions import AppError, ConflictError, ForbiddenError, NotFoundError
from app.core.rate_limit import document_open_rate_limiter
from app.models import (
    AdminRoleSlug,
    AdminUser,
    AuditLog,
    BrochureShareLink,
    EnquiryLead,
    Trip,
)
from app.schemas.brochure import (
    BrochureLinkCreatedResponse,
    BrochureLinkCreateRequest,
    BrochureLinkResponse,
    PublicBrochureLinkResponse,
)
from app.services.brochure.service import admin_brochure_pdf, check_admin_brochure
from app.services.private_storage import PrivateStorage, get_private_storage

logger = logging.getLogger(__name__)

# Reloading the page is not a new visit.
OPEN_GAP = timedelta(minutes=30)
LIST_LIMIT = 50
PURGE_LIMIT = 50
_GONE = "This brochure link has expired or was replaced. Ask us for a new one."


def _hash(raw_token: str) -> str:
    return hashlib.sha256(raw_token.encode()).hexdigest()


def _as_utc(value: datetime) -> datetime:
    return value.replace(tzinfo=UTC) if value.tzinfo is None else value.astimezone(UTC)


def _fields(link: BrochureShareLink, created_by_name: str | None) -> dict:
    ended = _as_utc(link.expires_at) <= datetime.now(UTC)
    return {
        "id": link.id,
        "prepared_for": link.prepared_for,
        "state": "REVOKED" if link.revoked_at else "EXPIRED" if ended else "ACTIVE",
        "expires_at": link.expires_at,
        "created_at": link.created_at,
        "created_by_name": created_by_name,
        "has_enquiry": link.lead_id is not None,
        "open_count": link.open_count,
        "download_count": link.download_count,
        "last_opened_at": link.last_opened_at,
    }


def _audit(db: AsyncSession, admin: AdminUser, action: str, link: BrochureShareLink) -> None:
    db.add(
        AuditLog(
            actor_admin_id=admin.id,
            action=action,
            resource_type="brochure_link",
            resource_id=str(link.id),
            details={"trip_id": str(link.trip_id)},
        )
    )


async def create_link(
    db: AsyncSession, trip_id: uuid.UUID, payload: BrochureLinkCreateRequest, *, admin: AdminUser
) -> BrochureLinkCreatedResponse:
    if payload.lead_id is not None:
        if admin.role.slug == AdminRoleSlug.CONTENT_MANAGER.value:
            raise ForbiddenError("Your role cannot link enquiries.")
        if await db.get(EnquiryLead, payload.lead_id) is None:
            raise NotFoundError("Enquiry was not found.")
    check = await check_admin_brochure(db, trip_id, payload.config)
    if not check.can_export:
        blocking = next(i.message for i in check.issues if i.severity == "blocking")
        raise ConflictError(f"Fix this before sharing: {blocking}")
    storage = get_private_storage()
    pdf, filename, trip = await admin_brochure_pdf(db, trip_id, payload.config)
    raw_token = secrets.token_urlsafe(32)
    link = BrochureShareLink(
        id=uuid.uuid4(),
        trip_id=trip_id,
        lead_id=payload.lead_id,
        trip_title=trip.title,
        prepared_for=payload.config.prepared_for,
        token_hash=_hash(raw_token),
        expires_at=datetime.now(UTC) + timedelta(days=payload.valid_days),
        filename=filename,
        pdf_size_bytes=len(pdf),
        created_by_admin_id=admin.id,
        open_count=0,
        download_count=0,
    )
    link.pdf_object_key = f"brochure-links/{link.id}.pdf"
    try:
        await storage.save(link.pdf_object_key, pdf, "application/pdf")
    except AppError:
        raise
    except Exception as exc:
        logger.error("Brochure link PDF was not stored (%s)", type(exc).__name__)
        raise AppError(
            "The brochure could not be saved to private storage. No link was made; try again.",
            status_code=503,
            code="storage_unavailable",
        ) from exc
    db.add(link)
    _audit(db, admin, "brochure_link.created", link)
    try:
        await db.commit()
    except Exception:
        await db.rollback()
        await _delete_file(storage, f"brochure-links/{link.id}.pdf")
        raise
    await db.refresh(link)
    # After the #, so the token never reaches server or proxy logs.
    return BrochureLinkCreatedResponse(
        **_fields(link, admin.full_name), path=f"/brochure#{raw_token}"
    )


async def list_links(db: AsyncSession, trip_id: uuid.UUID) -> list[BrochureLinkResponse]:
    if await db.get(Trip, trip_id) is None:
        raise NotFoundError("Trip was not found.")
    rows = await db.execute(
        select(BrochureShareLink, AdminUser.full_name, AdminUser.is_hidden)
        .outerjoin(AdminUser, AdminUser.id == BrochureShareLink.created_by_admin_id)
        .where(BrochureShareLink.trip_id == trip_id)
        .order_by(BrochureShareLink.created_at.desc())
        .limit(LIST_LIMIT)
    )
    return [
        BrochureLinkResponse(**_fields(link, None if hidden else name))
        for link, name, hidden in rows
    ]


async def revoke_link(
    db: AsyncSession, trip_id: uuid.UUID, link_id: uuid.UUID, *, admin: AdminUser
) -> None:
    link = await db.scalar(
        select(BrochureShareLink)
        .where(BrochureShareLink.id == link_id, BrochureShareLink.trip_id == trip_id)
        .with_for_update()
    )
    if link is None:
        raise NotFoundError("Brochure link was not found.")
    if link.revoked_at is None:
        link.revoked_at = datetime.now(UTC)
        _audit(db, admin, "brochure_link.revoked", link)
    await db.commit()


def _check_limit(client_ip: str | None) -> None:
    settings = get_settings()
    document_open_rate_limiter.check(
        f"brochure_open:{client_ip or 'unknown'}",
        max_attempts=settings.document_open_rate_limit_max_attempts,
        window_seconds=settings.document_open_rate_limit_window_seconds,
    )


async def _find(db: AsyncSession, raw_token: str) -> BrochureShareLink:
    link = await db.scalar(
        select(BrochureShareLink).where(BrochureShareLink.token_hash == _hash(raw_token))
    )
    if (
        link is None
        or link.revoked_at is not None
        or link.pdf_object_key is None
        or _as_utc(link.expires_at) <= datetime.now(UTC)
    ):
        raise NotFoundError(_GONE)
    return link


async def open_link(
    db: AsyncSession, raw_token: str, *, client_ip: str | None
) -> PublicBrochureLinkResponse:
    _check_limit(client_ip)
    link = await _find(db, raw_token)
    view = PublicBrochureLinkResponse(
        trip_title=link.trip_title,
        prepared_for=link.prepared_for,
        expires_at=link.expires_at,
        size_bytes=link.pdf_size_bytes,
    )
    now = datetime.now(UTC)
    # One statement, so two tabs opening together count once.
    await db.execute(
        update(BrochureShareLink)
        .where(
            BrochureShareLink.id == link.id,
            or_(
                BrochureShareLink.last_opened_at.is_(None),
                BrochureShareLink.last_opened_at < now - OPEN_GAP,
            ),
        )
        .values(
            open_count=BrochureShareLink.open_count + 1,
            first_opened_at=link.first_opened_at or now,
            last_opened_at=now,
        )
        .execution_options(synchronize_session=False)
    )
    await db.commit()
    return view


async def link_pdf(db: AsyncSession, raw_token: str, *, client_ip: str | None) -> tuple[bytes, str]:
    _check_limit(client_ip)
    link = await _find(db, raw_token)
    link_id, key, filename = link.id, link.pdf_object_key, link.filename
    assert key is not None
    try:
        pdf = await get_private_storage().read(key)
    except AppError:
        raise
    except Exception as exc:
        logger.error("Brochure link PDF was not read (%s)", type(exc).__name__)
        raise AppError(
            "The brochure is not available right now. Try again.",
            status_code=503,
            code="storage_unavailable",
        ) from exc
    await db.execute(
        update(BrochureShareLink)
        .where(BrochureShareLink.id == link_id)
        .values(download_count=BrochureShareLink.download_count + 1)
        .execution_options(synchronize_session=False)
    )
    await db.commit()
    return pdf, filename


async def _delete_file(storage: PrivateStorage, key: str) -> bool:
    try:
        await storage.delete(key)
    except Exception as exc:  # noqa: BLE001 - tried again on the next pass
        logger.warning("A brochure link PDF was not removed (%s)", type(exc).__name__)
        return False
    return True


async def delete_ended_link_files(db: AsyncSession) -> int:
    """Remove the PDFs of links that expired or were stopped. The counts stay for reporting."""
    links = (
        await db.scalars(
            select(BrochureShareLink)
            .where(
                BrochureShareLink.pdf_object_key.is_not(None),
                or_(
                    BrochureShareLink.revoked_at.is_not(None),
                    BrochureShareLink.expires_at <= datetime.now(UTC),
                ),
            )
            .order_by(BrochureShareLink.expires_at)
            .limit(PURGE_LIMIT)
            .with_for_update(skip_locked=True)
        )
    ).all()
    if not links:
        return 0
    storage = get_private_storage()
    deleted = 0
    for link in links:
        if link.pdf_object_key and await _delete_file(storage, link.pdf_object_key):
            link.pdf_object_key = None
            deleted += 1
    await db.commit()
    return deleted
