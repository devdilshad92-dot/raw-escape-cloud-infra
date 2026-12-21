"""Tests for private participant invitations and group progress tracking."""

import uuid
from datetime import UTC, datetime, timedelta

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import (
    AdminRoleSlug,
    Booking,
    BookingStatus,
    Traveler,
    TravelerInvitation,
)
from tests.test_cancellations import _cancel
from tests.test_offline_bookings_and_exports import _seed_trip_and_batch
from tests.test_promo_codes import _auth_headers


async def _create_offline_booking(
    client: AsyncClient,
    headers: dict[str, str],
    batch_id: uuid.UUID,
    *,
    seat_count: int = 220,
    travelers: list[dict] | None = None,
    amount_paid_inr: int = 1000,
    lead_name: str = "Anjali Coordinator",
    lead_email: str = "coordinator@example.com",
    lead_phone: str = "+919800001122",
) -> dict:
    payload = {
        "batchId": str(batch_id),
        "bookingSource": "WHATSAPP",
        "seatCount": seat_count,
        "leadName": lead_name,
        "leadEmail": lead_email,
        "leadPhone": lead_phone,
        "packageId": "pkg-base",
        "travelers": travelers if travelers is not None else [],
        "amountPaidInr": amount_paid_inr,
        "paymentMethod": "UPI_DIRECT",
    }
    resp = await client.post("/api/admin/bookings/offline", headers=headers, json=payload)
    assert resp.status_code == 201, resp.text
    return resp.json()


