"""Tests for Task 19: blocked seats, booking cutoff, and vendor payment voiding."""

import hashlib
import hmac
import json
import uuid
from collections.abc import Generator
from datetime import UTC, datetime, timedelta

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.clock import today_ist
from app.core.config import get_settings
from app.integrations.razorpay.client import get_razorpay_gateway
from app.main import app
from app.models import (
    AdminRoleSlug,
    AuditLog,
    Batch,
    BatchWaitlistEntry,
    Booking,
    BookingStatus,
    Payment,
    VendorPayment,
)
from app.models.batch import BOOKING_CLOSED_MESSAGE, end_of_day_ist
from app.services.booking import _release_batch_reserved_seats, release_expired_reservations
from app.services.waitlist import notify_waitlist_for_batch
from tests.test_offline_bookings_and_exports import _seed_trip_and_batch
from tests.test_payments import FakeRazorpayGateway
from tests.test_rbac_team import _make_admin


@pytest.fixture(autouse=True)
def razorpay_secrets(monkeypatch: pytest.MonkeyPatch) -> Generator[None, None, None]:
    """Use fixed test secrets, so signatures never depend on a developer's .env file."""
    monkeypatch.setenv("RAZORPAY_KEY_SECRET", "rzp_test_secret_123")
    monkeypatch.setenv("RAZORPAY_WEBHOOK_SECRET", "rzp_webhook_secret_123")
    get_settings.cache_clear()
    yield
    get_settings.cache_clear()


def _sign_webhook(raw_body: bytes) -> str:
    secret = get_settings().razorpay_webhook_secret.encode("utf-8")
    return hmac.new(secret, raw_body, hashlib.sha256).hexdigest()


class _NoopNotifier:
    def __init__(self) -> None:
        self.sent: list[uuid.UUID] = []

    async def send_waitlist_seats_available(
        self,
        entry: BatchWaitlistEntry,
        *,
        trip_title: str,
        batch_code: str,
        seats_left: int,
    ):
        self.sent.append(entry.id)

        class _Res:
            sent = True
            channel = "whatsapp"
            skipped_reason = None

        return _Res()


@pytest.mark.asyncio
async def test_blocked_seats_public_booking_and_privacy(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _, ops = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)
    trip, batch = await _seed_trip_and_batch(db_session, total_seats=5)
    batch_id = batch.id
    trip_slug = trip.slug
    batch.booked_seats = 2
    await db_session.commit()

    # Blocking more than free seats (3 free) is refused.
    too_many = await client.patch(
        f"/api/admin/batches/{batch_id}",
        headers=ops,
        json={"blockedSeats": 4, "blockedSeatsNote": "VIP hold"},
    )
    assert too_many.status_code == 409
    assert "Only 3 seats are free to block." in too_many.json()["error"]["message"]

    # Explicit null for blockedSeats is rejected (422).
    null_res = await client.patch(
        f"/api/admin/batches/{batch_id}",
        headers=ops,
        json={"blockedSeats": None},
    )
    assert null_res.status_code == 422

    # Block all 3 remaining free seats -> batch becomes FULL.
    blk_res = await client.patch(
        f"/api/admin/batches/{batch_id}",
        headers=ops,
        json={"blockedSeats": 3, "blockedSeatsNote": "Corporate hold"},
    )
    assert blk_res.status_code == 200
    assert blk_res.json()["status"] == "FULL"
    assert blk_res.json()["seatsLeft"] == 0
    assert blk_res.json()["blockedSeats"] == 3
    assert blk_res.json()["blockedSeatsNote"] == "Corporate hold"

    # Public API hides blockedSeats & note and sets seatsFilled = total - seatsLeft.
    trip_res = await client.get(f"/api/public/trips/{trip_slug}")
    assert trip_res.status_code == 200
    pub_batch = trip_res.json()["batches"][0]
    assert "blockedSeats" not in pub_batch
    assert "blockedSeatsNote" not in pub_batch
    assert pub_batch["seatsLeft"] == 0
    assert pub_batch["seatsFilled"] == 5
    # Nor can the held-back number be worked out from the other counts.
    assert pub_batch["bookedSeats"] + pub_batch["reservedSeats"] == pub_batch["seatsFilled"]

    # Public booking is refused when only blocked seats remain.
    book_res = await client.post(
        "/api/public/bookings",
        json={
            "batchId": str(batch_id),
            "packageId": "pkg-base",
            "seatCount": 1,
            "leadName": "Asha",
            "leadEmail": "asha@example.com",
            "leadPhone": "+919876543210",
        },
    )
    assert book_res.status_code == 409

    # Unblocking 1 seat reopens FULL -> OPEN.
    unblk_res = await client.patch(
        f"/api/admin/batches/{batch_id}",
        headers=ops,
        json={"blockedSeats": 2},
    )
    assert unblk_res.status_code == 200
    assert unblk_res.json()["status"] == "OPEN"
    assert unblk_res.json()["seatsLeft"] == 1

    # Repeating a batch copies neither blocked seats nor cutoff.
    cutoff = (datetime.now(UTC) + timedelta(hours=2)).isoformat()
    await client.patch(
        f"/api/admin/batches/{batch_id}",
        headers=ops,
        json={"bookingClosesAt": cutoff},
    )
    rep_res = await client.post(
        "/api/admin/batches/repeat",
        headers=ops,
        json={
            "sourceBatchId": str(batch_id),
            "startDates": [(today_ist() + timedelta(days=30)).isoformat()],
            "codePrefix": "BLKREP",
        },
    )
    assert rep_res.status_code == 201
    repeated = rep_res.json()[0]
    assert repeated["blockedSeats"] == 0
    assert repeated["blockedSeatsNote"] is None
    assert repeated["bookingClosesAt"] is None


