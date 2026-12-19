"""The private link a customer gets for a quotation: read it, ask for changes, accept it.

Every answer comes from the issued copy, never from live data. Accepting reserves no seats and
takes no money; staff still create the booking.
"""

import hashlib
import secrets
import uuid
from datetime import UTC, datetime, timedelta

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.exceptions import ConflictError, NotFoundError
from app.core.rate_limit import document_open_rate_limiter
from app.models import (
    AdminRole,
    AdminRoleSlug,
    AdminUser,
    AuditLog,
    Quotation,
    QuotationEvent,
    QuotationEventKind,
    QuotationStatus,
    QuotationVersion,
)
from app.schemas.quotation_document import QuotationDocument
from app.schemas.quotations import (
    QuotationEventResponse,
    QuotationLinkAcceptRequest,
    QuotationLinkChangeRequest,
    QuotationLinkResponse,
    QuotationShareResponse,
)
from app.services.notifications import load_muted_kinds, notify
from app.services.quotation_documents import get_version, read_issued_pdf
from app.services.quotations import accept_quotation, is_expired, lock_quotation

SHARE_VALID_DAYS = 60
# Reloading the page is not a new visit.
OPEN_EVENT_GAP = timedelta(minutes=30)
REPLY_LIMIT = 10
REPLY_WINDOW_SECONDS = 3600
_EVENT_LIMIT = 200
_GONE = "This quotation link is invalid or has expired."


def _hash(raw_token: str) -> str:
    return hashlib.sha256(raw_token.encode()).hexdigest()


def _as_utc(value: datetime) -> datetime:
    return value.replace(tzinfo=UTC) if value.tzinfo is None else value.astimezone(UTC)


def _audit(
    db: AsyncSession,
    quotation: Quotation,
    action: str,
    admin_id: uuid.UUID | None = None,
    **details: object,
) -> None:
    db.add(
        AuditLog(
            actor_admin_id=admin_id,
            action=action,
            resource_type="quotation",
            resource_id=str(quotation.id),
            details=details,
        )
    )


async def share_quotation(
    db: AsyncSession, quotation_id: uuid.UUID, *, admin: AdminUser
) -> QuotationShareResponse:
    """Make a new link. An earlier link stops working."""
    quotation = await lock_quotation(db, quotation_id)
    if await get_version(db, quotation_id) is None:
        raise ConflictError("Send the quotation first. The link shows the copy that was sent.")
    raw_token = secrets.token_urlsafe(32)
    expires_at = datetime.now(UTC) + timedelta(days=SHARE_VALID_DAYS)
    quotation.share_token_hash = _hash(raw_token)
    quotation.share_expires_at = expires_at
    _audit(db, quotation, "quotation.link_created", admin.id, reference=quotation.reference)
    await db.commit()
    # After the #, so the token never reaches server or proxy logs.
    return QuotationShareResponse(path=f"/quotation#{raw_token}", expires_at=expires_at)


async def unshare_quotation(
    db: AsyncSession, quotation_id: uuid.UUID, *, admin: AdminUser
) -> None:
    quotation = await lock_quotation(db, quotation_id)
    if quotation.share_token_hash is None:
        return
    quotation.share_token_hash = None
    quotation.share_expires_at = None
    _audit(db, quotation, "quotation.link_removed", admin.id, reference=quotation.reference)
    await db.commit()


async def list_events(db: AsyncSession, quotation_id: uuid.UUID) -> list[QuotationEventResponse]:
    if await db.get(Quotation, quotation_id) is None:
        raise NotFoundError("Quotation was not found.")
    rows = await db.scalars(
        select(QuotationEvent)
        .where(QuotationEvent.quotation_id == quotation_id)
        .order_by(QuotationEvent.created_at.desc())
        .limit(_EVENT_LIMIT)
    )
    return [QuotationEventResponse.model_validate(row, from_attributes=True) for row in rows]


def _check_open_limit(client_ip: str | None) -> None:
    settings = get_settings()
    document_open_rate_limiter.check(
        f"quote_open:{client_ip or 'unknown'}",
        max_attempts=settings.document_open_rate_limit_max_attempts,
        window_seconds=settings.document_open_rate_limit_window_seconds,
    )


async def _find(
    db: AsyncSession, raw_token: str, *, lock: bool = False
) -> tuple[Quotation, QuotationVersion]:
    quotation = await db.scalar(
        select(Quotation).where(Quotation.share_token_hash == _hash(raw_token))
    )
    if quotation is not None and lock:
        quotation = await lock_quotation(db, quotation.id)
        # The link may have been replaced while waiting for the lock.
        if quotation.share_token_hash != _hash(raw_token):
            quotation = None
    if (
        quotation is None
        or quotation.share_expires_at is None
        or _as_utc(quotation.share_expires_at) <= datetime.now(UTC)
    ):
        raise NotFoundError(_GONE)
    version = await get_version(db, quotation.id)
    if version is None:
        raise NotFoundError(_GONE)
    return quotation, version


def _state(quotation: Quotation) -> str:
    if quotation.status == QuotationStatus.DRAFT.value:
        return "UPDATING"
    if quotation.status == QuotationStatus.SENT.value:
        return "EXPIRED" if is_expired(quotation) else "OPEN"
    return quotation.status


