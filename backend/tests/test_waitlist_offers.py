"""Waitlist offers: fair expiring holds, explicit acceptance, decline, pause, and admin actions."""

from datetime import UTC, datetime, timedelta
from typing import Any
from urllib.parse import parse_qs, urlparse

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.integrations.whatsapp.client import (
    NotificationResult,
    WhatsAppCloudNotificationService,
    get_notification_service,
)
from app.main import app
from app.models import AdminRoleSlug, AuditLog, Batch, BatchWaitlistEntry, Booking, SiteSettings
from app.services.waitlist import (
    expire_waitlist_offers,
    make_offers_for_batch,
    notify_open_waitlists,
)
from tests.test_promo_codes import BOOKINGS_URL, _auth_headers, _batch, _booking_payload

OFFERS_URL = "/api/public/waitlist-offers"


class RecordingNotifier:
    def __init__(self) -> None:
        self.calls: list[tuple[str, str | None, int]] = []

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
        self.calls.append((entry.email, offer_url, seats_left))
        return NotificationResult(sent=True, channel="whatsapp", template_name="t")


def _extract_token(offer_url: str) -> str:
    fragment = urlparse(offer_url).fragment
    return parse_qs(fragment)["t"][0]


async def _sold_out_batch(db: AsyncSession, *, seats: int = 10) -> Batch:
    batch = await _batch(db, seats=seats)
    batch.booked_seats = seats
    batch.status = "FULL"
    await db.commit()
    await db.refresh(batch)
    return batch


async def _entry(
    db: AsyncSession,
    batch: Batch,
    email: str,
    seats: int,
    *,
    minutes_ago: int,
    name: str | None = None,
    whatsapp_opt_in: bool = True,
) -> BatchWaitlistEntry:
    entry = BatchWaitlistEntry(
        batch_id=batch.id,
        name=name or email.split("@")[0].title(),
        email=email,
        phone="+919800000001",
        seats_requested=seats,
        whatsapp_opt_in=whatsapp_opt_in,
        created_at=datetime.now(UTC) - timedelta(minutes=minutes_ago),
    )
    db.add(entry)
    await db.commit()
    await db.refresh(entry)
    return entry


