"""Tests for customer portal sessions, scoping, token safety, and change requests."""

from datetime import UTC, datetime, timedelta

import jwt
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.clock import today_ist
from app.core.config import get_settings
from app.core.security import create_access_token, create_booking_lookup_token, hash_password
from app.models import (
    AdminNotification,
    AdminRole,
    AdminRoleSlug,
    AdminUser,
    Batch,
    Booking,
    BookingStatus,
    Trip,
)


async def _seed_portal_data(
    db: AsyncSession,
) -> tuple[Booking, Booking, Booking, dict[str, str]]:
    ops_role = AdminRole(slug=AdminRoleSlug.OPERATIONS_MANAGER.value, name="Operations Manager")
    db.add(ops_role)
    await db.flush()
    ops_user = AdminUser(
        email="ops@example.com",
        full_name="Ops Admin",
        password_hash=hash_password("TestPass123!"),
        role_id=ops_role.id,
        is_active=True,
    )
    db.add(ops_user)

    trip = Trip(
        slug="kodikuthimala",
        title="Kodikuthimala",
        location_summary="Malappuram",
        duration_label="1D",
        base_price_inr=1200,
        cover_image_url="https://cdn.example.com/k.jpg",
        cover_image_alt="K",
        is_published=True,
    )
    db.add(trip)
    await db.flush()

    batch = Batch(
        trip_id=trip.id,
        batch_code="KODI-1",
        start_date=today_ist() + timedelta(days=7),
        end_date=today_ist() + timedelta(days=7),
        price_inr=1200,
        total_seats=20,
        booked_seats=3,
        status="OPEN",
        is_published=True,
    )
    db.add(batch)
    await db.flush()

    b1 = Booking(
        public_reference="RE-AAA1111111",
        batch_id=batch.id,
        status=BookingStatus.CONFIRMED.value,
        seat_count=1,
        unit_price_inr=1200,
        total_amount_inr=1200,
        lead_name="Asha",
        lead_email="asha@example.com",
        lead_phone="9876543210",
    )
    # Same email and equivalent phone (+91 format) -> SHOULD appear in portal.
    b2 = Booking(
        public_reference="RE-BBB2222222",
        batch_id=batch.id,
        status=BookingStatus.CONFIRMED.value,
        seat_count=1,
        unit_price_inr=1200,
        total_amount_inr=1200,
        lead_name="Asha",
        lead_email="asha@example.com",
        lead_phone="+91 98765 43210",
    )
    # Same email, DIFFERENT phone -> MUST NOT appear in portal.
    b3 = Booking(
        public_reference="RE-CCC3333333",
        batch_id=batch.id,
        status=BookingStatus.CONFIRMED.value,
        seat_count=1,
        unit_price_inr=1200,
        total_amount_inr=1200,
        lead_name="Other Person",
        lead_email="asha@example.com",
        lead_phone="9123456789",
    )
    db.add_all([b1, b2, b3])
    await db.commit()
    ops_token, _ = create_access_token(str(ops_user.id), ops_role.slug, ["*"])
    return b1, b2, b3, {"Authorization": f"Bearer {ops_token}"}


