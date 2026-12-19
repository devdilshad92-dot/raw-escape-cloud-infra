"""Regression tests for the 2026-12 security and money audit."""

import io
import uuid
from datetime import date, timedelta

import openpyxl
import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.rate_limit import SlidingWindowRateLimiter
from app.core.security import create_access_token, hash_password
from app.models import (
    AdminRoleSlug,
    AdminSession,
    AdminUser,
    AuditLog,
    Batch,
    Booking,
    EnquiryLead,
    Payment,
    PromoCode,
    Trip,
)
from app.services.admin_auth import ensure_default_roles
from app.services.payment import _confirm_captured_payment, _handle_refund_event

PASSWORD = "AdminPass123!"
LOGIN = "/api/admin/auth/login"
REFRESH = "/api/admin/auth/refresh"
ME = "/api/admin/auth/me"


async def _staff(
    db: AsyncSession, slug: AdminRoleSlug, email: str
) -> tuple[AdminUser, dict[str, str]]:
    role = (await ensure_default_roles(db))[slug.value]
    user = AdminUser(
        email=email,
        full_name=email.split("@")[0],
        password_hash=hash_password(PASSWORD),
        role_id=role.id,
    )
    db.add(user)
    await db.commit()
    token, _ = create_access_token(subject=str(user.id), role=role.slug, permissions=[])
    return user, {"Authorization": f"Bearer {token}"}


async def _login(client: AsyncClient, email: str) -> tuple[str, dict[str, str]]:
    """Sign in; return the refresh token (cookie jar cleared) and the access header."""
    res = await client.post(LOGIN, json={"email": email, "password": PASSWORD})
    assert res.status_code == 200, res.text
    refresh = res.cookies["raw_escape_refresh"]
    client.cookies.clear()
    return refresh, {"Authorization": f"Bearer {res.json()['accessToken']}"}


async def _refresh_code(client: AsyncClient, token: str) -> int:
    return (await client.post(REFRESH, json={"refreshToken": token})).status_code


async def _trip_with_batch(db: AsyncSession, slug: str, seats: int = 20) -> Batch:
    trip = Trip(
        slug=slug,
        title=slug.title(),
        location_summary="Western Ghats",
        duration_label="2D/1N",
        difficulty="Moderate",
        short_description="A short trek.",
        base_price_inr=2500,
        cover_image_url="/media/a.jpg",
        cover_image_alt="Peak",
        is_published=True,
    )
    batch = Batch(
        trip=trip,
        batch_code=f"B-{uuid.uuid4().hex[:8]}",
        start_date=date.today() + timedelta(days=30),
        end_date=date.today() + timedelta(days=32),
        price_inr=2500,
        total_seats=seats,
    )
    db.add_all([trip, batch])
    await db.commit()
    return batch


@pytest.mark.asyncio
async def test_logout_ends_only_that_sign_in(client: AsyncClient, db_session: AsyncSession) -> None:
    await _staff(db_session, AdminRoleSlug.OPERATIONS_MANAGER, "ops@rawescape.in")
    phone_refresh, phone_access = await _login(client, "ops@rawescape.in")
    laptop_refresh, laptop_access = await _login(client, "ops@rawescape.in")

    out = await client.post(
        "/api/admin/auth/logout", headers={"Cookie": f"raw_escape_refresh={phone_refresh}"}
    )
    assert out.status_code == 204

    assert await _refresh_code(client, phone_refresh) == 401
    assert (await client.get(ME, headers=phone_access)).status_code == 401
    assert await _refresh_code(client, laptop_refresh) == 200
    assert (await client.get(ME, headers=laptop_access)).status_code == 200


