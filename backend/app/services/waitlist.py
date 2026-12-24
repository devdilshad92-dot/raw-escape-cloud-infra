"""Sold-out batch waitlist: public sign-up, expiring seat offers, and admin actions.

Offer lifecycle:

* When seats reopen, eligible WAITING entries in join order (never splitting groups; larger
  groups keep their place and are skipped) receive an OFFER that holds `seats_requested`
  inside `batch.reserved_seats` until `WAITLIST_OFFER_HOLD_MINUTES` or departure day
  00:00 IST, whichever is earlier.
* Opening the private link and pressing Accept atomically releases the offer hold and
  creates a normal RESERVED website booking in the same transaction under the batch lock.
* Paid confirmation is unchanged: only a verified payment confirms the booking.
* Declining or expiring an offer releases the held seats and offers them to the next
  eligible waiting entry.
"""

import hashlib
import logging
import secrets
import uuid
from datetime import UTC, datetime, time, timedelta

from fastapi import status
from pydantic import ValidationError
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.clock import BUSINESS_TZ, today_ist
from app.core.config import get_settings
from app.core.exceptions import AppError, ConflictError, NotFoundError
from app.core.phone import to_e164
from app.core.rate_limit import waitlist_rate_limiter
from app.core.security import create_booking_lookup_token
from app.integrations.whatsapp.client import NotificationGateway, NotificationResult
from app.models import (
    AdminUser,
    AuditLog,
    Batch,
    BatchWaitlistEntry,
    Booking,
    Customer,
    MessageStatus,
)
from app.models.batch import BOOKING_CLOSED_MESSAGE, is_batch_booking_closed
from app.models.trip import is_trip_published_now
from app.schemas.booking import BookingCreateRequest
from app.schemas.waitlist import (
    AdminWaitlistEntryResponse,
    AdminWaitlistOfferLinkResponse,
    WaitlistJoinRequest,
    WaitlistJoinResponse,
    WaitlistOfferAcceptResponse,
    WaitlistOfferPackage,
    WaitlistOfferPublicResponse,
)
from app.services.booking import _create_seat_reservation_core, is_online_booking_enabled
from app.services.outbound_messages import SEND_ERROR, send_once
from app.services.public_catalog import clean_packages
from app.services.trip_availability import ensure_trip_open_for_booking

logger = logging.getLogger(__name__)

CLAIMED_STATUS = "pending"
INVALID_OFFER_MESSAGE = "This offer link is not valid."
PAUSED_ACCEPT_MESSAGE = "Online booking is paused; we will contact you."