@pytest.mark.asyncio
async def test_large_group_creation_and_open_slot_cap(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _trip, batch = await _seed_trip_and_batch(db_session, total_seats=250, price_inr=1000)
    ops = await _auth_headers(db_session, role_slug=AdminRoleSlug.OPERATIONS_MANAGER)
    booking = await _create_offline_booking(
        client, ops, batch.id, seat_count=220, travelers=[], amount_paid_inr=50000
    )
    booking_id = booking["id"]
    travelers_count = len(booking["travelers"])

    resp = await client.post(
        f"/api/admin/bookings/{booking_id}/invitations",
        headers=ops,
        json={"count": 219, "expiresInDays": 7, "labels": ["Student 1", "Student 2"]},
    )
    assert resp.status_code == 201, resp.text
    assert resp.headers.get("cache-control") == "no-store"
    data = resp.json()
    assert len(data["items"]) == 219
    assert data["items"][0]["label"] == "Student 1"
    assert data["items"][1]["label"] == "Student 2"
    assert data["items"][2]["label"] is None
    assert data["openSlotsAfter"] == 220 - travelers_count - 219

    # Raw tokens are never stored in DB.
    raw_token = data["items"][0]["urlToken"]
    stored = (
        await db_session.scalars(
            select(TravelerInvitation).where(TravelerInvitation.booking_id == uuid.UUID(booking_id))
        )
    ).all()
    assert len(stored) == 219
    assert all(row.token_hash != raw_token for row in stored)

    # Requesting more than open slots returns 409.
    over = await client.post(
        f"/api/admin/bookings/{booking_id}/invitations",
        headers=ops,
        json={"count": max(2, data["openSlotsAfter"] + 1), "expiresInDays": 7},
    )
    assert over.status_code == 409, over.text


@pytest.mark.asyncio
async def test_participant_resolve_complete_update_and_privacy(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _trip, batch = await _seed_trip_and_batch(db_session, total_seats=10, price_inr=3000)
    ops = await _auth_headers(db_session, role_slug=AdminRoleSlug.OPERATIONS_MANAGER)
    booking = await _create_offline_booking(
        client,
        ops,
        batch.id,
        seat_count=5,
        lead_name="Priya SecretLead",
        lead_email="secret-lead@example.com",
        lead_phone="+919876543210",
        travelers=[
            {"fullName": "Other Traveller One", "phone": "+919111111111"},
        ],
    )
    booking_id = booking["id"]

    created = await client.post(
        f"/api/admin/bookings/{booking_id}/invitations",
        headers=ops,
        json={"count": 2, "expiresInDays": 7, "labels": ["Seat A", "Seat B"]},
    )
    assert created.status_code == 201, created.text
    token = created.json()["items"][0]["urlToken"]

    resolved = await client.post("/api/public/invitations/resolve", json={"token": token})
    assert resolved.status_code == 200, resolved.text
    assert resolved.headers.get("cache-control") == "no-store"
    body = resolved.json()
    assert body["organizerFirstName"] == "Priya"
    assert body["completed"] is False
    assert body["myDetails"] is None
    raw_text = resolved.text
    assert "SecretLead" not in raw_text
    assert "secret-lead@example.com" not in raw_text
    assert "9876543210" not in raw_text
    assert "Other Traveller One" not in raw_text

    # ID numbers are rejected outright.
    rejected = await client.post(
        "/api/public/invitations/complete",
        json={"token": token, "fullName": "Blocked", "idProofNumber": "123456789012"},
    )
    assert rejected.status_code == 422

    # First completion with Unicode name creates a traveller row.
    unicode_name = "Anaswara Ráj മലയാളം"
    completed = await client.post(
        "/api/public/invitations/complete",
        json={
            "token": token,
            "fullName": unicode_name,
            "dob": "1999-04-12",
            "gender": "Female",
            "phone": "9845012345",
            "emergencyContactName": "Amma",
            "emergencyContactPhone": "9845098765",
            "emergencyContactRelationship": "Mother",
            "medicalNotes": "Mild dust allergy",
        },
    )
    assert completed.status_code == 200, completed.text
    assert completed.headers.get("cache-control") == "no-store"
    cdata = completed.json()
    assert cdata["completed"] is True
    assert cdata["myDetails"]["fullName"] == unicode_name
    assert cdata["myDetails"]["phone"].endswith("2345")
    assert cdata["myDetails"]["hasMedicalNotes"] is True
    assert "medicalNotes" not in cdata["myDetails"]
    assert "Mild dust allergy" not in completed.text
    assert "9845012345" not in completed.text
    assert "Other Traveller One" not in completed.text

    # Progress reflects the new named traveller and COMPLETED invite.
    prog = await client.get(f"/api/admin/bookings/{booking_id}/group-progress", headers=ops)
    assert prog.status_code == 200, prog.text
    pdata = prog.json()
    assert pdata["named"] == 2
    assert pdata["invitationCompleted"] == 1
    assert pdata["invitationPending"] == 1
    assert pdata["emergencyContacts"] == 1

    # Completing again with the same token updates the same traveller without adding a row.
    updated_name = "Anaswara Ráj Updated"
    recompleted = await client.post(
        "/api/public/invitations/complete",
        json={
            "token": token,
            "fullName": updated_name,
            "dob": "1999-04-12",
            "emergencyContactName": "Amma",
            "emergencyContactPhone": "9845098765",
        },
    )
    assert recompleted.status_code == 200, recompleted.text
    assert recompleted.json()["myDetails"]["fullName"] == updated_name

    travelers = (
        await db_session.scalars(
            select(Traveler).where(Traveler.booking_id == uuid.UUID(booking_id))
        )
    ).all()
    assert len(travelers) == 2

    listing = await client.get(f"/api/admin/bookings/{booking_id}/invitations", headers=ops)
    assert listing.status_code == 200, listing.text
    by_label = {item["label"]: item for item in listing.json()}
    assert by_label["Seat A"]["status"] == "COMPLETED"
    assert by_label["Seat A"]["opened"] is True
    assert by_label["Seat A"]["travelerName"] == updated_name


@pytest.mark.asyncio
async def test_revoked_expired_unknown_and_cancelled_booking_return_410(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _trip, batch = await _seed_trip_and_batch(db_session, total_seats=10, price_inr=2000)
    ops = await _auth_headers(db_session, role_slug=AdminRoleSlug.OPERATIONS_MANAGER)
    booking = await _create_offline_booking(client, ops, batch.id, seat_count=4, travelers=[])
    booking_id = booking["id"]

    created = await client.post(
        f"/api/admin/bookings/{booking_id}/invitations",
        headers=ops,
        json={"count": 3, "expiresInDays": 7},
    )
    assert created.status_code == 201, created.text
    items = created.json()["items"]
    revoke_item, expire_item, cancel_item = items[0], items[1], items[2]

    # Revoke (and verify idempotency).
    r1 = await client.post(
        f"/api/admin/bookings/{booking_id}/invitations/{revoke_item['id']}/revoke",
        headers=ops,
    )
    assert r1.status_code == 200 and r1.json()["status"] == "REVOKED"
    r2 = await client.post(
        f"/api/admin/bookings/{booking_id}/invitations/{revoke_item['id']}/revoke",
        headers=ops,
    )
    assert r2.status_code == 200 and r2.json()["status"] == "REVOKED"

    # Expire one invitation in DB.
    inv_row = await db_session.get(TravelerInvitation, uuid.UUID(expire_item["id"]))
    assert inv_row is not None
    inv_row.expires_at = datetime.now(UTC) - timedelta(hours=1)
    await db_session.commit()

    for bad_token in (
        revoke_item["urlToken"],
        expire_item["urlToken"],
        "unknown-token-that-does-not-exist-123456",
    ):
        resp = await client.post("/api/public/invitations/resolve", json={"token": bad_token})
        assert resp.status_code == 410, resp.text
        assert resp.json()["error"]["code"] == "invitation_unavailable"

    # Cancel booking -> active invitation returns 410.
    booking_row = await db_session.get(Booking, uuid.UUID(booking_id))
    assert booking_row is not None
    booking_row.status = BookingStatus.CANCELLED.value
    await db_session.commit()

    cancelled_resp = await client.post(
        "/api/public/invitations/resolve", json={"token": cancel_item["urlToken"]}
    )
    assert cancelled_resp.status_code == 410, cancelled_resp.text


@pytest.mark.asyncio
async def test_full_capacity_blocks_new_invitations(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _trip, batch = await _seed_trip_and_batch(db_session, total_seats=10, price_inr=2000)
    ops = await _auth_headers(db_session, role_slug=AdminRoleSlug.OPERATIONS_MANAGER)
    booking = await _create_offline_booking(
        client,
        ops,
        batch.id,
        seat_count=2,
        travelers=[
            {"fullName": "Traveller One"},
            {"fullName": "Traveller Two"},
        ],
    )
    resp = await client.post(
        f"/api/admin/bookings/{booking['id']}/invitations",
        headers=ops,
        json={"count": 1, "expiresInDays": 7},
    )
    assert resp.status_code == 409, resp.text


@pytest.mark.asyncio
async def test_coordinator_routes_require_booking_token_and_work_with_it(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _trip, batch = await _seed_trip_and_batch(db_session, total_seats=10, price_inr=2500)
    ops = await _auth_headers(db_session, role_slug=AdminRoleSlug.OPERATIONS_MANAGER)
    booking = await _create_offline_booking(client, ops, batch.id, seat_count=5, travelers=[])
    ref = booking["publicReference"]
    share_token = booking["passAccessToken"]

    # Without token -> 404 (matches save_customer_roster).
    no_auth = await client.get(f"/api/public/bookings/{ref}/invitations")
    assert no_auth.status_code == 404
    no_auth_create = await client.post(
        f"/api/public/bookings/{ref}/invitations", json={"count": 1}
    )
    assert no_auth_create.status_code == 404

    headers = {"X-Booking-Token": share_token}
    created = await client.post(
        f"/api/public/bookings/{ref}/invitations",
        headers=headers,
        json={"count": 2, "expiresInDays": 7},
    )
    assert created.status_code == 201, created.text
    items = created.json()["items"]
    assert len(items) == 2

    listing = await client.get(f"/api/public/bookings/{ref}/invitations", headers=headers)
    assert listing.status_code == 200
    assert all(item["createdVia"] == "COORDINATOR" for item in listing.json())

    revoked = await client.post(
        f"/api/public/bookings/{ref}/invitations/{items[0]['id']}/revoke",
        headers=headers,
    )
    assert revoked.status_code == 200 and revoked.json()["status"] == "REVOKED"

    progress = await client.get(f"/api/public/bookings/{ref}/group-progress", headers=headers)
    assert progress.status_code == 200
    assert progress.json()["invitationPending"] == 1
    assert progress.json()["invitationRevoked"] == 1


@pytest.mark.asyncio
async def test_group_progress_mixed_state(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _trip, batch = await _seed_trip_and_batch(db_session, total_seats=10, price_inr=1000)
    ops = await _auth_headers(db_session, role_slug=AdminRoleSlug.OPERATIONS_MANAGER)
    booking = await _create_offline_booking(
        client,
        ops,
        batch.id,
        seat_count=6,
        travelers=[
            {
                "fullName": "Checked In Lead",
                "emergencyContactName": "EC Lead",
                "emergencyContactPhone": "+919900001111",
            }
        ],
        amount_paid_inr=2500,
    )
    booking_id = booking["id"]
    lead_traveler = await db_session.scalar(
        select(Traveler).where(Traveler.booking_id == uuid.UUID(booking_id))
    )
    assert lead_traveler is not None
    lead_traveler.checked_in_at = datetime.now(UTC)
    lead_traveler.id_photo_object_key = "id-photos/test.jpg"
    await db_session.commit()

    created = await client.post(
        f"/api/admin/bookings/{booking_id}/invitations",
        headers=ops,
        json={"count": 4, "expiresInDays": 7},
    )
    assert created.status_code == 201, created.text
    items = created.json()["items"]

    # Complete 1, revoke 1, expire 1, leave 1 pending.
    await client.post(
        "/api/public/invitations/complete",
        json={
            "token": items[0]["urlToken"],
            "fullName": "Completed Participant",
            "emergencyContactName": "Parent",
            "emergencyContactPhone": "+919800002222",
        },
    )
    await client.post(
        f"/api/admin/bookings/{booking_id}/invitations/{items[1]['id']}/revoke",
        headers=ops,
    )
    exp_row = await db_session.get(TravelerInvitation, uuid.UUID(items[2]["id"]))
    assert exp_row is not None
    exp_row.expires_at = datetime.now(UTC) - timedelta(minutes=5)
    await db_session.commit()

    prog = await client.get(f"/api/admin/bookings/{booking_id}/group-progress", headers=ops)
    assert prog.status_code == 200, prog.text
    p = prog.json()
    assert p["seats"] == 6
    assert p["named"] == 2
    assert p["invited"] == 3  # pending + completed + expired (excludes revoked)
    assert p["invitationPending"] == 1
    assert p["invitationCompleted"] == 1
    assert p["invitationExpired"] == 1
    assert p["invitationRevoked"] == 1
    assert p["waiversSigned"] == 0
    assert p["emergencyContacts"] == 2
    assert p["idPhotos"] == 1
    assert p["checkedIn"] == 1
    assert p["missingDetails"] == 4
    assert p["totalAmountInr"] == 6000
    assert p["paidAmountInr"] == 2500
    assert p["balanceDueInr"] == 3500


@pytest.mark.asyncio
async def test_roster_edits_respect_pending_invitations(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _trip, batch = await _seed_trip_and_batch(db_session, total_seats=10, price_inr=2000)
    ops = await _auth_headers(db_session, role_slug=AdminRoleSlug.OPERATIONS_MANAGER)
    booking = await _create_offline_booking(
        client,
        ops,
        batch.id,
        seat_count=5,
        travelers=[
            {"fullName": "Traveller One"},
            {"fullName": "Traveller Two"},
            {"fullName": "Traveller Three"},
            {"fullName": "Traveller Four"},
        ],
    )
    booking_id = booking["id"]
    ref = booking["publicReference"]
    share_token = booking["passAccessToken"]
    existing_ids = [t["id"] for t in booking["travelers"]]

    created = await client.post(
        f"/api/admin/bookings/{booking_id}/invitations",
        headers=ops,
        json={"count": 1, "expiresInDays": 7},
    )
    assert created.status_code == 201, created.text
    token = created.json()["items"][0]["urlToken"]

    # Admin roster PATCH adding a 5th row is rejected while 1 invite is pending.
    admin_patch = await client.patch(
        f"/api/admin/bookings/{booking_id}/roster",
        headers=ops,
        json={
            "travelers": [
                *[{"id": tid, "fullName": f"Traveller {i}"} for i, tid in enumerate(existing_ids)],
                {"fullName": "Sneaky Fifth"},
            ]
        },
    )
    assert admin_patch.status_code == 409, admin_patch.text
    assert "4 named and 1 waiting on invitation links" in admin_patch.text

    # Customer roster PUT adding a row is rejected as well.
    cust_put = await client.put(
        f"/api/public/bookings/{ref}/roster",
        headers={"X-Booking-Token": share_token},
        json={
            "travelers": [
                *[
                    {"travelerId": tid, "fullName": f"Traveller {i}"}
                    for i, tid in enumerate(existing_ids)
                ],
                {"fullName": "Sneaky Fifth"},
            ]
        },
    )
    assert cust_put.status_code == 409, cust_put.text
    assert "4 named and 1 waiting on invitation links" in cust_put.text

    # The pending invitation can still be completed to fill 5/5 seats.
    done = await client.post(
        "/api/public/invitations/complete",
        json={"token": token, "fullName": "Invited Fifth"},
    )
    assert done.status_code == 200, done.text
    assert done.json()["completed"] is True

    prog = await client.get(f"/api/admin/bookings/{booking_id}/group-progress", headers=ops)
    assert prog.status_code == 200
    assert prog.json()["named"] == 5
    assert prog.json()["invitationPending"] == 0


@pytest.mark.asyncio
async def test_partial_and_full_cancellation_revoke_pending_invitations(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _trip, batch = await _seed_trip_and_batch(db_session, total_seats=12, price_inr=2000)
    ops = await _auth_headers(db_session, role_slug=AdminRoleSlug.OPERATIONS_MANAGER)
    booking = await _create_offline_booking(
        client,
        ops,
        batch.id,
        seat_count=10,
        travelers=[{"fullName": f"Named {i}"} for i in range(4)],
        amount_paid_inr=20000,
    )
    booking_id = uuid.UUID(booking["id"])
    traveler_ids = [t["id"] for t in booking["travelers"]]

    created = await client.post(
        f"/api/admin/bookings/{booking_id}/invitations",
        headers=ops,
        json={"count": 6, "expiresInDays": 7, "labels": [f"P{i}" for i in range(6)]},
    )
    assert created.status_code == 201, created.text
    items = created.json()["items"]

    # Give distinct created_at timestamps so "newest 2" is deterministic on SQLite.
    base_time = datetime.now(UTC) - timedelta(minutes=10)
    for idx, item in enumerate(items):
        row = await db_session.get(TravelerInvitation, uuid.UUID(item["id"]))
        assert row is not None
        row.created_at = base_time + timedelta(seconds=idx)
    await db_session.commit()

    # Partial cancellation of 2 unnamed seats: 8 seats left, 4 named -> 4 pending allowed.
    partial = await _cancel(
        client,
        booking_id,
        ops,
        {"unnamedSeats": 2, "chargeInr": 0},
        key="cancel-partial-invites",
    )
    assert partial.status_code == 200, partial.text

    listing = (
        await client.get(f"/api/admin/bookings/{booking_id}/invitations", headers=ops)
    ).json()
    by_label = {item["label"]: item["status"] for item in listing}
    assert by_label["P4"] == "REVOKED"
    assert by_label["P5"] == "REVOKED"
    assert all(by_label[f"P{i}"] == "PENDING" for i in range(4))

    # Full cancellation of remaining 8 seats (4 named + 4 unnamed) revokes all remaining pending.
    full = await _cancel(
        client,
        booking_id,
        ops,
        {"travelerIds": traveler_ids, "unnamedSeats": 4, "chargeInr": 0},
        key="cancel-full-invites",
    )
    assert full.status_code == 200, full.text

    listing_after = (
        await client.get(f"/api/admin/bookings/{booking_id}/invitations", headers=ops)
    ).json()
    assert all(item["status"] == "REVOKED" for item in listing_after)


@pytest.mark.asyncio
async def test_completed_invitation_with_cancelled_traveler_returns_410(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _trip, batch = await _seed_trip_and_batch(db_session, total_seats=10, price_inr=2000)
    ops = await _auth_headers(db_session, role_slug=AdminRoleSlug.OPERATIONS_MANAGER)
    booking = await _create_offline_booking(client, ops, batch.id, seat_count=3, travelers=[])
    booking_id = uuid.UUID(booking["id"])

    created = await client.post(
        f"/api/admin/bookings/{booking_id}/invitations",
        headers=ops,
        json={"count": 1, "expiresInDays": 7},
    )
    assert created.status_code == 201, created.text
    token = created.json()["items"][0]["urlToken"]

    done = await client.post(
        "/api/public/invitations/complete",
        json={"token": token, "fullName": "Removed Person"},
    )
    assert done.status_code == 200, done.text

    traveler = await db_session.scalar(
        select(Traveler).where(
            Traveler.booking_id == booking_id, Traveler.full_name == "Removed Person"
        )
    )
    assert traveler is not None
    traveler.cancelled_at = datetime.now(UTC)
    await db_session.commit()

    retry = await client.post(
        "/api/public/invitations/complete",
        json={"token": token, "fullName": "Should Not Recreate"},
    )
    assert retry.status_code == 410, retry.text
    assert retry.json()["error"]["code"] == "invitation_unavailable"
    assert (
        retry.json()["error"]["message"]
        == "Your details were removed from this group. Ask your coordinator for a new link."
    )

    travelers = (
        await db_session.scalars(select(Traveler).where(Traveler.booking_id == booking_id))
    ).all()
    # The lead's own row plus the removed participant; no replacement row was created.
    assert len(travelers) == 2
    assert "Should Not Recreate" not in {t.full_name for t in travelers}


@pytest.mark.asyncio
async def test_expired_booking_returns_410_on_resolve(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _trip, batch = await _seed_trip_and_batch(db_session, total_seats=10, price_inr=2000)
    ops = await _auth_headers(db_session, role_slug=AdminRoleSlug.OPERATIONS_MANAGER)
    booking = await _create_offline_booking(client, ops, batch.id, seat_count=2, travelers=[])
    booking_id = uuid.UUID(booking["id"])

    created = await client.post(
        f"/api/admin/bookings/{booking_id}/invitations",
        headers=ops,
        json={"count": 1, "expiresInDays": 7},
    )
    assert created.status_code == 201, created.text
    token = created.json()["items"][0]["urlToken"]

    row = await db_session.get(Booking, booking_id)
    assert row is not None
    row.status = BookingStatus.EXPIRED.value
    await db_session.commit()

    resp = await client.post("/api/public/invitations/resolve", json={"token": token})
    assert resp.status_code == 410, resp.text
    assert resp.json()["error"]["code"] == "invitation_unavailable"


@pytest.mark.asyncio
async def test_participant_privacy_masked_phone_and_medical_notes_clear(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _trip, batch = await _seed_trip_and_batch(db_session, total_seats=10, price_inr=2000)
    ops = await _auth_headers(db_session, role_slug=AdminRoleSlug.OPERATIONS_MANAGER)
    booking = await _create_offline_booking(client, ops, batch.id, seat_count=2, travelers=[])
    booking_id = uuid.UUID(booking["id"])

    created = await client.post(
        f"/api/admin/bookings/{booking_id}/invitations",
        headers=ops,
        json={"count": 1, "expiresInDays": 7},
    )
    assert created.status_code == 201, created.text
    token = created.json()["items"][0]["urlToken"]

    first = await client.post(
        "/api/public/invitations/complete",
        json={
            "token": token,
            "fullName": "Privacy Tester",
            "phone": "9845012345",
            "emergencyContactPhone": "9845098765",
            "medicalNotes": "Severe peanut allergy",
        },
    )
    assert first.status_code == 200, first.text
    assert "Severe peanut allergy" not in first.text
    assert first.json()["myDetails"]["hasMedicalNotes"] is True
    assert "medicalNotes" not in first.json()["myDetails"]
    masked_phone = first.json()["myDetails"]["phone"]
    masked_ec_phone = first.json()["myDetails"]["emergencyContactPhone"]

    # Resolve also hides medical notes text and returns hasMedicalNotes=True.
    resolved = await client.post("/api/public/invitations/resolve", json={"token": token})
    assert resolved.status_code == 200, resolved.text
    assert "Severe peanut allergy" not in resolved.text
    assert resolved.json()["myDetails"]["hasMedicalNotes"] is True

    # Resubmitting with null phone/EC phone and omitted medical notes keeps stored values.
    keep_null = await client.post(
        "/api/public/invitations/complete",
        json={
            "token": token,
            "fullName": "Privacy Tester",
            "phone": None,
            "emergencyContactPhone": None,
        },
    )
    assert keep_null.status_code == 200, keep_null.text
    assert keep_null.json()["myDetails"]["hasMedicalNotes"] is True
    traveler = await db_session.scalar(
        select(Traveler).where(
            Traveler.booking_id == booking_id, Traveler.full_name == "Privacy Tester"
        )
    )
    assert traveler is not None
    await db_session.refresh(traveler)
    assert traveler.phone == "+919845012345"
    assert traveler.emergency_contact_phone == "+919845098765"
    assert traveler.medical_notes == "Severe peanut allergy"

    # Resubmitting with masked phone keeps stored phone; "" medicalNotes clears it.
    keep_masked = await client.post(
        "/api/public/invitations/complete",
        json={
            "token": token,
            "fullName": "Privacy Tester",
            "phone": masked_phone,
            "emergencyContactPhone": masked_ec_phone,
            "medicalNotes": "",
        },
    )
    assert keep_masked.status_code == 200, keep_masked.text
    assert keep_masked.json()["myDetails"]["hasMedicalNotes"] is False
    await db_session.refresh(traveler)
    assert traveler.phone == "+919845012345"
    assert traveler.emergency_contact_phone == "+919845098765"
    assert traveler.medical_notes is None

    # A mismatched masked phone is rejected with 422.
    bad_masked = await client.post(
        "/api/public/invitations/complete",
        json={
            "token": token,
            "fullName": "Privacy Tester",
            "phone": "•••••••••9999",
        },
    )
    assert bad_masked.status_code == 422, bad_masked.text
