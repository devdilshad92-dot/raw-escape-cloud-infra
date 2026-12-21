"""Sold-out waitlist: sign-up rules, admin access, and seats-reopened notification hooks."""

from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from httpx import AsyncClient
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.integrations.whatsapp.client import (
    NotificationResult,
    WhatsAppCloudNotificationService,
    get_notification_service,
)
from app.main import app
from app.models import AdminRoleSlug, AuditLog, Batch, BatchWaitlistEntry, Booking
from app.services.booking import release_expired_reservations
from app.services.waitlist import (
    expire_waitlist_offers,
    notify_open_waitlists,
    notify_waitlist_for_batch,
)
from tests.test_promo_codes import BOOKINGS_URL, _auth_headers, _batch, _booking_payload


class FakeNotifier:
    """Records waitlist notifications instead of calling WhatsApp."""

    def __init__(self, *, fail: bool = False) -> None:
        self.sent: list[tuple[str, int]] = []
        self.offer_urls: dict[str, str | None] = {}
        self.fail = fail

    async def send_booking_confirmation(self, booking: Any) -> NotificationResult:
        raise AssertionError("not used")

    async def send_waitlist_seats_available(
        self,
        entry: BatchWaitlistEntry,
        *,
        trip_title: str,
        batch_code: str,
        seats_left: int,
        offer_url: str | None = None,
    ) -> NotificationResult:
        if self.fail:
            raise RuntimeError("provider down")
        self.sent.append((entry.email, seats_left))
        self.offer_urls[entry.email] = offer_url
        return NotificationResult(sent=True, channel="whatsapp", template_name="t")


def _waitlist_url(batch: Batch) -> str:
    return f"/api/public/batches/{batch.id}/waitlist"


def _join_payload(**overrides: Any) -> dict[str, Any]:
    payload: dict[str, Any] = {
        "name": "Rahul K",
        "email": "rahul@example.com",
        "phone": "+919811111111",
        "seatsRequested": 2,
        "whatsappOptIn": True,
    }
    payload.update(overrides)
    return payload


async def _sold_out_batch(db: AsyncSession, *, seats: int = 4) -> Batch:
    batch = await _batch(db, seats=seats)
    batch.booked_seats = seats
    batch.status = "FULL"
    await db.commit()
    await db.refresh(batch)
    return batch


async def _entry(db: AsyncSession, batch: Batch, email: str, seats: int, minutes_ago: int):
    entry = BatchWaitlistEntry(
        batch_id=batch.id,
        name=email.split("@")[0],
        email=email,
        phone="+919800000001",
        seats_requested=seats,
        whatsapp_opt_in=True,
        created_at=datetime.now(UTC) - timedelta(minutes=minutes_ago),
    )
    db.add(entry)
    await db.commit()
    return entry


# ---------------------------------------------------------------- public sign-up


