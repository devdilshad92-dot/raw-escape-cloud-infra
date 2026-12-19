from datetime import date, timedelta

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import create_access_token, hash_password
from app.models import AdminRoleSlug, AdminUser, AuditLog, Batch, SiteSettings, Trip
from app.services.admin_auth import ensure_default_roles
from app.services.booking import DEFAULT_BOOKING_PAUSED_MESSAGE


async def _make_token(
    db: AsyncSession,
    *,
    email: str,
    role_slug: AdminRoleSlug,
) -> str:
    roles = await ensure_default_roles(db)
    role = roles[role_slug.value]
    user = AdminUser(
        email=email,
        full_name=role.name,
        password_hash=hash_password("AdminPass123!"),
        role_id=role.id,
    )
    db.add(user)
    await db.commit()
    token, _ = create_access_token(
        subject=str(user.id),
        role=role.slug,
        permissions=list(role.permissions or []),
    )
    return token


async def _seed_settings(db: AsyncSession) -> SiteSettings:
    settings = SiteSettings(site_title="Raw Escape", tagline="Tours & Expeditions")
    db.add(settings)
    await db.commit()
    await db.refresh(settings)
    return settings


async def _create_open_batch(db: AsyncSession) -> Batch:
    trip = Trip(
        slug="netravathi-pause-test",
        title="Netravathi Peak Trek",
        location_summary="Chikmagalur, Western Ghats",
        duration_label="2D/1N",
        difficulty="Moderate",
        base_price_inr=2599,
        cover_image_url="https://example.com/netravathi.jpg",
        cover_image_alt="Netravathi Peak",
        is_published=True,
    )
    batch = Batch(
        trip=trip,
        batch_code="Batch #42",
        start_date=date.today() + timedelta(days=5),
        end_date=date.today() + timedelta(days=6),
        price_inr=2599,
        total_seats=10,
        booked_seats=2,
        reserved_seats=0,
        status="OPEN",
        is_published=True,
    )
    db.add_all([trip, batch])
    await db.commit()
    await db.refresh(batch)
    return batch


def _booking_payload(batch_id: str, email: str = "arjun@example.com") -> dict[str, object]:
    return {
        "batchId": batch_id,
        "seatCount": 2,
        "leadName": "Arjun Nair",
        "leadEmail": email,
        "leadPhone": "+919845000001",
    }


def _switch_state(body: dict[str, object]) -> dict[str, object]:
    """The switch itself, without the payment-setup flag that depends on the environment."""
    return {key: body[key] for key in ("enabled", "message")}


