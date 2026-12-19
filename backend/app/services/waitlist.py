"""Sold-out batch waitlist: public sign-up, admin listing, and seats-reopened notifications.

Notification rules (documented in `docs/api/endpoints.md`):

* Seats reopen when holds expire, reservations or bookings are cancelled, payments fail,
  bookings are fully refunded, or an admin raises capacity.
* Waiting travellers are notified in join order while their requested seats fit the free
  seats, so one free seat does not alert the whole list.
* Travellers notified within `WAITLIST_NOTIFY_GRACE_MINUTES` keep priority: their seats are
  held back from the budget, so the next person is only alerted once that window passes
  or more seats reopen.
* Each entry is notified at most once: it is claimed (`notified_at` set) in a short
  transaction before any provider call, and the provider outcome is stored afterwards.
* A notification is not a reservation; the first traveller to book gets the seats.
"""

import logging
import uuid
from datetime import UTC, datetime, timedelta

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.clock import today_ist
from app.core.config import get_settings
from app.core.exceptions import ConflictError, NotFoundError
from app.core.phone import to_e164
from app.core.rate_limit import waitlist_rate_limiter
from app.integrations.whatsapp.client import NotificationGateway
from app.models import AdminUser, AuditLog, Batch, BatchWaitlistEntry, Customer
from app.models.batch import BOOKING_CLOSED_MESSAGE, is_batch_booking_closed
from app.models.trip import is_trip_published_now
from app.schemas.waitlist import (
    AdminWaitlistEntryResponse,
    WaitlistJoinRequest,
    WaitlistJoinResponse,
)
from app.services.messaging import queue_api_message_log
from app.services.trip_availability import ensure_trip_open_for_booking

logger = logging.getLogger(__name__)

CLAIMED_STATUS = "pending"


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

    batch = (
        await db.execute(
            select(Batch).options(selectinload(Batch.trip)).where(Batch.id == batch_id)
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
        select(BatchWaitlistEntry).where(
            BatchWaitlistEntry.batch_id == batch.id,
            BatchWaitlistEntry.email == payload.email,
        )
    )
    if entry is None:
        entry = BatchWaitlistEntry(batch_id=batch.id, email=payload.email)
        db.add(entry)
    # Joining again refreshes the details and re-arms a spent notification.
    entry.name = payload.name
    entry.phone = payload.phone
    entry.seats_requested = payload.seats_requested
    entry.whatsapp_opt_in = payload.whatsapp_opt_in
    entry.notified_at = None
    entry.notification_status = None
    await db.commit()
    return WaitlistJoinResponse(batch_id=batch.id, seats_requested=payload.seats_requested)


async def _claim_entries(
    db: AsyncSession, batch_id: uuid.UUID
) -> tuple[Batch | None, list[BatchWaitlistEntry]]:
    """Lock the batch, pick entries that fit the free seats in join order, and mark them."""
    batch = (
        await db.execute(
            select(Batch)
            .options(selectinload(Batch.trip))
            .where(Batch.id == batch_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
    ).scalar_one_or_none()
    if (
        batch is None
        or batch.seats_left <= 0
        or batch.status not in {"OPEN", "FULL"}
        or batch.start_date < today_ist()
        or is_batch_booking_closed(batch)
    ):
        await db.rollback()
        return None, []

    pending = (
        (
            await db.execute(
                select(BatchWaitlistEntry)
                .where(
                    BatchWaitlistEntry.batch_id == batch_id,
                    BatchWaitlistEntry.notified_at.is_(None),
                )
                .order_by(BatchWaitlistEntry.created_at.asc(), BatchWaitlistEntry.id.asc())
                .with_for_update(skip_locked=True)
            )
        )
        .scalars()
        .all()
    )
    now = datetime.now(UTC)
    grace_start = now - timedelta(minutes=get_settings().waitlist_notify_grace_minutes)
    recently_notified = await db.scalar(
        select(func.coalesce(func.sum(BatchWaitlistEntry.seats_requested), 0)).where(
            BatchWaitlistEntry.batch_id == batch_id,
            BatchWaitlistEntry.notified_at > grace_start,
        )
    )
    budget = batch.seats_left - int(recently_notified or 0)
    claimed: list[BatchWaitlistEntry] = []
    for entry in pending:
        if entry.seats_requested <= budget:
            entry.notified_at = now
            entry.notification_status = CLAIMED_STATUS
            claimed.append(entry)
            budget -= entry.seats_requested
    await db.commit()
    return batch, claimed


async def notify_waitlist_for_batch(
    db: AsyncSession, batch_id: uuid.UUID, *, notifier: NotificationGateway
) -> int:
    """Notify waiting travellers that seats reopened on a batch. Returns entries attempted."""
    batch, claimed = await _claim_entries(db, batch_id)
    if batch is None or not claimed:
        return 0

    for entry in claimed:
        try:
            result = await notifier.send_waitlist_seats_available(
                entry,
                trip_title=batch.trip.title,
                batch_code=batch.batch_code,
                seats_left=batch.seats_left,
            )
            entry.notification_status = (
                f"sent:{result.channel}" if result.sent else f"skipped:{result.skipped_reason}"
            )
            outcome = "SENT" if result.sent else "SKIPPED"
        except Exception:
            logger.exception("Waitlist notification failed for entry %s", entry.id)
            entry.notification_status = "failed"
            outcome = "FAILED"
        customer_id = await db.scalar(
            select(Customer.id).where(Customer.phone == (to_e164(entry.phone) or ""))
        )
        queue_api_message_log(db, status=outcome, customer_id=customer_id)
    await db.commit()
    return len(claimed)


async def trigger_waitlist_notifications(
    db: AsyncSession, batch_id: uuid.UUID, *, notifier: NotificationGateway
) -> None:
    """Best-effort hook for flows that release seats; it never fails the caller."""
    try:
        await notify_waitlist_for_batch(db, batch_id, notifier=notifier)
    except Exception:
        logger.exception("Waitlist notification hook failed for batch %s", batch_id)
        await db.rollback()


async def notify_open_waitlists(db: AsyncSession, *, notifier: NotificationGateway) -> int:
    """Sweep every batch with un-notified entries; used by the periodic worker."""
    batch_ids = (
        (
            await db.execute(
                select(BatchWaitlistEntry.batch_id)
                .where(BatchWaitlistEntry.notified_at.is_(None))
                .distinct()
            )
        )
        .scalars()
        .all()
    )
    total = 0
    for batch_id in batch_ids:
        total += await notify_waitlist_for_batch(db, batch_id, notifier=notifier)
    return total


async def list_admin_waitlist(
    db: AsyncSession, *, batch_id: uuid.UUID | None = None
) -> list[AdminWaitlistEntryResponse]:
    stmt = (
        select(BatchWaitlistEntry)
        .options(selectinload(BatchWaitlistEntry.batch).selectinload(Batch.trip))
        .order_by(BatchWaitlistEntry.created_at.asc())
    )
    if batch_id is not None:
        stmt = stmt.where(BatchWaitlistEntry.batch_id == batch_id)
    entries = (await db.execute(stmt)).scalars().all()
    return [
        AdminWaitlistEntryResponse(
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
            notified_at=entry.notified_at,
            notification_status=entry.notification_status,
            created_at=entry.created_at,
        )
        for entry in entries
    ]


async def delete_waitlist_entry(db: AsyncSession, entry_id: uuid.UUID, *, admin: AdminUser) -> None:
    entry = await db.get(BatchWaitlistEntry, entry_id)
    if entry is None:
        raise NotFoundError("Waitlist entry was not found.")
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