@pytest.mark.asyncio
async def test_staff_overbook_with_blocked_seats(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _, ops = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)
    _, batch = await _seed_trip_and_batch(db_session, total_seats=5)
    batch.booked_seats = 2
    batch.blocked_seats = 3
    batch.status = "FULL"
    await db_session.commit()

    # Without allowOverbook -> 409.
    res_no = await client.post(
        "/api/admin/bookings/offline",
        headers=ops,
        json={
            "batchId": str(batch.id),
            "packageId": "pkg-base",
            "bookingSource": "WHATSAPP",
            "seatCount": 2,
            "leadName": "Ravi",
            "leadPhone": "+919876543211",
            "amountPaidInr": 0,
            "paymentMethod": "CASH",
            "allowOverbook": False,
        },
    )
    assert res_no.status_code == 409

    # With allowOverbook -> grows total_seats = booked + reserved + blocked + new seats = 7.
    res_ok = await client.post(
        "/api/admin/bookings/offline",
        headers=ops,
        json={
            "batchId": str(batch.id),
            "packageId": "pkg-base",
            "bookingSource": "WHATSAPP",
            "seatCount": 2,
            "leadName": "Ravi",
            "leadPhone": "+919876543211",
            "amountPaidInr": 0,
            "paymentMethod": "CASH",
            "allowOverbook": True,
        },
    )
    assert res_ok.status_code == 201
    await db_session.refresh(batch)
    assert batch.total_seats == 7
    assert batch.booked_seats == 4
    assert batch.blocked_seats == 3
    assert batch.seats_left == 0
    assert batch.status == "FULL"