@pytest.mark.asyncio
async def test_online_booking_pause_resume_idempotency_and_audit(
    client: AsyncClient,
    db_session: AsyncSession,
) -> None:
    batch = await _create_open_batch(db_session)

    # Without a SiteSettings row, booking defaults to enabled.
    first = await client.post(
        "/api/public/bookings",
        headers={"Idempotency-Key": "pause-idem-001"},
        json=_booking_payload(str(batch.id)),
    )
    assert first.status_code == 201
    await db_session.refresh(batch)
    assert batch.reserved_seats == 2

    await _seed_settings(db_session)
    ops_token = await _make_token(
        db_session,
        email="ops-switch@rawescape.in",
        role_slug=AdminRoleSlug.OPERATIONS_MANAGER,
    )
    content_token = await _make_token(
        db_session,
        email="content-switch@rawescape.in",
        role_slug=AdminRoleSlug.CONTENT_MANAGER,
    )

    # Default state exposed on admin and public endpoints.
    status_res = await client.get(
        "/api/admin/online-booking",
        headers={"Authorization": f"Bearer {ops_token}"},
    )
    assert status_res.status_code == 200
    assert _switch_state(status_res.json()) == {"enabled": True, "message": None}

    pub_before = await client.get("/api/public/settings")
    assert pub_before.status_code == 200
    assert pub_before.json()["onlineBookingEnabled"] is True
    assert pub_before.json()["onlineBookingPausedMessage"] is None

    # Pause as ops with a custom message (whitespace stripped).
    custom_message = "Bookings are paused while we confirm forest permits."
    pause_res = await client.put(
        "/api/admin/online-booking",
        headers={"Authorization": f"Bearer {ops_token}"},
        json={"enabled": False, "message": f"  {custom_message}  "},
    )
    assert pause_res.status_code == 200
    assert _switch_state(pause_res.json()) == {"enabled": False, "message": custom_message}

    pub_paused = await client.get("/api/public/settings")
    assert pub_paused.status_code == 200
    assert pub_paused.json()["onlineBookingEnabled"] is False
    assert pub_paused.json()["onlineBookingPausedMessage"] == custom_message

    # New reservation is blocked with 409 and leaves reserved_seats unchanged.
    blocked = await client.post(
        "/api/public/bookings",
        headers={"Idempotency-Key": "pause-idem-002"},
        json=_booking_payload(str(batch.id), email="meera@example.com"),
    )
    assert blocked.status_code == 409
    assert blocked.json()["error"]["message"] == custom_message
    await db_session.refresh(batch)
    assert batch.reserved_seats == 2

    # Idempotent replay of an earlier reservation still returns 200 while paused.
    replay = await client.post(
        "/api/public/bookings",
        headers={"Idempotency-Key": "pause-idem-001"},
        json=_booking_payload(str(batch.id)),
    )
    assert replay.status_code == 200
    assert replay.json()["publicReference"] == first.json()["publicReference"]

    # Updating general CMS settings while paused must not undo the pause.
    cms_res = await client.put(
        "/api/admin/settings",
        headers={"Authorization": f"Bearer {content_token}"},
        json={
            "siteTitle": "Raw Escape Updated",
            "onlineBookingEnabled": True,
            "onlineBookingPausedMessage": None,
        },
    )
    assert cms_res.status_code == 200
    assert "onlineBookingEnabled" not in cms_res.json()
    assert "onlineBookingPausedMessage" not in cms_res.json()

    still_paused = await client.get(
        "/api/admin/online-booking",
        headers={"Authorization": f"Bearer {ops_token}"},
    )
    assert still_paused.status_code == 200
    assert _switch_state(still_paused.json()) == {"enabled": False, "message": custom_message}

    # Blank message normalizes to None and returns the default message on 409.
    blank_pause = await client.put(
        "/api/admin/online-booking",
        headers={"Authorization": f"Bearer {ops_token}"},
        json={"enabled": False, "message": "   "},
    )
    assert blank_pause.status_code == 200
    assert _switch_state(blank_pause.json()) == {"enabled": False, "message": None}

    blocked_default = await client.post(
        "/api/public/bookings",
        headers={"Idempotency-Key": "pause-idem-003"},
        json=_booking_payload(str(batch.id), email="dev@example.com"),
    )
    assert blocked_default.status_code == 409
    assert blocked_default.json()["error"]["message"] == DEFAULT_BOOKING_PAUSED_MESSAGE

    # Resume allows new bookings again.
    resume_res = await client.put(
        "/api/admin/online-booking",
        headers={"Authorization": f"Bearer {ops_token}"},
        json={"enabled": True, "message": None},
    )
    assert resume_res.status_code == 200
    assert _switch_state(resume_res.json()) == {"enabled": True, "message": None}

    resumed_booking = await client.post(
        "/api/public/bookings",
        headers={"Idempotency-Key": "pause-idem-004"},
        json=_booking_payload(str(batch.id), email="kiran@example.com"),
    )
    assert resumed_booking.status_code == 201
    await db_session.refresh(batch)
    assert batch.reserved_seats == 4

    # Audit log records both pause and resume actions on site_settings.
    audit_rows = (
        await db_session.execute(
            select(AuditLog).where(AuditLog.resource_type == "site_settings")
        )
    ).scalars().all()
    actions = {row.action for row in audit_rows}
    assert "settings.online_booking_paused" in actions
    assert "settings.online_booking_resumed" in actions
    paused_entry = next(row for row in audit_rows if row.action == "settings.online_booking_paused")
    assert paused_entry.details == {"enabled": False, "message": custom_message}


@pytest.mark.asyncio
async def test_online_booking_switch_rbac(
    client: AsyncClient,
    db_session: AsyncSession,
) -> None:
    await _seed_settings(db_session)

    # Unauthenticated requests are rejected with 401.
    assert (await client.get("/api/admin/online-booking")).status_code == 401
    assert (
        await client.put("/api/admin/online-booking", json={"enabled": False})
    ).status_code == 401

    finance_token = await _make_token(
        db_session,
        email="fin-switch@rawescape.in",
        role_slug=AdminRoleSlug.FINANCE_MANAGER,
    )
    content_token = await _make_token(
        db_session,
        email="cnt-switch@rawescape.in",
        role_slug=AdminRoleSlug.CONTENT_MANAGER,
    )

    # Finance manager can GET, cannot PUT.
    fin_get = await client.get(
        "/api/admin/online-booking",
        headers={"Authorization": f"Bearer {finance_token}"},
    )
    assert fin_get.status_code == 200
    fin_put = await client.put(
        "/api/admin/online-booking",
        headers={"Authorization": f"Bearer {finance_token}"},
        json={"enabled": False},
    )
    assert fin_put.status_code == 403

    # Content manager cannot PUT.
    content_put = await client.put(
        "/api/admin/online-booking",
        headers={"Authorization": f"Bearer {content_token}"},
        json={"enabled": False},
    )
    assert content_put.status_code == 403