@pytest.mark.asyncio
async def test_join_sold_out_batch_and_rejoin_updates_the_entry(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    batch = await _sold_out_batch(db_session)

    first = await client.post(_waitlist_url(batch), json=_join_payload(email=" Rahul@Example.com "))
    assert first.status_code == 201, first.text
    assert first.json() == {"batchId": str(batch.id), "seatsRequested": 2, "joined": True}

    again = await client.post(_waitlist_url(batch), json=_join_payload(seatsRequested=3))
    assert again.status_code == 201

    entries = (await db_session.execute(select(BatchWaitlistEntry))).scalars().all()
    assert len(entries) == 1
    assert entries[0].email == "rahul@example.com"
    assert entries[0].seats_requested == 3


@pytest.mark.asyncio
async def test_join_is_refused_when_enough_seats_are_free(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    batch = await _batch(db_session, seats=10)
    batch.booked_seats = 9
    await db_session.commit()

    refused = await client.post(_waitlist_url(batch), json=_join_payload(seatsRequested=1))
    assert refused.status_code == 409
    assert "book directly" in refused.json()["error"]["message"]

    # A group larger than the remaining seats may still wait.
    group = await client.post(_waitlist_url(batch), json=_join_payload(seatsRequested=2))
    assert group.status_code == 201


@pytest.mark.asyncio
async def test_join_validates_input_and_hides_unpublished_batches(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    batch = await _sold_out_batch(db_session)
    bad = await client.post(_waitlist_url(batch), json=_join_payload(email="not-an-email"))
    assert bad.status_code == 422
    too_many = await client.post(_waitlist_url(batch), json=_join_payload(seatsRequested=21))
    assert too_many.status_code == 422

    hidden = await _batch(db_session, slug="hidden-trek", published=False)
    missing = await client.post(_waitlist_url(hidden), json=_join_payload())
    assert missing.status_code == 404


@pytest.mark.asyncio
async def test_join_is_rate_limited(client: AsyncClient, db_session: AsyncSession) -> None:
    batch = await _sold_out_batch(db_session)
    for i in range(5):
        res = await client.post(_waitlist_url(batch), json=_join_payload(email=f"p{i}@example.com"))
        assert res.status_code == 201
    limited = await client.post(_waitlist_url(batch), json=_join_payload(email="p6@example.com"))
    assert limited.status_code == 429


# ---------------------------------------------------------------- notification rules


@pytest.mark.asyncio
async def test_notifies_in_join_order_within_free_seats_and_only_once(
    db_session: AsyncSession,
) -> None:
    batch = await _sold_out_batch(db_session, seats=10)
    await _entry(db_session, batch, "a@example.com", 2, minutes_ago=30)
    await _entry(db_session, batch, "b@example.com", 3, minutes_ago=20)
    await _entry(db_session, batch, "c@example.com", 1, minutes_ago=10)
    notifier = FakeNotifier()

    assert await notify_waitlist_for_batch(db_session, batch.id, notifier=notifier) == 0

    batch.booked_seats = 7  # three seats reopen
    await db_session.commit()
    assert await notify_waitlist_for_batch(db_session, batch.id, notifier=notifier) == 2
    assert notifier.sent == [("a@example.com", 2), ("c@example.com", 1)]

    # A and C hold all 3 free seats, so B is not offered yet.
    assert await notify_waitlist_for_batch(db_session, batch.id, notifier=notifier) == 0
    statuses = {
        e.email: (e.offer_status, e.notification_status)
        for e in (await db_session.execute(select(BatchWaitlistEntry))).scalars()
    }
    assert statuses == {
        "a@example.com": ("OFFERED", "sent:whatsapp"),
        "b@example.com": ("WAITING", None),
        "c@example.com": ("OFFERED", "sent:whatsapp"),
    }

    # Once A and C's offers expire, their 3 held seats reopen for B; A and C are not re-offered.
    past = datetime.now(UTC) - timedelta(minutes=1)
    for entry in (await db_session.execute(select(BatchWaitlistEntry))).scalars():
        if entry.offer_status == "OFFERED":
            entry.offer_expires_at = past
    await db_session.commit()
    assert await expire_waitlist_offers(db_session) == 2
    assert await notify_waitlist_for_batch(db_session, batch.id, notifier=notifier) == 1
    assert notifier.sent[-1] == ("b@example.com", 3)


@pytest.mark.asyncio
async def test_provider_errors_are_recorded_not_raised(db_session: AsyncSession) -> None:
    batch = await _batch(db_session, seats=5)
    entry = await _entry(db_session, batch, "a@example.com", 1, minutes_ago=5)

    await notify_waitlist_for_batch(db_session, batch.id, notifier=FakeNotifier(fail=True))

    await db_session.refresh(entry)
    assert entry.notification_status == "failed"
    assert entry.notified_at is not None


@pytest.mark.asyncio
async def test_whatsapp_adapter_skips_without_opt_in_or_configuration(
    db_session: AsyncSession,
) -> None:
    batch = await _batch(db_session)
    entry = await _entry(db_session, batch, "a@example.com", 1, minutes_ago=1)
    service = WhatsAppCloudNotificationService(phone_number_id="", access_token="")
    kwargs = {"trip_title": "Trek", "batch_code": "B-1", "seats_left": 2}

    result = await service.send_waitlist_seats_available(entry, **kwargs)
    assert result.skipped_reason == "whatsapp_unconfigured"

    entry.whatsapp_opt_in = False
    result = await service.send_waitlist_seats_available(entry, **kwargs)
    assert result.skipped_reason == "whatsapp_opt_in_false"


# ---------------------------------------------------------------- seat-release hooks


@pytest.mark.asyncio
async def test_expiry_sweep_notifies_waitlist(
    db_session: AsyncSession, client: AsyncClient
) -> None:
    batch = await _batch(db_session, seats=2)
    await client.post(BOOKINGS_URL, json=_booking_payload(batch, seatCount=2))
    await _entry(db_session, batch, "a@example.com", 2, minutes_ago=1)
    booking = (await db_session.execute(select(Booking))).scalar_one()
    booking.reserved_until = datetime.now(UTC) - timedelta(minutes=1)
    await db_session.commit()
    notifier = FakeNotifier()

    # Same steps as `expire_stale_reservations_once`, on the test session.
    assert await release_expired_reservations(db_session) == 1
    assert await notify_open_waitlists(db_session, notifier=notifier) == 1
    assert notifier.sent == [("a@example.com", 2)]


@pytest.mark.asyncio
async def test_public_cancellation_notifies_waitlist(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    notifier = FakeNotifier()
    app.dependency_overrides[get_notification_service] = lambda: notifier
    batch = await _batch(db_session, seats=2)
    held = (await client.post(BOOKINGS_URL, json=_booking_payload(batch, seatCount=2))).json()
    joined = await client.post(_waitlist_url(batch), json=_join_payload(seatsRequested=1))
    assert joined.status_code == 201

    cancel = await client.post(
        f"{BOOKINGS_URL}/{held['publicReference']}/cancel",
        params={"token": held["lookupToken"]},
    )

    assert cancel.status_code == 200
    assert notifier.sent == [("rahul@example.com", 1)]


@pytest.mark.asyncio
async def test_admin_cancellation_and_capacity_increase_notify_waitlist(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    notifier = FakeNotifier()
    app.dependency_overrides[get_notification_service] = lambda: notifier
    headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.OPERATIONS_MANAGER)
    batch = await _batch(db_session, seats=2)
    await client.post(BOOKINGS_URL, json=_booking_payload(batch, seatCount=2))
    booking = (await db_session.execute(select(Booking))).scalar_one()
    await _entry(db_session, batch, "a@example.com", 2, minutes_ago=2)
    await _entry(db_session, batch, "b@example.com", 2, minutes_ago=1)

    res = await client.patch(
        f"/api/admin/bookings/{booking.id}/status",
        json={"status": "CANCELLED", "reason": "Customer called to cancel"},
        headers=headers,
    )
    assert res.status_code == 200, res.text
    assert notifier.sent == [("a@example.com", 2)]

    res = await client.patch(
        f"/api/admin/batches/{batch.id}", json={"totalSeats": 4}, headers=headers
    )
    assert res.status_code == 200, res.text
    assert notifier.sent[-1] == ("b@example.com", 2)


# ---------------------------------------------------------------- admin


@pytest.mark.asyncio
async def test_admin_lists_and_deletes_entries(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    batch = await _sold_out_batch(db_session)
    entry = await _entry(db_session, batch, "a@example.com", 2, minutes_ago=1)
    content = await _auth_headers(db_session, role_slug=AdminRoleSlug.CONTENT_MANAGER)
    assert (await client.get("/api/admin/waitlist", headers=content)).status_code == 403

    ops = await _auth_headers(db_session, role_slug=AdminRoleSlug.OPERATIONS_MANAGER)
    listed = await client.get(
        "/api/admin/waitlist", params={"batch_id": str(batch.id)}, headers=ops
    )
    assert listed.status_code == 200
    body = listed.json()
    assert body[0]["email"] == "a@example.com"
    assert body[0]["tripTitle"] == "Netravathi Peak"
    assert body[0]["seatsLeft"] == 0
    assert body[0]["notificationStatus"] is None
    assert body[0]["offerStatus"] == "WAITING"
    assert body[0]["offeredAt"] is None
    assert body[0]["offerExpiresAt"] is None
    assert body[0]["offerBookingReference"] is None

    deleted = await client.delete(f"/api/admin/waitlist/{entry.id}", headers=ops)
    assert deleted.status_code == 204
    remaining = await db_session.scalar(select(func.count()).select_from(BatchWaitlistEntry))
    assert remaining == 0
    assert await db_session.scalar(
        select(func.count()).select_from(AuditLog).where(AuditLog.action == "waitlist.deleted")
    )