@pytest.mark.asyncio
async def test_late_capture_and_hold_release_with_blocked_seats(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    gw = FakeRazorpayGateway()
    app.dependency_overrides[get_razorpay_gateway] = lambda: gw
    try:
        trip, batch = await _seed_trip_and_batch(db_session, total_seats=4)
        batch.blocked_seats = 2  # only 2 seats free
        await db_session.commit()

        hold = await client.post(
            "/api/public/bookings",
            json={
                "batchId": str(batch.id),
                "packageId": "pkg-base",
                "seatCount": 2,
                "leadName": "Maya",
                "leadEmail": "maya@example.com",
                "leadPhone": "+919876543212",
            },
        )
        assert hold.status_code == 201
        ref = hold.json()["publicReference"]
        token = hold.json()["lookupToken"]

        order = await client.post(
            f"/api/public/payments/order?token={token}",
            json={"bookingReference": ref},
        )
        assert order.status_code == 201
        order_id = order.json()["orderId"]
        amount = order.json()["amountPaise"]

        # Expire the hold -> batch returns to OPEN (2 free seats remain).
        booking = await db_session.scalar(select(Booking).where(Booking.public_reference == ref))
        assert booking is not None
        booking.reserved_until = datetime.now(UTC) - timedelta(seconds=10)
        await db_session.commit()
        assert await release_expired_reservations(db_session, batch_id=batch.id) == 1

        # Block 1 more seat so only 1 unblocked seat remains;
        # a 2-seat late capture must move to REFUND_PENDING.
        batch.blocked_seats = 3
        await db_session.commit()

        raw = json.dumps(
            {
                "event": "payment.captured",
                "payload": {
                    "payment": {
                        "entity": {
                            "id": "pay_late_blk",
                            "order_id": order_id,
                            "amount": amount,
                            "currency": "INR",
                        }
                    }
                },
            }
        ).encode("utf-8")
        wh = await client.post(
            "/api/webhooks/razorpay",
            content=raw,
            headers={"X-Razorpay-Signature": _sign_webhook(raw), "X-Razorpay-Event-Id": "evt_lb_1"},
        )
        assert wh.status_code == 200
        await db_session.refresh(booking)
        assert booking.status == BookingStatus.REFUND_PENDING.value

        # Releasing a hold while blocked seats still fill capacity must NOT reopen FULL -> OPEN.
        batch2 = Batch(
            trip_id=trip.id,
            batch_code="OFF-102",
            start_date=today_ist() + timedelta(days=20),
            end_date=today_ist() + timedelta(days=22),
            price_inr=3000,
            total_seats=3,
            booked_seats=1,
            reserved_seats=0,
            blocked_seats=2,
            status="FULL",
            is_published=True,
        )
        db_session.add(batch2)
        await db_session.commit()
        await _release_batch_reserved_seats(db_session, batch_id=batch2.id, seat_count=1)
        await db_session.commit()
        await db_session.refresh(batch2)
        assert batch2.status == "FULL"
        assert batch2.seats_left == 0
    finally:
        app.dependency_overrides.pop(get_razorpay_gateway, None)


@pytest.mark.asyncio
async def test_booking_cutoff_before_and_after(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    gw = FakeRazorpayGateway()
    app.dependency_overrides[get_razorpay_gateway] = lambda: gw
    try:
        _, ops = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)
        trip, batch = await _seed_trip_and_batch(db_session, total_seats=5)
        await db_session.commit()

        # Cutoff later than end of start date (IST) is rejected with 422.
        too_late = (end_of_day_ist(batch.start_date) + timedelta(minutes=1)).isoformat()
        bad = await client.patch(
            f"/api/admin/batches/{batch.id}",
            headers=ops,
            json={"bookingClosesAt": too_late},
        )
        assert bad.status_code == 422

        # Before cutoff: hold creation succeeds.
        future_cutoff = (datetime.now(UTC) + timedelta(hours=1)).isoformat()
        ok_set = await client.patch(
            f"/api/admin/batches/{batch.id}",
            headers=ops,
            json={"bookingClosesAt": future_cutoff},
        )
        assert ok_set.status_code == 200
        assert ok_set.json()["bookingClosed"] is False

        hold = await client.post(
            "/api/public/bookings",
            json={
                "batchId": str(batch.id),
                "packageId": "pkg-base",
                "seatCount": 1,
                "leadName": "Kiran",
                "leadEmail": "kiran@example.com",
                "leadPhone": "+919876543214",
            },
        )
        assert hold.status_code == 201
        ref = hold.json()["publicReference"]
        token = hold.json()["lookupToken"]

        # Move cutoff into the past.
        batch.booking_closes_at = datetime.now(UTC) - timedelta(minutes=5)
        await db_session.commit()

        # Public trip response reports bookingClosed=true.
        pub = await client.get(f"/api/public/trips/{trip.slug}")
        assert pub.json()["batches"][0]["bookingClosed"] is True

        # New hold refused with exact message.
        hold_after = await client.post(
            "/api/public/bookings",
            json={
                "batchId": str(batch.id),
                "packageId": "pkg-base",
                "seatCount": 1,
                "leadName": "Meera",
                "leadEmail": "meera@example.com",
                "leadPhone": "+919876543215",
            },
        )
        assert hold_after.status_code == 409
        assert hold_after.json()["error"]["message"] == BOOKING_CLOSED_MESSAGE

        # Waitlist sign-up refused.
        wl = await client.post(
            f"/api/public/batches/{batch.id}/waitlist",
            json={
                "name": "Meera",
                "email": "meera@example.com",
                "phone": "+919876543215",
                "seatsRequested": 1,
                "whatsappOptIn": True,
            },
        )
        assert wl.status_code == 409
        assert wl.json()["error"]["message"] == BOOKING_CLOSED_MESSAGE

        # Existing hold can STILL create a payment order.
        order_res = await client.post(
            f"/api/public/payments/order?token={token}",
            json={"bookingReference": ref},
        )
        assert order_res.status_code == 201

        # After payment fails, re-hold is refused because booking is closed.
        booking = await db_session.scalar(select(Booking).where(Booking.public_reference == ref))
        assert booking is not None
        booking.status = BookingStatus.PAYMENT_FAILED.value
        await db_session.commit()
        rehold = await client.post(
            f"/api/public/payments/order?token={token}",
            json={"bookingReference": ref},
        )
        assert rehold.status_code == 409
        assert rehold.json()["error"]["message"] == BOOKING_CLOSED_MESSAGE

        # Price quote still works after cutoff.
        quote = await client.post(
            "/api/public/pricing/quote",
            json={"batchId": str(batch.id), "packageId": "pkg-base", "seatCount": 1},
        )
        assert quote.status_code == 200

        # Staff desk booking still works after cutoff.
        desk = await client.post(
            "/api/admin/bookings/offline",
            headers=ops,
            json={
                "batchId": str(batch.id),
                "packageId": "pkg-base",
                "bookingSource": "WHATSAPP",
                "seatCount": 1,
                "leadName": "Desk Guest",
                "leadPhone": "+919876543216",
                "amountPaidInr": 0,
                "paymentMethod": "CASH",
            },
        )
        assert desk.status_code == 201

        # Waitlist notifier skips closed batches.
        db_session.add(
            BatchWaitlistEntry(
                batch_id=batch.id,
                name="Waiter",
                email="waiter@example.com",
                phone="+919876543217",
                seats_requested=1,
                whatsapp_opt_in=True,
            )
        )
        await db_session.commit()
        notifier = _NoopNotifier()
        assert await notify_waitlist_for_batch(db_session, batch.id, notifier=notifier) == 0
        assert notifier.sent == []
    finally:
        app.dependency_overrides.pop(get_razorpay_gateway, None)


@pytest.mark.asyncio
async def test_void_vendor_payment_recalculates_and_blocks_replay(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _, finance = await _make_admin(db_session, AdminRoleSlug.FINANCE_MANAGER)
    _, ops = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)
    today = today_ist()

    vendor = (
        await client.post(
            "/api/admin/vendors",
            headers=finance,
            json={"name": "Summit Gear", "category": "GEAR"},
        )
    ).json()
    bill = (
        await client.post(
            f"/api/admin/vendors/{vendor['id']}/bills",
            headers=finance,
            json={
                "description": "Tent rentals",
                "amountInr": "5000.00",
                "billDate": (today - timedelta(days=10)).isoformat(),
                "dueDate": (today - timedelta(days=2)).isoformat(),
            },
        )
    ).json()

    pay = (
        await client.post(
            f"/api/admin/vendors/bills/{bill['id']}/payments",
            headers={**finance, "Idempotency-Key": "vp-void-key-1"},
            json={"amountInr": "5000.00", "method": "UPI", "reference": "UTR999"},
        )
    ).json()
    pay_id = pay["id"]

    # Fully paid -> not in vendor_bills_due attention.
    att_paid = (await client.get("/api/admin/attention", headers=finance)).json()
    assert not any(i["key"] == "vendor_bills_due" for i in att_paid)

    # Ops cannot void.
    assert (
        await client.post(
            f"/api/admin/vendors/payments/{pay_id}/void",
            headers=ops,
            json={"reason": "Wrong amount"},
        )
    ).status_code == 403

    # Finance voids payment.
    void_res = await client.post(
        f"/api/admin/vendors/payments/{pay_id}/void",
        headers=finance,
        json={"reason": "Entered against wrong bill"},
    )
    assert void_res.status_code == 200
    assert void_res.json()["voidedAt"] is not None
    assert void_res.json()["voidReason"] == "Entered against wrong bill"

    # Double void -> 409.
    double_res = await client.post(
        f"/api/admin/vendors/payments/{pay_id}/void",
        headers=finance,
        json={"reason": "Void again"},
    )
    assert double_res.status_code == 409

    # Replaying Idempotency-Key of a voided payment -> 409 with exact message.
    replay_res = await client.post(
        f"/api/admin/vendors/bills/{bill['id']}/payments",
        headers={**finance, "Idempotency-Key": "vp-void-key-1"},
        json={"amountInr": "5000.00", "method": "UPI"},
    )
    assert replay_res.status_code == 409
    assert (
        replay_res.json()["error"]["message"]
        == "That payment was cancelled. Record it again as a new payment."
    )

    # Bill & vendor totals & attention & statement all exclude the voided payment.
    detail = (await client.get(f"/api/admin/vendors/{vendor['id']}", headers=finance)).json()
    assert detail["paidPaise"] == 0
    assert detail["outstandingPaise"] == 500000
    assert detail["overduePaise"] == 500000
    assert detail["bills"][0]["paidPaise"] == 0
    assert detail["bills"][0]["outstandingPaise"] == 500000
    assert len(detail["bills"][0]["payments"]) == 1  # kept in history

    att_after = (await client.get("/api/admin/attention", headers=finance)).json()
    assert any(i["key"] == "vendor_bills_due" for i in att_after)

    stmt = (
        await client.get(f"/api/admin/vendors/{vendor['id']}/statement", headers=finance)
    ).json()
    assert stmt["closingBalancePaise"] == 500000
    assert all(r["entryType"] != "PAYMENT" for r in stmt["rows"])

    # Audit log recorded.
    audit = await db_session.scalar(
        select(AuditLog).where(
            AuditLog.action == "vendor.payment_voided",
            AuditLog.resource_id == bill["id"],
        )
    )
    assert audit is not None
    assert await db_session.get(Payment, uuid.uuid4()) is None
    vp = await db_session.get(VendorPayment, uuid.UUID(pay_id))
    assert vp is not None and vp.voided_at is not None