@pytest.mark.asyncio
@pytest.mark.parametrize("change", [{"password": "AnotherPass456!"}, {"isActive": False}])
async def test_password_reset_and_suspension_end_every_sign_in(
    client: AsyncClient, db_session: AsyncSession, change: dict[str, object]
) -> None:
    _, boss = await _staff(db_session, AdminRoleSlug.SUPER_ADMIN, "boss@rawescape.in")
    staff, _ = await _staff(db_session, AdminRoleSlug.OPERATIONS_MANAGER, "ops@rawescape.in")
    refresh, access = await _login(client, "ops@rawescape.in")

    url = f"/api/admin/team/{staff.id}"
    assert (await client.patch(url, json=change, headers=boss)).status_code == 200
    # Reactivating must not bring the old sign-in back.
    assert (await client.patch(url, json={"isActive": True}, headers=boss)).status_code == 200

    assert await _refresh_code(client, refresh) == 401
    assert (await client.get(ME, headers=access)).status_code == 401


@pytest.mark.asyncio
async def test_other_team_edits_keep_the_sign_in(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _, boss = await _staff(db_session, AdminRoleSlug.SUPER_ADMIN, "boss@rawescape.in")
    staff, _ = await _staff(db_session, AdminRoleSlug.OPERATIONS_MANAGER, "ops@rawescape.in")
    refresh, _ = await _login(client, "ops@rawescape.in")
    res = await client.patch(
        f"/api/admin/team/{staff.id}", json={"fullName": "Ops Lead"}, headers=boss
    )
    assert res.status_code == 200
    assert await _refresh_code(client, refresh) == 200


@pytest.mark.asyncio
async def test_expired_session_rows_are_cleared_at_next_login(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    staff, _ = await _staff(db_session, AdminRoleSlug.OPERATIONS_MANAGER, "ops@rawescape.in")
    refresh, _ = await _login(client, "ops@rawescape.in")
    session = (await db_session.scalars(select(AdminSession))).one()
    session.expires_at = session.created_at - timedelta(days=1)
    await db_session.commit()
    assert await _refresh_code(client, refresh) == 401
    await _login(client, "ops@rawescape.in")
    rows = (await db_session.scalars(select(AdminSession))).all()
    assert len(rows) == 1
    assert rows[0].admin_user_id == staff.id


@pytest.mark.asyncio
async def test_one_address_cannot_try_many_emails(client: AsyncClient) -> None:
    limit = get_settings().login_ip_rate_limit_max_attempts
    codes = [
        (
            await client.post(LOGIN, json={"email": f"p{n}@rawescape.in", "password": "wrong-pass"})
        ).status_code
        for n in range(limit + 1)
    ]
    assert codes == [401] * limit + [429]


def test_rate_limiter_forgets_idle_callers(monkeypatch: pytest.MonkeyPatch) -> None:
    now = 1000.0
    monkeypatch.setattr("app.core.rate_limit.monotonic", lambda: now)
    limiter = SlidingWindowRateLimiter()
    for n in range(50):
        limiter.check(f"ip-{n}", max_attempts=5, window_seconds=60)
    now = 1200.0
    limiter.check("fresh", max_attempts=5, window_seconds=60)
    assert set(limiter._buckets) == {"fresh"}


@pytest.mark.asyncio
async def test_customer_cannot_hold_seats_on_many_unpaid_bookings(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    batch = await _trip_with_batch(db_session, "kodikuthimala")

    async def reserve(n: int, phone: str) -> int:
        res = await client.post(
            "/api/public/bookings",
            json={
                "batchId": str(batch.id),
                "seatCount": 1,
                "leadName": "Arjun",
                "leadEmail": f"arjun{n}@example.com",
                "leadPhone": phone,
            },
        )
        return res.status_code

    assert [await reserve(n, "+919845000001") for n in range(4)] == [201, 201, 201, 409]
    # Another customer is not affected.
    assert await reserve(9, "+919845000002") == 201


@pytest.mark.asyncio
async def test_deleting_a_trip_never_widens_its_promo_code(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _, boss = await _staff(db_session, AdminRoleSlug.SUPER_ADMIN, "boss@rawescape.in")
    gone = (await _trip_with_batch(db_session, "goa")).trip_id
    kept = (await _trip_with_batch(db_session, "wayanad")).trip_id
    for code, trips in (("GOAONLY", [gone]), ("BOTHTRIPS", [gone, kept])):
        res = await client.post(
            "/api/admin/promo-codes",
            json={
                "code": code,
                "discountType": "PERCENT",
                "discountValue": 10,
                "tripIds": [str(t) for t in trips],
            },
            headers=boss,
        )
        assert res.status_code == 201, res.text

    assert (await client.delete(f"/api/admin/trips/{gone}", headers=boss)).status_code == 204

    db_session.expire_all()
    active = {p.code: p.is_active for p in (await db_session.scalars(select(PromoCode))).all()}
    assert active == {"GOAONLY": False, "BOTHTRIPS": True}
    assert await db_session.scalar(select(AuditLog).where(AuditLog.action == "promo.deactivated"))


@pytest.mark.asyncio
async def test_lead_and_booking_search_take_text_in_the_body(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _, ops = await _staff(db_session, AdminRoleSlug.OPERATIONS_MANAGER, "ops@rawescape.in")
    _, content = await _staff(db_session, AdminRoleSlug.CONTENT_MANAGER, "cms@rawescape.in")
    for name, phone in (("Asha", "+919845000001"), ("Ravi_K", "+919845000002")):
        db_session.add(
            EnquiryLead(full_name=name, phone=phone, source_channel="WHATSAPP", lead_score="HOT")
        )
    await db_session.commit()

    async def names(search: str) -> list[str]:
        res = await client.post("/api/admin/leads/search", json={"search": search}, headers=ops)
        assert res.status_code == 200, res.text
        return [row["fullName"] for row in res.json()]

    assert await names("asha") == ["Asha"]
    # "_" and "%" are ordinary characters, not wildcards.
    assert await names("_") == ["Ravi_K"]
    assert await names("%") == []

    for path in ("leads/search", "leads/export.xlsx", "bookings/search", "bookings/export.xlsx"):
        url = f"/api/admin/{path}"
        assert (await client.post(url, json={"search": "asha"}, headers=ops)).status_code == 200
        assert (await client.post(url, json={}, headers=content)).status_code == 403
        assert (await client.post(url, json={})).status_code == 401


@pytest.mark.asyncio
async def test_booking_holder_can_prove_ownership_in_headers(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    batch = await _trip_with_batch(db_session, "wayanad")
    made = await client.post(
        "/api/public/bookings",
        json={
            "batchId": str(batch.id),
            "seatCount": 1,
            "leadName": "Arjun",
            "leadEmail": "arjun@example.com",
            "leadPhone": "+919845000001",
        },
    )
    body = made.json()
    url = f"/api/public/bookings/{body['publicReference']}"
    good = ({"X-Booking-Token": body["lookupToken"]}, {"X-Booking-Email": "arjun@example.com"})
    for headers in good:
        assert (await client.get(url, headers=headers)).status_code == 200
    assert (await client.get(url, headers={"X-Booking-Token": "wrong"})).status_code == 404
    assert (await client.get(url)).status_code == 404


@pytest.mark.asyncio
async def test_lead_export_follows_the_assignee_filter(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    ops, headers = await _staff(db_session, AdminRoleSlug.OPERATIONS_MANAGER, "ops@rawescape.in")
    for name, owner in (("Asha", ops.id), ("Ravi", None)):
        db_session.add(
            EnquiryLead(
                full_name=name,
                phone="+919845000001",
                source_channel="WHATSAPP",
                lead_score="HOT",
                assignee_admin_id=owner,
            )
        )
    await db_session.commit()
    res = await client.post(
        "/api/admin/leads/export.xlsx", json={"assignee": "me"}, headers=headers
    )
    sheet = openpyxl.load_workbook(io.BytesIO(res.content)).active
    assert sheet is not None
    text = str(list(sheet.values))
    assert "Asha" in text
    assert "Ravi" not in text


@pytest.mark.asyncio
async def test_leader_must_choose_a_departure_for_the_manifest(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _, leader = await _staff(db_session, AdminRoleSlug.TREK_LEADER, "lead@rawescape.in")
    batch = await _trip_with_batch(db_session, "netravathi")
    url = "/api/admin/bookings/export.pdf"
    assert (await client.post(url, json={}, headers=leader)).status_code == 422
    other = await client.post(url, json={"batchId": str(batch.id)}, headers=leader)
    assert other.status_code == 404


@pytest.mark.asyncio
async def test_manual_confirmation_books_the_seats_and_keeps_the_money_due(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _, ops = await _staff(db_session, AdminRoleSlug.OPERATIONS_MANAGER, "ops@rawescape.in")
    batch = await _trip_with_batch(db_session, "kedarkantha")
    res = await client.post(
        "/api/public/bookings",
        json={
            "batchId": str(batch.id),
            "seatCount": 2,
            "leadName": "Arjun",
            "leadEmail": "arjun@example.com",
            "leadPhone": "+919845000001",
        },
    )
    assert res.status_code == 201
    booking = (await db_session.scalars(select(Booking))).one()
    url = f"/api/admin/bookings/{booking.id}/status"

    confirmed = await client.patch(
        url, json={"status": "CONFIRMED", "reason": "Paying in cash"}, headers=ops
    )
    assert confirmed.status_code == 200, confirmed.text
    assert confirmed.json()["amountPaidInr"] == 0
    assert confirmed.json()["balanceDueInr"] == 5000
    await db_session.refresh(batch)
    assert (batch.reserved_seats, batch.booked_seats) == (0, 2)

    # The customer's online payment lands afterwards: it pays the balance, not a duplicate.
    payment = Payment(
        booking_id=booking.id,
        provider="razorpay",
        provider_order_id="order_late",
        amount_paise=500000,
        currency="INR",
        status="CREATED",
    )
    db_session.add(payment)
    await db_session.refresh(booking)
    await _confirm_captured_payment(
        db_session,
        payment=payment,
        booking=booking,
        provider_payment_id="pay_late",
        actor_type="system",
        reason="late",
    )
    await db_session.commit()
    assert booking.balance_due_inr == 0
    assert payment.failure_reason is None

    cancelled = await client.patch(
        url, json={"status": "CANCELLED", "reason": "Plans changed"}, headers=ops
    )
    assert cancelled.status_code == 200
    await db_session.refresh(batch)
    assert (batch.reserved_seats, batch.booked_seats) == (0, 0)


async def _paid_booking(
    client: AsyncClient, db: AsyncSession, headers: dict[str, str], *, paid: int
) -> tuple[Batch, uuid.UUID]:
    batch = await _trip_with_batch(db, "kedarkantha")
    res = await client.post(
        "/api/admin/bookings/offline",
        json={
            "batchId": str(batch.id),
            "seatCount": 2,
            "leadName": "Arjun",
            "leadPhone": "+919845000001",
            "leadEmail": "arjun@example.com",
            "amountPaidInr": paid,
            "paymentMethod": "CASH",
            "bookingSource": "PHONE",
        },
        headers=headers,
    )
    assert res.status_code == 201, res.text
    return batch, uuid.UUID(res.json()["id"])


async def _offline_refund(
    client: AsyncClient, booking_id: uuid.UUID, amount: int, headers: dict[str, str]
) -> dict[str, object]:
    res = await client.post(
        f"/api/admin/bookings/{booking_id}/offline-refund",
        json={"amountInr": amount, "method": "CASH", "reason": "Agreed refund"},
        headers={**headers, "Idempotency-Key": uuid.uuid4().hex},
    )
    assert res.status_code in {200, 201}, res.text
    return res.json()


@pytest.mark.asyncio
async def test_partly_refunded_customer_can_still_pay_and_be_cancelled(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _, boss = await _staff(db_session, AdminRoleSlug.SUPER_ADMIN, "boss@rawescape.in")
    batch, booking_id = await _paid_booking(client, db_session, boss, paid=3000)
    refund = await _offline_refund(client, booking_id, 500, boss)
    assert refund["bookingStatus"] == "PARTIALLY_REFUNDED"

    paid = await client.post(
        f"/api/admin/bookings/{booking_id}/balance-payment",
        json={"amountInr": 2000, "method": "UPI"},
        headers=boss,
    )
    assert paid.status_code == 200, paid.text
    await db_session.refresh(batch)
    assert batch.booked_seats == 2

    cancelled = await client.patch(
        f"/api/admin/bookings/{booking_id}/status",
        json={"status": "CANCELLED", "reason": "Plans changed"},
        headers=boss,
    )
    assert cancelled.status_code == 200, cancelled.text
    await db_session.refresh(batch)
    assert batch.booked_seats == 0


@pytest.mark.asyncio
async def test_refund_after_cancelling_never_frees_seats_twice(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _, boss = await _staff(db_session, AdminRoleSlug.SUPER_ADMIN, "boss@rawescape.in")
    batch, booking_id = await _paid_booking(client, db_session, boss, paid=5000)
    batch.booked_seats += 4  # other customers on the same departure
    await db_session.commit()
    await client.patch(
        f"/api/admin/bookings/{booking_id}/status",
        json={"status": "CANCELLED", "reason": "Plans changed"},
        headers=boss,
    )
    refund = await _offline_refund(client, booking_id, 5000, boss)
    assert refund["bookingStatus"] == "CANCELLED"
    await db_session.refresh(batch)
    assert batch.booked_seats == 4


@pytest.mark.asyncio
async def test_provider_refund_event_on_a_cancelled_booking_is_recorded_once(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _, boss = await _staff(db_session, AdminRoleSlug.SUPER_ADMIN, "boss@rawescape.in")
    batch, booking_id = await _paid_booking(client, db_session, boss, paid=5000)
    batch.booked_seats += 4
    payment = (await db_session.scalars(select(Payment))).one()
    payment.provider = "razorpay"
    payment.provider_payment_id = "pay_1"
    await db_session.commit()
    await client.patch(
        f"/api/admin/bookings/{booking_id}/status",
        json={"status": "CANCELLED", "reason": "Plans changed"},
        headers=boss,
    )
    event = {
        "payload": {
            "refund": {"entity": {"id": "rfnd_1", "payment_id": "pay_1", "amount": 500000}}
        }
    }
    assert await _handle_refund_event(db_session, event, "refund.processed") == "PROCESSED"
    await db_session.commit()
    await db_session.refresh(batch)
    assert batch.booked_seats == 4
    booking = await db_session.get(Booking, booking_id)
    assert booking is not None
    assert booking.status == "CANCELLED"


@pytest.mark.asyncio
async def test_field_manifest_leaves_out_people_who_are_not_coming(
    client: AsyncClient, db_session: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    _, boss = await _staff(db_session, AdminRoleSlug.SUPER_ADMIN, "boss@rawescape.in")
    _, booking_id = await _paid_booking(client, db_session, boss, paid=5000)
    printed: list[list[str]] = []

    def fake_pdf(bookings: list[Booking]) -> bytes:
        printed.append([b.status for b in bookings])
        return b"%PDF"

    monkeypatch.setattr("app.api.routes.admin_cms.build_manifest_pdf", fake_pdf)
    url = "/api/admin/bookings/export.pdf"
    await client.post(url, json={}, headers=boss)
    await client.patch(
        f"/api/admin/bookings/{booking_id}/status",
        json={"status": "CANCELLED", "reason": "Plans changed"},
        headers=boss,
    )
    await client.post(url, json={}, headers=boss)
    await client.post(url, json={"status": "CANCELLED"}, headers=boss)
    assert printed == [["CONFIRMED"], [], ["CANCELLED"]]