@pytest.mark.asyncio
async def test_offers_hold_seats_skip_large_groups_and_block_public_bookings(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    batch = await _sold_out_batch(db_session, seats=10)
    a = await _entry(db_session, batch, "a@example.com", 2, minutes_ago=30, name="Asha Nair")
    b = await _entry(db_session, batch, "b@example.com", 5, minutes_ago=20, name="Biju K")
    c = await _entry(db_session, batch, "c@example.com", 1, minutes_ago=10, name="Chitra M")

    # 3 seats reopen -> A gets 2, B(5) is skipped keeping its place, C gets 1.
    batch.booked_seats = 7
    await db_session.commit()

    notifier = RecordingNotifier()
    offered = await make_offers_for_batch(db_session, batch.id, notifier=notifier)
    assert [e.email for e, _ in offered] == ["a@example.com", "c@example.com"]
    assert all(url and "/waitlist-offer#t=" in url for _, url, _ in notifier.calls)

    await db_session.refresh(batch)
    await db_session.refresh(a)
    await db_session.refresh(b)
    await db_session.refresh(c)
    assert batch.reserved_seats == 3
    assert batch.seats_left == 0
    assert a.offer_status == "OFFERED"
    assert b.offer_status == "WAITING"
    assert c.offer_status == "OFFERED"

    # Public reservation cannot steal held seats.
    res = await client.post(BOOKINGS_URL, json=_booking_payload(batch, seatCount=1))
    assert res.status_code == 409

    # Reserved prefix refused on public booking endpoint.
    bad_key = await client.post(
        BOOKINGS_URL,
        json=_booking_payload(batch, seatCount=1, idempotencyKey="waitlist-offer:spoof-123"),
    )
    assert bad_key.status_code == 422


@pytest.mark.asyncio
async def test_accept_offer_converts_hold_to_reserved_booking_idempotently(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    batch = await _sold_out_batch(db_session, seats=10)
    a = await _entry(db_session, batch, "a@example.com", 2, minutes_ago=20, name="Asha Nair")
    batch.booked_seats = 8
    await db_session.commit()

    notifier = RecordingNotifier()
    offered = await make_offers_for_batch(db_session, batch.id, notifier=notifier)
    token = offered[0][1]

    resolved = await client.post(f"{OFFERS_URL}/resolve", json={"token": token})
    assert resolved.status_code == 200
    assert resolved.headers.get("cache-control") == "no-store"
    assert resolved.json()["firstName"] == "Asha"
    assert resolved.json()["status"] == "OFFERED"
    assert resolved.json()["seatsRequested"] == 2
    assert "email" not in resolved.json()
    assert "phone" not in resolved.json()

    first = await client.post(f"{OFFERS_URL}/accept", json={"token": token})
    assert first.status_code == 200, first.text
    assert first.headers.get("cache-control") == "no-store"
    body = first.json()
    assert body["publicReference"].startswith("RE-")
    assert body["lookupToken"]

    await db_session.refresh(batch)
    await db_session.refresh(a)
    assert batch.reserved_seats == 2
    assert a.offer_status == "ACCEPTED"
    assert a.offer_booking_id is not None

    booking = await db_session.get(Booking, a.offer_booking_id)
    assert booking is not None
    assert booking.status == "RESERVED"
    assert booking.seat_count == 2
    assert booking.idempotency_key == f"waitlist-offer:{a.id}"

    # Accepting again returns the same booking without changing reserved_seats.
    second = await client.post(f"{OFFERS_URL}/accept", json={"token": token})
    assert second.status_code == 200
    assert second.json()["publicReference"] == body["publicReference"]
    await db_session.refresh(batch)
    assert batch.reserved_seats == 2


@pytest.mark.asyncio
async def test_decline_releases_hold_and_offers_next_fitting_entry(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    batch = await _sold_out_batch(db_session, seats=10)
    c = await _entry(db_session, batch, "c@example.com", 1, minutes_ago=20)
    d = await _entry(db_session, batch, "d@example.com", 1, minutes_ago=10)
    batch.booked_seats = 9
    await db_session.commit()

    notifier = RecordingNotifier()
    app.dependency_overrides[get_notification_service] = lambda: notifier
    offered = await make_offers_for_batch(db_session, batch.id, notifier=notifier)
    assert offered[0][0].id == c.id
    token_c = offered[0][1]

    declined = await client.post(f"{OFFERS_URL}/decline", json={"token": token_c})
    assert declined.status_code == 200, declined.text
    assert declined.json()["status"] == "DECLINED"
    assert declined.headers.get("cache-control") == "no-store"

    await db_session.refresh(c)
    await db_session.refresh(d)
    await db_session.refresh(batch)
    assert c.offer_status == "DECLINED"
    assert d.offer_status == "OFFERED"
    assert batch.reserved_seats == 1
    assert notifier.calls[-1][0] == "d@example.com"


@pytest.mark.asyncio
async def test_expiry_releases_hold_idempotently_and_next_sweep_offers_next(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    batch = await _sold_out_batch(db_session, seats=10)
    a = await _entry(db_session, batch, "a@example.com", 2, minutes_ago=30)
    b = await _entry(db_session, batch, "b@example.com", 2, minutes_ago=10)
    batch.booked_seats = 8
    await db_session.commit()

    notifier = RecordingNotifier()
    offered = await make_offers_for_batch(db_session, batch.id, notifier=notifier)
    token_a = offered[0][1]

    a.offer_expires_at = datetime.now(UTC) - timedelta(minutes=5)
    await db_session.commit()

    assert await expire_waitlist_offers(db_session) == 1
    assert await expire_waitlist_offers(db_session) == 0

    await db_session.refresh(batch)
    await db_session.refresh(a)
    assert batch.reserved_seats == 0
    assert a.offer_status == "EXPIRED"

    # Expired link still resolves with EXPIRED status; accept returns 409; unknown returns 410.
    resolved = await client.post(f"{OFFERS_URL}/resolve", json={"token": token_a})
    assert resolved.status_code == 200
    assert resolved.json()["status"] == "EXPIRED"

    accept_expired = await client.post(f"{OFFERS_URL}/accept", json={"token": token_a})
    assert accept_expired.status_code == 409

    unknown = await client.post(f"{OFFERS_URL}/resolve", json={"token": "no-such-token-123456"})
    assert unknown.status_code == 410
    assert unknown.json()["error"]["message"] == "This offer link is not valid."

    # Next sweep offers the reopened seats to B.
    assert await notify_open_waitlists(db_session, notifier=notifier) == 1
    await db_session.refresh(b)
    await db_session.refresh(batch)
    assert b.offer_status == "OFFERED"
    assert batch.reserved_seats == 2


@pytest.mark.asyncio
async def test_paused_online_booking_blocks_new_offers_and_accept_keeps_hold(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    batch = await _sold_out_batch(db_session, seats=4)
    a = await _entry(db_session, batch, "a@example.com", 2, minutes_ago=20)
    b = await _entry(db_session, batch, "b@example.com", 2, minutes_ago=10)
    batch.booked_seats = 2
    await db_session.commit()

    notifier = RecordingNotifier()
    offered = await make_offers_for_batch(db_session, batch.id, notifier=notifier)
    assert len(offered) == 1
    token_a = offered[0][1]

    # Pause online booking.
    db_session.add(
        SiteSettings(
            site_title="Raw Escape",
            tagline="Treks",
            footer_summary="Footer",
            online_booking_enabled=False,
        )
    )
    batch.total_seats = 6  # 2 more seats free
    await db_session.commit()

    # No new offer is created for B while paused.
    assert await make_offers_for_batch(db_session, batch.id, notifier=notifier) == []
    await db_session.refresh(b)
    assert b.offer_status == "WAITING"

    # Existing offer stays held and accept returns 409.
    accept = await client.post(f"{OFFERS_URL}/accept", json={"token": token_a})
    assert accept.status_code == 409
    assert accept.json()["error"]["message"] == "Online booking is paused; we will contact you."
    await db_session.refresh(a)
    await db_session.refresh(batch)
    assert a.offer_status == "OFFERED"
    assert batch.reserved_seats == 2


@pytest.mark.asyncio
async def test_admin_manual_offer_withdraw_and_regenerate_link(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    ops = await _auth_headers(db_session, role_slug=AdminRoleSlug.OPERATIONS_MANAGER)
    content = await _auth_headers(db_session, role_slug=AdminRoleSlug.CONTENT_MANAGER)
    batch = await _batch(db_session, seats=4)
    entry = await _entry(db_session, batch, "manual@example.com", 2, minutes_ago=5)

    # Non-ops cannot call manual offer endpoints.
    assert (
        await client.post(f"/api/admin/waitlist/{entry.id}/offer", headers=content)
    ).status_code == 403

    offered = await client.post(f"/api/admin/waitlist/{entry.id}/offer", headers=ops)
    assert offered.status_code == 200, offered.text
    assert offered.headers.get("cache-control") == "no-store"
    first_url = offered.json()["offerUrl"]
    first_token = _extract_token(first_url)
    assert offered.json()["entry"]["offerStatus"] == "OFFERED"

    # Regenerate rotates the token; old token -> 410.
    regen = await client.post(f"/api/admin/waitlist/{entry.id}/offer-link", headers=ops)
    assert regen.status_code == 200, regen.text
    assert regen.headers.get("cache-control") == "no-store"
    second_token = _extract_token(regen.json()["offerUrl"])
    assert second_token != first_token

    old_res = await client.post(f"{OFFERS_URL}/resolve", json={"token": first_token})
    assert old_res.status_code == 410
    new_res = await client.post(f"{OFFERS_URL}/resolve", json={"token": second_token})
    assert new_res.status_code == 200

    # Withdraw releases held seats and marks EXPIRED.
    withdrawn = await client.post(f"/api/admin/waitlist/{entry.id}/withdraw-offer", headers=ops)
    assert withdrawn.status_code == 200, withdrawn.text
    assert withdrawn.json()["offerStatus"] == "EXPIRED"
    await db_session.refresh(batch)
    assert batch.reserved_seats == 0

    actions = (
        (
            await db_session.execute(
                select(AuditLog.action).where(AuditLog.resource_id == str(entry.id))
            )
        )
        .scalars()
        .all()
    )
    assert set(actions) >= {
        "waitlist.offered",
        "waitlist.offer_link_rotated",
        "waitlist.offer_withdrawn",
    }


@pytest.mark.asyncio
async def test_unconfigured_notifier_records_skipped_and_keeps_offer_active(
    db_session: AsyncSession,
) -> None:
    batch = await _batch(db_session, seats=4)
    entry = await _entry(db_session, batch, "unconf@example.com", 1, minutes_ago=5)
    unconfigured = WhatsAppCloudNotificationService(phone_number_id="", access_token="")

    offered = await make_offers_for_batch(db_session, batch.id, notifier=unconfigured)
    assert len(offered) == 1

    await db_session.refresh(entry)
    await db_session.refresh(batch)
    assert entry.offer_status == "OFFERED"
    assert entry.notification_status == "skipped:whatsapp_unconfigured"
    assert batch.reserved_seats == 1


@pytest.mark.asyncio
async def test_accept_needs_refund_policy_consent_and_a_package_like_checkout(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    from app.core.clock import today_ist
    from tests.test_policy_acceptance_and_alerts import _publish

    batch = await _sold_out_batch(db_session, seats=10)
    await db_session.refresh(batch, ["trip"])
    batch.trip.packages = [
        {"id": "pkg-dorm", "name": "Dorm stay", "price_inr": 3100},
        {"id": "pkg-tent", "name": "Tent stay", "price_inr": 3600},
    ]
    entry = await _entry(
        db_session, batch, "priya@example.com", 2, minutes_ago=5, name="Priya Shah"
    )
    batch.booked_seats = 8
    await db_session.commit()
    policy = await _publish(db_session, today_ist())
    policy_id = str(policy.id)
    batch_id = batch.id
    trip_slug = batch.trip.slug
    entry_id = entry.id

    offered = await make_offers_for_batch(db_session, batch.id, notifier=RecordingNotifier())
    token = offered[0][1]
    shown = (await client.post(f"{OFFERS_URL}/resolve", json={"token": token})).json()
    assert shown["tripSlug"] == trip_slug
    assert [p["id"] for p in shown["packages"]] == ["pkg-dorm", "pkg-tent"]

    no_consent = await client.post(
        f"{OFFERS_URL}/accept", json={"token": token, "packageId": "pkg-tent"}
    )
    assert no_consent.status_code == 409, no_consent.text
    assert no_consent.json()["error"]["code"] == "refund_policy_not_accepted"

    no_package = await client.post(
        f"{OFFERS_URL}/accept", json={"token": token, "acceptedPolicyId": policy_id}
    )
    assert no_package.status_code == 422, no_package.text

    # Both refusals rolled back: the offer still holds its 2 seats.
    batch = await db_session.get(Batch, batch_id, populate_existing=True)
    entry = await db_session.get(BatchWaitlistEntry, entry_id, populate_existing=True)
    assert entry is not None and batch is not None
    assert entry.offer_status == "OFFERED"
    assert batch.reserved_seats == 2
    assert (
        await db_session.execute(select(Booking).where(Booking.batch_id == batch_id))
    ).first() is None

    ok = await client.post(
        f"{OFFERS_URL}/accept",
        json={"token": token, "acceptedPolicyId": policy_id, "packageId": "pkg-tent"},
    )
    assert ok.status_code == 200, ok.text
    await db_session.refresh(entry)
    booking = await db_session.get(Booking, entry.offer_booking_id)
    assert booking is not None
    assert booking.cancellation_policy_accepted_at is not None
    assert booking.total_amount_inr == 7200
    await db_session.refresh(batch)
    assert batch.reserved_seats == 2


@pytest.mark.asyncio
async def test_rejoining_after_decline_goes_to_the_back_of_the_line(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    batch = await _sold_out_batch(db_session, seats=10)
    first = await _entry(db_session, batch, "first@example.com", 1, minutes_ago=30)
    second = await _entry(db_session, batch, "second@example.com", 1, minutes_ago=10)
    batch_id, first_id, second_id = batch.id, first.id, second.id
    batch.booked_seats = 9
    await db_session.commit()

    offered = await make_offers_for_batch(db_session, batch_id, notifier=RecordingNotifier())
    assert [e.id for e, _ in offered] == [first_id]
    declined = await client.post(f"{OFFERS_URL}/decline", json={"token": offered[0][1]})
    assert declined.status_code == 200, declined.text

    # The seat passed to the second person; the first rejoins once it is taken again.
    second_row = await db_session.get(BatchWaitlistEntry, second_id, populate_existing=True)
    assert second_row is not None and second_row.offer_status == "OFFERED"
    rejoin = await client.post(
        f"/api/public/batches/{batch_id}/waitlist",
        json={"name": "First Again", "email": "first@example.com", "phone": "+919800000001"},
    )
    assert rejoin.status_code in {200, 201}, rejoin.text
    first_row = await db_session.get(BatchWaitlistEntry, first_id, populate_existing=True)
    assert first_row is not None
    assert first_row.offer_status == "WAITING"
    assert first_row.created_at.replace(tzinfo=UTC) > second_row.created_at.replace(tzinfo=UTC)


@pytest.mark.asyncio
async def test_offer_links_allow_a_shared_campus_network_more_than_sign_up_limit(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    batch = await _sold_out_batch(db_session, seats=10)
    await _entry(db_session, batch, "campus@example.com", 1, minutes_ago=5, name="Campus User")
    batch.booked_seats = 9
    await db_session.commit()
    offered = await make_offers_for_batch(db_session, batch.id, notifier=RecordingNotifier())
    token = offered[0][1]
    # Sign-ups allow 5 per window; many students opening their links from one Wi-Fi must not
    # be locked out.
    for _ in range(12):
        res = await client.post(f"{OFFERS_URL}/resolve", json={"token": token})
        assert res.status_code == 200, res.text