async def test_portal_enumeration_safe_and_token_purpose_checks(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    await _seed_portal_data(db_session)

    missing = await client.post(
        "/api/public/portal/sessions",
        json={"publicReference": "RE-NOPE000000", "email": "asha@example.com"},
    )
    wrong_email = await client.post(
        "/api/public/portal/sessions",
        json={"publicReference": "RE-AAA1111111", "email": "wrong@example.com"},
    )
    assert missing.status_code == 401
    assert wrong_email.status_code == 401
    assert missing.json() == wrong_email.json()

    # Wrong-purpose token (booking lookup token) is rejected.
    lookup_tok = create_booking_lookup_token("RE-AAA1111111")
    assert (
        await client.get(
            "/api/public/portal/trips",
            headers={"Authorization": f"Bearer {lookup_tok}"},
        )
    ).status_code == 401

    # Expired portal token is rejected.
    settings = get_settings()
    expired_tok = jwt.encode(
        {
            "sub": "RE-AAA1111111",
            "type": "portal_session",
            "purpose": "portal_session",
            "email": "asha@example.com",
            "phone": "+919876543210",
            "iat": datetime.now(UTC) - timedelta(hours=2),
            "exp": datetime.now(UTC) - timedelta(hours=1),
        },
        settings.jwt_secret_key,
        algorithm=settings.jwt_algorithm,
    )
    assert (
        await client.get(
            "/api/public/portal/trips",
            headers={"Authorization": f"Bearer {expired_tok}"},
        )
    ).status_code == 401


async def test_portal_trips_scoping_and_change_requests_flow(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    b1, _b2, _b3, ops_headers = await _seed_portal_data(db_session)

    session_resp = await client.post(
        "/api/public/portal/sessions",
        json={"publicReference": "RE-AAA1111111", "email": "ASHA@example.com"},
    )
    assert session_resp.status_code == 200
    token = session_resp.json()["token"]
    portal_headers = {"Authorization": f"Bearer {token}"}

    trips_resp = await client.get("/api/public/portal/trips", headers=portal_headers)
    assert trips_resp.status_code == 200
    refs = {t["publicReference"] for t in trips_resp.json()}
    assert refs == {"RE-AAA1111111", "RE-BBB2222222"}
    assert "RE-CCC3333333" not in refs

    # Customer cannot create a change request on another phone's booking.
    other = await client.post(
        "/api/public/portal/bookings/RE-CCC3333333/change-requests",
        json={"kind": "DATE_CHANGE", "message": "Move me"},
        headers=portal_headers,
    )
    assert other.status_code == 404

    # Create valid change request -> notifies ops and adds attention item.
    cr = await client.post(
        "/api/public/portal/bookings/RE-AAA1111111/change-requests",
        json={"kind": "DATE_CHANGE", "message": "Can I move to next weekend?"},
        headers=portal_headers,
    )
    assert cr.status_code == 201, cr.text
    cr_id = cr.json()["id"]

    # Duplicate open request of same kind rejected.
    dup = await client.post(
        "/api/public/portal/bookings/RE-AAA1111111/change-requests",
        json={"kind": "DATE_CHANGE", "message": "Second try"},
        headers=portal_headers,
    )
    assert dup.status_code == 409

    # Ops notification created.
    notes = (await db_session.execute(select(AdminNotification))).scalars().all()
    assert any(n.kind == "change_request" for n in notes)

    # Attention feed includes change_requests (high, tab bookings).
    att = await client.get("/api/admin/attention", headers=ops_headers)
    assert att.status_code == 200
    keys = {i["key"]: i for i in att.json()}
    assert keys["change_requests"]["severity"] == "high"
    assert keys["change_requests"]["tab"] == "bookings"

    # Approving changes nothing on the booking itself.
    upd = await client.patch(
        f"/api/admin/change-requests/{cr_id}",
        json={"status": "APPROVED", "staffNote": "Approved — moving via transfer."},
        headers=ops_headers,
    )
    assert upd.status_code == 200
    await db_session.refresh(b1)
    assert b1.status == BookingStatus.CONFIRMED.value

    # Customer sees updated status and staff note.
    cust_list = await client.get(
        "/api/public/portal/bookings/RE-AAA1111111/change-requests",
        headers=portal_headers,
    )
    assert cust_list.status_code == 200
    assert cust_list.json()[0]["status"] == "APPROVED"
    assert cust_list.json()[0]["staffNote"] == "Approved — moving via transfer."

    # The trips page is the only place customers look, so the reply must be there too.
    answered = await client.get("/api/public/portal/trips", headers=portal_headers)
    by_ref = {t["publicReference"]: t["changeRequests"] for t in answered.json()}
    assert by_ref["RE-AAA1111111"][0]["status"] == "APPROVED"
    assert by_ref["RE-AAA1111111"][0]["staffNote"] == "Approved — moving via transfer."


async def test_portal_hides_unpaid_holds_and_limits_requests(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    b1, b2, _b3, ops_headers = await _seed_portal_data(db_session)
    b2.status = BookingStatus.EXPIRED.value
    await db_session.commit()
    session = await client.post(
        "/api/public/portal/sessions",
        json={"publicReference": b1.public_reference, "email": "asha@example.com"},
    )
    headers = {"Authorization": f"Bearer {session.json()['token']}"}
    trips = (await client.get("/api/public/portal/trips", headers=headers)).json()
    assert [t["publicReference"] for t in trips] == ["RE-AAA1111111"]

    async def ask(reference: str) -> int:
        res = await client.post(
            f"/api/public/portal/bookings/{reference}/change-requests",
            json={"kind": "OTHER", "message": "Hello"},
            headers=headers,
        )
        # Which staff member answered is not the customer's business.
        assert "handledBy" not in res.json()
        return res.status_code

    assert await ask("RE-BBB2222222") == 409
    assert await ask("RE-AAA1111111") == 201
    listed = (await client.get("/api/admin/change-requests", headers=ops_headers)).json()
    reopened = await client.patch(
        f"/api/admin/change-requests/{listed[0]['id']}",
        json={"status": "OPEN"},
        headers=ops_headers,
    )
    assert reopened.status_code == 422

    batch = await db_session.get(Batch, b1.batch_id)
    assert batch is not None
    batch.start_date = today_ist()
    await db_session.commit()
    res = await client.post(
        "/api/public/portal/bookings/RE-AAA1111111/change-requests",
        json={"kind": "DETAILS", "message": "Too late"},
        headers=headers,
    )
    assert res.status_code == 409