def _hash_token(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def _as_utc(value: datetime | None) -> datetime | None:
    if value is None:
        return None
    if value.tzinfo is None:
        return value.replace(tzinfo=UTC)
    return value.astimezone(UTC)


def _offer_url(raw_token: str) -> str:
    base = get_settings().public_site_url.rstrip("/")
    return f"{base}/waitlist-offer#t={raw_token}"


def _offer_expires_at(batch: Batch, now: datetime) -> datetime | None:
    """Return offer expiry capped at departure day 00:00 IST, or None if already passed."""
    hold_until = now + timedelta(minutes=get_settings().waitlist_offer_hold_minutes)
    start_midnight_utc = datetime.combine(
        batch.start_date, time.min, tzinfo=BUSINESS_TZ
    ).astimezone(UTC)
    if start_midnight_utc <= now:
        return None
    return min(hold_until, start_midnight_utc)


def _first_name(full_name: str) -> str:
    parts = full_name.strip().split()
    return parts[0] if parts else "Traveller"


def _release_batch_hold(batch: Batch, seat_count: int) -> None:
    """Release held seats without ever going negative, reopening FULL batches if free."""
    batch.reserved_seats = max(0, batch.reserved_seats - seat_count)
    if batch.status == "FULL" and batch.seats_left > 0:
        batch.status = "OPEN"


def _check_offer_rate_limit(client_ip: str | None) -> None:
    settings = get_settings()
    waitlist_rate_limiter.check(
        f"waitlist-offer:{client_ip or 'unknown'}",
        max_attempts=settings.waitlist_offer_rate_limit_max_attempts,
        window_seconds=settings.waitlist_rate_limit_window_seconds,
    )


def _invalid_offer_error() -> AppError:
    return AppError(
        status_code=status.HTTP_410_GONE,
        code="waitlist_offer_invalid",
        message=INVALID_OFFER_MESSAGE,
    )


def _to_public_offer(
    entry: BatchWaitlistEntry, batch: Batch, *, status_override: str | None = None
) -> WaitlistOfferPublicResponse:
    packages = clean_packages(batch.trip.packages)
    return WaitlistOfferPublicResponse(
        trip_title=batch.trip.title,
        trip_slug=batch.trip.slug,
        price_per_seat_inr=batch.price_inr,
        packages=[
            WaitlistOfferPackage(id=p["id"], name=p["name"], price_inr=p["price_inr"])
            for p in packages
        ],
        batch_code=batch.batch_code,
        start_date=batch.start_date,
        end_date=batch.end_date,
        seats_requested=entry.seats_requested,
        status=status_override or entry.offer_status,
        expires_at=_as_utc(entry.offer_expires_at),
        first_name=_first_name(entry.name),
    )


def _to_admin_response(entry: BatchWaitlistEntry) -> AdminWaitlistEntryResponse:
    return AdminWaitlistEntryResponse(
        id=entry.id,
        batch_id=entry.batch_id,
        batch_code=entry.batch.batch_code,
        trip_title=entry.batch.trip.title,
        start_date=entry.batch.start_date,
        seats_left=entry.batch.seats_left,
        name=entry.name,
        email=entry.email,
        phone=entry.phone,
        seats_requested=entry.seats_requested,
        whatsapp_opt_in=entry.whatsapp_opt_in,
        notified_at=_as_utc(entry.notified_at),
        notification_status=entry.notification_status,
        offer_status=entry.offer_status,
        offered_at=_as_utc(entry.offered_at),
        offer_expires_at=_as_utc(entry.offer_expires_at),
        offer_booking_reference=(
            entry.offer_booking.public_reference if entry.offer_booking is not None else None
        ),
        created_at=_as_utc(entry.created_at) or entry.created_at,
    )


async def join_waitlist(
    db: AsyncSession,
    batch_id: uuid.UUID,
    payload: WaitlistJoinRequest,
    *,
    client_ip: str | None = None,
) -> WaitlistJoinResponse:
    settings = get_settings()
    waitlist_rate_limiter.check(
        f"waitlist:{client_ip or 'unknown'}",
        max_attempts=settings.waitlist_rate_limit_max_attempts,
        window_seconds=settings.waitlist_rate_limit_window_seconds,
    )

    # Batch first, then the entry, like every offer path: an offer being made at the same
    # moment cannot hold seats for a group size that this join then changes.
    batch = (
        await db.execute(
            select(Batch)
            .options(selectinload(Batch.trip))
            .where(Batch.id == batch_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
    ).scalar_one_or_none()
    if batch is None or not batch.is_published or not is_trip_published_now(batch.trip):
        raise NotFoundError("Departure batch was not found.")
    ensure_trip_open_for_booking(batch.trip)
    if batch.start_date < today_ist() or batch.status not in {"OPEN", "FULL"}:
        raise ConflictError("This departure is no longer taking bookings or waitlist sign-ups.")
    if is_batch_booking_closed(batch):
        raise ConflictError(BOOKING_CLOSED_MESSAGE)
    if batch.seats_left >= payload.seats_requested:
        raise ConflictError("Seats are available for this departure. Please book directly.")

    entry = await db.scalar(
        select(BatchWaitlistEntry)
        .where(
            BatchWaitlistEntry.batch_id == batch.id,
            BatchWaitlistEntry.email == payload.email,
        )
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if entry is None:
        entry = BatchWaitlistEntry(batch_id=batch.id, email=payload.email)
        db.add(entry)
    elif entry.offer_status == "OFFERED":
        raise ConflictError(
            "You already have an active seat offer for this departure. "
            "Open your offer link or contact us."
        )
    elif entry.offer_status == "ACCEPTED":
        raise ConflictError("You have already accepted a seat offer for this departure.")
    else:
        if entry.offer_status in {"DECLINED", "EXPIRED"}:
            # A declined or lapsed offer goes to the back of the line, so it cannot jump
            # ahead of people who kept waiting.
            entry.created_at = datetime.now(UTC)
        entry.offer_status = "WAITING"
        entry.offer_token_hash = None
        entry.offered_at = None
        entry.offer_expires_at = None
        entry.offer_closed_at = None
        entry.offer_booking_id = None

    entry.name = payload.name
    entry.phone = payload.phone
    entry.seats_requested = payload.seats_requested
    entry.whatsapp_opt_in = payload.whatsapp_opt_in
    entry.notified_at = None
    entry.notification_status = None
    await db.commit()
    return WaitlistJoinResponse(batch_id=batch.id, seats_requested=payload.seats_requested)


async def make_offers_for_batch(
    db: AsyncSession,
    batch_id: uuid.UUID,
    *,
    notifier: NotificationGateway,
) -> list[tuple[BatchWaitlistEntry, str]]:
    """Hold seats for the next eligible WAITING entries in join order and notify them."""
    batch = (
        await db.execute(
            select(Batch)
            .options(selectinload(Batch.trip))
            .where(Batch.id == batch_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
    ).scalar_one_or_none()
    now = datetime.now(UTC)
    if (
        batch is None
        or batch.seats_left <= 0
        or batch.status not in {"OPEN", "FULL"}
        or batch.start_date < today_ist()
        or is_batch_booking_closed(batch, now=now)
        or not await is_online_booking_enabled(db)
    ):
        await db.rollback()
        return []

    expires_at = _offer_expires_at(batch, now)
    if expires_at is None:
        await db.rollback()
        return []

    waiting = (
        (
            await db.execute(
                select(BatchWaitlistEntry)
                .where(
                    BatchWaitlistEntry.batch_id == batch_id,
                    BatchWaitlistEntry.offer_status == "WAITING",
                )
                .order_by(BatchWaitlistEntry.created_at.asc(), BatchWaitlistEntry.id.asc())
                .with_for_update(skip_locked=True)
            )
        )
        .scalars()
        .all()
    )
    free = batch.seats_left
    offered: list[tuple[BatchWaitlistEntry, str]] = []
    for entry in waiting:
        if entry.seats_requested <= free:
            raw_token = secrets.token_urlsafe(32)
            entry.offer_status = "OFFERED"
            entry.offer_token_hash = _hash_token(raw_token)
            entry.offered_at = now
            entry.offer_expires_at = expires_at
            entry.offer_closed_at = None
            entry.offer_booking_id = None
            entry.notified_at = now
            entry.notification_status = CLAIMED_STATUS
            batch.reserved_seats += entry.seats_requested
            free -= entry.seats_requested
            offered.append((entry, raw_token))

    if not offered:
        # Nothing changed; commit (not rollback) so locks end without expiring the
        # caller's loaded objects.
        await db.commit()
        return []

    if batch.seats_left == 0 and batch.status == "OPEN":
        batch.status = "FULL"
    trip_title = batch.trip.title
    batch_code = batch.batch_code
    await db.commit()

    for entry, raw_token in offered:
        customer_id = await db.scalar(
            select(Customer.id).where(Customer.phone == (to_e164(entry.phone) or ""))
        )
        offer_url = _offer_url(raw_token)

        async def _send(
            entry: BatchWaitlistEntry = entry, offer_url: str = offer_url
        ) -> NotificationResult:
            return await notifier.send_waitlist_seats_available(
                entry,
                trip_title=trip_title,
                batch_code=batch_code,
                seats_left=entry.seats_requested,
                offer_url=offer_url,
            )

        # One message per offer: a retry of the same offer never sends it again.
        row, _ = await send_once(
            db,
            key=f"waitlist_offer:{entry.id}:{entry.offered_at.isoformat()}",
            send=_send,
            customer_id=customer_id,
        )
        if row.status == MessageStatus.SENT.value:
            entry.notification_status = "sent:whatsapp"
        elif row.failure_code == SEND_ERROR:
            logger.warning("Waitlist offer notification failed for entry %s", entry.id)
            entry.notification_status = "failed"
        else:
            entry.notification_status = f"skipped:{row.failure_code}"
    await db.commit()
    return offered


async def notify_waitlist_for_batch(
    db: AsyncSession, batch_id: uuid.UUID, *, notifier: NotificationGateway
) -> int:
    """Create seat offers for waiting travellers on a batch. Returns count offered."""
    offered = await make_offers_for_batch(db, batch_id, notifier=notifier)
    return len(offered)


async def trigger_waitlist_notifications(
    db: AsyncSession, batch_id: uuid.UUID, *, notifier: NotificationGateway
) -> None:
    """Best-effort hook for flows that release seats; it never fails the caller."""
    try:
        await make_offers_for_batch(db, batch_id, notifier=notifier)
    except Exception:
        logger.exception("Waitlist offer hook failed for batch %s", batch_id)
        await db.rollback()


async def expire_waitlist_offers(
    db: AsyncSession,
    *,
    now: datetime | None = None,
) -> int:
    """Release held seats for expired OFFERED entries. Idempotent and deadlock-safe."""
    current_time = _as_utc(now) or datetime.now(UTC)
    candidates = (
        await db.execute(
            select(BatchWaitlistEntry.id, BatchWaitlistEntry.batch_id).where(
                BatchWaitlistEntry.offer_status == "OFFERED",
                BatchWaitlistEntry.offer_expires_at.is_not(None),
                BatchWaitlistEntry.offer_expires_at <= current_time,
            )
        )
    ).all()
    if not candidates:
        return 0

    candidate_ids = [row.id for row in candidates]
    batch_ids = sorted({row.batch_id for row in candidates}, key=str)

    # Lock batches in deterministic id order first, matching accept/decline lock ordering.
    batches = (
        (
            await db.execute(
                select(Batch)
                .where(Batch.id.in_(batch_ids))
                .order_by(Batch.id.asc())
                .with_for_update()
                .execution_options(populate_existing=True)
            )
        )
        .scalars()
        .all()
    )
    batches_by_id = {b.id: b for b in batches}

    entries = (
        (
            await db.execute(
                select(BatchWaitlistEntry)
                .where(
                    BatchWaitlistEntry.id.in_(candidate_ids),
                    BatchWaitlistEntry.offer_status == "OFFERED",
                    BatchWaitlistEntry.offer_expires_at.is_not(None),
                    BatchWaitlistEntry.offer_expires_at <= current_time,
                )
                .order_by(BatchWaitlistEntry.id.asc())
                .with_for_update(skip_locked=True)
                .execution_options(populate_existing=True)
            )
        )
        .scalars()
        .all()
    )

    expired_count = 0
    for entry in entries:
        expires_at = _as_utc(entry.offer_expires_at)
        if entry.offer_status != "OFFERED" or expires_at is None or expires_at > current_time:
            continue
        batch = batches_by_id.get(entry.batch_id)
        if batch is not None:
            _release_batch_hold(batch, entry.seats_requested)
        entry.offer_status = "EXPIRED"
        entry.offer_closed_at = current_time
        expired_count += 1

    await db.commit()
    return expired_count


async def notify_open_waitlists(db: AsyncSession, *, notifier: NotificationGateway) -> int:
    """Sweep every batch with WAITING entries; used by the periodic worker."""
    batch_ids = (
        (
            await db.execute(
                select(BatchWaitlistEntry.batch_id)
                .where(BatchWaitlistEntry.offer_status == "WAITING")
                .distinct()
            )
        )
        .scalars()
        .all()
    )
    total = 0
    for batch_id in batch_ids:
        total += len(await make_offers_for_batch(db, batch_id, notifier=notifier))
    return total


async def resolve_offer(
    db: AsyncSession,
    token: str,
    *,
    client_ip: str | None = None,
) -> WaitlistOfferPublicResponse:
    """Return a minimal public view of an offer link without exposing contact details."""
    _check_offer_rate_limit(client_ip)
    token_hash = _hash_token(token)
    entry = (
        await db.execute(
            select(BatchWaitlistEntry)
            .options(selectinload(BatchWaitlistEntry.batch).selectinload(Batch.trip))
            .where(BatchWaitlistEntry.offer_token_hash == token_hash)
        )
    ).scalar_one_or_none()
    if entry is None:
        raise _invalid_offer_error()

    effective_status = entry.offer_status
    expires_at = _as_utc(entry.offer_expires_at)
    if effective_status == "OFFERED" and expires_at is not None and expires_at <= datetime.now(UTC):
        effective_status = "EXPIRED"
    return _to_public_offer(entry, entry.batch, status_override=effective_status)


def _conflict_for_inactive_offer(offer_status: str) -> ConflictError:
    if offer_status == "DECLINED":
        return ConflictError("This offer has already been declined.")
    if offer_status == "EXPIRED":
        return ConflictError("This offer has expired and the seats have been released.")
    if offer_status == "ACCEPTED":
        return ConflictError("This offer has already been accepted.")
    return ConflictError("This offer is no longer active.")


async def accept_offer(
    db: AsyncSession,
    token: str,
    *,
    accepted_policy_id: uuid.UUID | None = None,
    package_id: str | None = None,
    client_ip: str | None = None,
) -> WaitlistOfferAcceptResponse:
    """Release the offer hold and create a normal RESERVED booking in one transaction."""
    _check_offer_rate_limit(client_ip)
    token_hash = _hash_token(token)
    preview = (
        await db.execute(
            select(BatchWaitlistEntry.id, BatchWaitlistEntry.batch_id).where(
                BatchWaitlistEntry.offer_token_hash == token_hash
            )
        )
    ).first()
    if preview is None:
        raise _invalid_offer_error()

    # Lock batch first, then entry, matching every other waitlist/booking transition.
    batch = (
        await db.execute(
            select(Batch)
            .options(selectinload(Batch.trip))
            .where(Batch.id == preview.batch_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
    ).scalar_one_or_none()
    entry = (
        await db.execute(
            select(BatchWaitlistEntry)
            .where(BatchWaitlistEntry.id == preview.id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
    ).scalar_one_or_none()
    if batch is None or entry is None or entry.offer_token_hash != token_hash:
        raise _invalid_offer_error()

    if entry.offer_status == "ACCEPTED" and entry.offer_booking_id is not None:
        existing_booking = await db.get(Booking, entry.offer_booking_id)
        if existing_booking is None:
            raise ConflictError("The booking for this offer is no longer available.")
        return WaitlistOfferAcceptResponse(
            public_reference=existing_booking.public_reference,
            lookup_token=create_booking_lookup_token(existing_booking.public_reference),
        )

    if entry.offer_status != "OFFERED":
        raise _conflict_for_inactive_offer(entry.offer_status)

    now = datetime.now(UTC)
    expires_at = _as_utc(entry.offer_expires_at)
    if expires_at is not None and expires_at <= now:
        raise _conflict_for_inactive_offer("EXPIRED")

    if not await is_online_booking_enabled(db):
        raise ConflictError(PAUSED_ACCEPT_MESSAGE)

    seat_count = entry.seats_requested
    batch.reserved_seats = max(0, batch.reserved_seats - seat_count)
    await db.flush()

    try:
        payload = BookingCreateRequest(
            batch_id=batch.id,
            seat_count=seat_count,
            lead_name=entry.name,
            lead_email=entry.email,
            lead_phone=entry.phone,
            whatsapp_opt_in=entry.whatsapp_opt_in,
            idempotency_key=f"waitlist-offer:{entry.id}",
            accepted_policy_id=accepted_policy_id,
            package_id=package_id,
        )
    except ValidationError as exc:
        await db.rollback()
        raise AppError(
            "We could not use the details saved on your waitlist entry. Please contact us.",
            status_code=422,
            code="validation_error",
        ) from exc
    # The core checks the refund-policy consent and the package exactly like checkout;
    # if either fails, the whole transaction rolls back and the offer keeps its hold.
    try:
        booking_resp, _ = await _create_seat_reservation_core(
            db,
            payload,
            idempotency_key=f"waitlist-offer:{entry.id}",
            allow_reserved_key_prefix=True,
            skip_rate_limit=True,
            commit=False,
        )
    except Exception:
        # Any refusal (policy, package, hold limit) must leave the offer's hold untouched.
        await db.rollback()
        raise
    entry.offer_status = "ACCEPTED"
    entry.offer_booking_id = uuid.UUID(booking_resp.id)
    entry.offer_closed_at = now
    await db.commit()

    lookup_token = booking_resp.lookup_token or create_booking_lookup_token(
        booking_resp.public_reference
    )
    return WaitlistOfferAcceptResponse(
        public_reference=booking_resp.public_reference,
        lookup_token=lookup_token,
    )


async def decline_offer(
    db: AsyncSession,
    token: str,
    *,
    notifier: NotificationGateway,
    client_ip: str | None = None,
) -> WaitlistOfferPublicResponse:
    """Decline an active offer, release its hold, and immediately offer the next entry."""
    _check_offer_rate_limit(client_ip)
    token_hash = _hash_token(token)
    preview = (
        await db.execute(
            select(BatchWaitlistEntry.id, BatchWaitlistEntry.batch_id).where(
                BatchWaitlistEntry.offer_token_hash == token_hash
            )
        )
    ).first()
    if preview is None:
        raise _invalid_offer_error()

    batch = (
        await db.execute(
            select(Batch)
            .options(selectinload(Batch.trip))
            .where(Batch.id == preview.batch_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
    ).scalar_one_or_none()
    entry = (
        await db.execute(
            select(BatchWaitlistEntry)
            .where(BatchWaitlistEntry.id == preview.id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
    ).scalar_one_or_none()
    if batch is None or entry is None or entry.offer_token_hash != token_hash:
        raise _invalid_offer_error()

    if entry.offer_status != "OFFERED":
        raise _conflict_for_inactive_offer(entry.offer_status)

    now = datetime.now(UTC)
    expires_at = _as_utc(entry.offer_expires_at)
    if expires_at is not None and expires_at <= now:
        raise _conflict_for_inactive_offer("EXPIRED")

    _release_batch_hold(batch, entry.seats_requested)
    entry.offer_status = "DECLINED"
    entry.offer_closed_at = now
    response = _to_public_offer(entry, batch, status_override="DECLINED")
    await db.commit()

    await trigger_waitlist_notifications(db, batch.id, notifier=notifier)
    return response


async def list_admin_waitlist(
    db: AsyncSession, *, batch_id: uuid.UUID | None = None
) -> list[AdminWaitlistEntryResponse]:
    stmt = (
        select(BatchWaitlistEntry)
        .options(
            selectinload(BatchWaitlistEntry.batch).selectinload(Batch.trip),
            selectinload(BatchWaitlistEntry.offer_booking),
        )
        .order_by(BatchWaitlistEntry.created_at.asc())
    )
    if batch_id is not None:
        stmt = stmt.where(BatchWaitlistEntry.batch_id == batch_id)
    entries = (await db.execute(stmt)).scalars().all()
    return [_to_admin_response(entry) for entry in entries]


async def _load_locked_entry_and_batch(
    db: AsyncSession, entry_id: uuid.UUID
) -> tuple[Batch, BatchWaitlistEntry]:
    preview = (
        await db.execute(
            select(BatchWaitlistEntry.batch_id).where(BatchWaitlistEntry.id == entry_id)
        )
    ).scalar_one_or_none()
    if preview is None:
        raise NotFoundError("Waitlist entry was not found.")

    batch = (
        await db.execute(
            select(Batch)
            .options(selectinload(Batch.trip))
            .where(Batch.id == preview)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
    ).scalar_one_or_none()
    entry = (
        await db.execute(
            select(BatchWaitlistEntry)
            .options(selectinload(BatchWaitlistEntry.offer_booking))
            .where(BatchWaitlistEntry.id == entry_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
    ).scalar_one_or_none()
    if batch is None or entry is None:
        raise NotFoundError("Waitlist entry was not found.")
    entry.batch = batch
    return batch, entry


async def admin_offer_waitlist_entry(
    db: AsyncSession,
    entry_id: uuid.UUID,
    *,
    admin: AdminUser,
) -> AdminWaitlistOfferLinkResponse:
    """Manually hold seats for a specific WAITING entry and return its link once."""
    batch, entry = await _load_locked_entry_and_batch(db, entry_id)
    if entry.offer_status != "WAITING":
        raise ConflictError(
            f"Only WAITING entries can be offered seats (status: {entry.offer_status})."
        )

    now = datetime.now(UTC)
    if batch.status not in {"OPEN", "FULL"}:
        raise ConflictError("This departure is not open for offers.")
    if batch.start_date < today_ist():
        raise ConflictError("This departure has already started.")
    if is_batch_booking_closed(batch, now=now):
        raise ConflictError(BOOKING_CLOSED_MESSAGE)
    if not await is_online_booking_enabled(db):
        raise ConflictError(PAUSED_ACCEPT_MESSAGE)
    expires_at = _offer_expires_at(batch, now)
    if expires_at is None:
        raise ConflictError("Offers cannot be issued on or after departure day.")
    if entry.seats_requested > batch.seats_left:
        raise ConflictError(
            f"Only {batch.seats_left} seat(s) free; this entry requested {entry.seats_requested}."
        )

    raw_token = secrets.token_urlsafe(32)
    entry.offer_status = "OFFERED"
    entry.offer_token_hash = _hash_token(raw_token)
    entry.offered_at = now
    entry.offer_expires_at = expires_at
    entry.offer_closed_at = None
    entry.offer_booking_id = None
    entry.notified_at = now
    entry.notification_status = "skipped:offer_manual"
    batch.reserved_seats += entry.seats_requested
    if batch.seats_left == 0 and batch.status == "OPEN":
        batch.status = "FULL"
    db.add(
        AuditLog(
            actor_admin_id=admin.id,
            action="waitlist.offered",
            resource_type="batch_waitlist_entry",
            resource_id=str(entry.id),
            details={"batch_id": str(batch.id), "seats_requested": entry.seats_requested},
        )
    )
    await db.flush()
    entry_resp = _to_admin_response(entry)
    await db.commit()
    return AdminWaitlistOfferLinkResponse(
        entry=entry_resp,
        offer_url=_offer_url(raw_token),
    )


async def admin_withdraw_waitlist_offer(
    db: AsyncSession,
    entry_id: uuid.UUID,
    *,
    admin: AdminUser,
) -> AdminWaitlistEntryResponse:
    """Withdraw an active offer (OFFERED -> EXPIRED) and release its held seats."""
    batch, entry = await _load_locked_entry_and_batch(db, entry_id)
    if entry.offer_status != "OFFERED":
        raise ConflictError("Only an active OFFERED entry can be withdrawn.")

    _release_batch_hold(batch, entry.seats_requested)
    entry.offer_status = "EXPIRED"
    entry.offer_closed_at = datetime.now(UTC)
    db.add(
        AuditLog(
            actor_admin_id=admin.id,
            action="waitlist.offer_withdrawn",
            resource_type="batch_waitlist_entry",
            resource_id=str(entry.id),
            details={"batch_id": str(batch.id), "seats_released": entry.seats_requested},
        )
    )
    await db.flush()
    entry_resp = _to_admin_response(entry)
    await db.commit()
    return entry_resp


async def admin_regenerate_waitlist_offer_link(
    db: AsyncSession,
    entry_id: uuid.UUID,
    *,
    admin: AdminUser,
) -> AdminWaitlistOfferLinkResponse:
    """Rotate the offer link token for an active OFFERED entry and return it once."""
    batch, entry = await _load_locked_entry_and_batch(db, entry_id)
    if entry.offer_status != "OFFERED":
        raise ConflictError("Only an active OFFERED entry can have its link regenerated.")
    expires_at = _as_utc(entry.offer_expires_at)
    if expires_at is not None and expires_at <= datetime.now(UTC):
        raise ConflictError("This offer has already expired.")

    raw_token = secrets.token_urlsafe(32)
    entry.offer_token_hash = _hash_token(raw_token)
    db.add(
        AuditLog(
            actor_admin_id=admin.id,
            action="waitlist.offer_link_rotated",
            resource_type="batch_waitlist_entry",
            resource_id=str(entry.id),
            details={"batch_id": str(batch.id)},
        )
    )
    await db.flush()
    entry_resp = _to_admin_response(entry)
    await db.commit()
    return AdminWaitlistOfferLinkResponse(
        entry=entry_resp,
        offer_url=_offer_url(raw_token),
    )


async def delete_waitlist_entry(db: AsyncSession, entry_id: uuid.UUID, *, admin: AdminUser) -> None:
    batch, entry = await _load_locked_entry_and_batch(db, entry_id)
    if entry.offer_status == "OFFERED":
        _release_batch_hold(batch, entry.seats_requested)
    db.add(
        AuditLog(
            actor_admin_id=admin.id,
            action="waitlist.deleted",
            resource_type="batch_waitlist_entry",
            resource_id=str(entry.id),
            details={"batch_id": str(entry.batch_id)},
        )
    )
    await db.delete(entry)
    await db.commit()