async def _view(
    db: AsyncSession, quotation: Quotation, version: QuotationVersion
) -> QuotationLinkResponse:
    requested_at = await db.scalar(
        select(func.max(QuotationEvent.created_at)).where(
            QuotationEvent.quotation_id == quotation.id,
            QuotationEvent.revision == version.revision,
            QuotationEvent.kind == QuotationEventKind.CHANGES_REQUESTED.value,
        )
    )
    return QuotationLinkResponse(
        state=_state(quotation),  # type: ignore[arg-type]
        document=QuotationDocument.model_validate(version.document),
        accepted_option_key=quotation.accepted_option_key,
        accepted_at=quotation.accepted_at,
        change_requested_at=requested_at,
    )


def _record(
    db: AsyncSession,
    quotation: Quotation,
    revision: int,
    kind: QuotationEventKind,
    *,
    option_key: str | None = None,
    customer_name: str | None = None,
    message: str | None = None,
) -> None:
    db.add(
        QuotationEvent(
            quotation_id=quotation.id,
            revision=revision,
            kind=kind.value,
            option_key=option_key,
            customer_name=customer_name,
            message=message,
            created_at=datetime.now(UTC),
        )
    )


async def open_link(
    db: AsyncSession, raw_token: str, *, client_ip: str | None
) -> QuotationLinkResponse:
    _check_open_limit(client_ip)
    quotation, version = await _find(db, raw_token)
    last_open = await db.scalar(
        select(func.max(QuotationEvent.created_at)).where(
            QuotationEvent.quotation_id == quotation.id,
            QuotationEvent.revision == version.revision,
            QuotationEvent.kind == QuotationEventKind.OPENED.value,
        )
    )
    if last_open is None or datetime.now(UTC) - _as_utc(last_open) > OPEN_EVENT_GAP:
        _record(db, quotation, version.revision, QuotationEventKind.OPENED)
        await db.commit()
    return await _view(db, quotation, version)


async def link_pdf(
    db: AsyncSession, raw_token: str, *, client_ip: str | None
) -> tuple[bytes, str]:
    _check_open_limit(client_ip)
    quotation, version = await _find(db, raw_token)
    pdf = await read_issued_pdf(version)
    _record(db, quotation, version.revision, QuotationEventKind.PDF_DOWNLOADED)
    await db.commit()
    return pdf, f"quotation-{quotation.reference}.pdf"


def _check_reply_limit(client_ip: str | None) -> None:
    document_open_rate_limiter.check(
        f"quote_reply:{client_ip or 'unknown'}",
        max_attempts=REPLY_LIMIT,
        window_seconds=REPLY_WINDOW_SECONDS,
    )


async def _notify_staff(db: AsyncSession, title: str) -> None:
    staff = list(
        await db.scalars(
            select(AdminUser.id)
            .join(AdminRole, AdminRole.id == AdminUser.role_id)
            .where(
                AdminUser.is_active.is_(True),
                AdminRole.slug.in_(
                    [AdminRoleSlug.OPERATIONS_MANAGER.value, AdminRoleSlug.SUPER_ADMIN.value]
                ),
            )
        )
    )
    muted = await load_muted_kinds(db, staff)
    for admin_id in staff:
        notify(db, admin_id, "quotation.reply", title, "quotations", muted_by_admin=muted)


def _require_current(quotation: Quotation, version: QuotationVersion, seen_revision: int) -> None:
    if version.revision != seen_revision or quotation.revision != seen_revision:
        raise ConflictError("This quotation has been updated. Reload the page to see it.")


async def accept_link(
    db: AsyncSession, payload: QuotationLinkAcceptRequest, *, client_ip: str | None
) -> QuotationLinkResponse:
    _check_reply_limit(client_ip)
    quotation, version = await _find(db, payload.token, lock=True)
    already = quotation.status == QuotationStatus.ACCEPTED.value
    if already and (not quotation.options or quotation.accepted_option_key == payload.option_key):
        return await _view(db, quotation, version)  # A repeated tap changes nothing.
    _require_current(quotation, version, payload.revision)
    accept_quotation(quotation, payload.option_key)
    _record(
        db,
        quotation,
        version.revision,
        QuotationEventKind.ACCEPTED,
        option_key=quotation.accepted_option_key,
        customer_name=payload.name,
    )
    _audit(
        db,
        quotation,
        "quotation.accepted_by_customer",
        revision=version.revision,
        option=quotation.accepted_option_key,
        pdf_sha256=version.pdf_sha256,
    )
    await _notify_staff(db, f"{quotation.reference} was accepted by the customer")
    await db.commit()
    return await _view(db, quotation, version)


async def request_changes(
    db: AsyncSession, payload: QuotationLinkChangeRequest, *, client_ip: str | None
) -> QuotationLinkResponse:
    _check_reply_limit(client_ip)
    quotation, version = await _find(db, payload.token, lock=True)
    if quotation.status != QuotationStatus.SENT.value:
        raise ConflictError("This quotation is no longer open for changes. Please contact us.")
    _require_current(quotation, version, payload.revision)
    _record(
        db,
        quotation,
        version.revision,
        QuotationEventKind.CHANGES_REQUESTED,
        message=payload.message,
    )
    _audit(db, quotation, "quotation.changes_requested", revision=version.revision)
    await _notify_staff(db, f"Changes requested on {quotation.reference}")
    await db.commit()
    return await _view(db, quotation, version)
