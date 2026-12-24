"""Stale roster save protection: every roster writer bumps the revision, old saves get 409."""

import uuid

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import AdminRoleSlug, Traveler, TravelerInvitation
from tests.test_offline_bookings_and_exports import _seed_trip_and_batch
from tests.test_promo_codes import _auth_headers
from tests.test_traveler_invitations import _create_offline_booking


async def _group(client: AsyncClient, db_session: AsyncSession) -> tuple[dict, dict]:
    _trip, batch = await _seed_trip_and_batch(db_session, total_seats=10, price_inr=2000)
    ops = await _auth_headers(db_session, role_slug=AdminRoleSlug.OPERATIONS_MANAGER)
    booking = await _create_offline_booking(
        client,
        ops,
        batch.id,
        seat_count=4,
        travelers=[{"fullName": "Traveller One"}, {"fullName": "Traveller Two"}],
    )
    return booking, ops


def _admin_rows(booking: dict, name: str) -> list[dict]:
    rows = [{"id": t["id"], "fullName": t["fullName"]} for t in booking["travelers"]]
    rows[-1]["fullName"] = name
    return rows


@pytest.mark.asyncio
async def test_admin_roster_stale_save_is_refused(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    booking, ops = await _group(client, db_session)
    url = f"/api/admin/bookings/{booking['id']}/roster"
    assert booking["rosterRevision"] == 0

    first = await client.patch(
        url,
        headers=ops,
        json={"travelers": _admin_rows(booking, "Edited By Ops A"), "expectedRosterRevision": 0},
    )
    assert first.status_code == 200, first.text
    assert first.json()["rosterRevision"] == 1

    # A second editor who loaded revision 0 must not overwrite the first save.
    stale = await client.patch(
        url,
        headers=ops,
        json={"travelers": _admin_rows(booking, "Edited By Ops B"), "expectedRosterRevision": 0},
    )
    assert stale.status_code == 409, stale.text
    assert stale.json()["error"]["code"] == "roster_stale"

    names = {t["fullName"] for t in first.json()["travelers"]}
    assert "Edited By Ops A" in names

    # Reloaded editors save normally; clients that send no revision keep working.
    fresh = await client.patch(
        url,
        headers=ops,
        json={"travelers": _admin_rows(booking, "Edited By Ops B"), "expectedRosterRevision": 1},
    )
    assert fresh.status_code == 200, fresh.text
    legacy = await client.patch(
        url, headers=ops, json={"travelers": _admin_rows(booking, "No Revision Sent")}
    )
    assert legacy.status_code == 200, legacy.text
    assert legacy.json()["rosterRevision"] == 3


@pytest.mark.asyncio
async def test_customer_roster_and_safety_profile_respect_revision(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    booking, ops = await _group(client, db_session)
    ref = booking["publicReference"]
    share = {"X-Booking-Token": booking["passAccessToken"]}
    ids = [t["id"] for t in booking["travelers"]]
    rows = [{"travelerId": tid, "fullName": f"Customer Name {i}"} for i, tid in enumerate(ids)]

    # Staff save first, then the customer's tab (still on revision 0) tries to save.
    staff = await client.patch(
        f"/api/admin/bookings/{booking['id']}/roster",
        headers=ops,
        json={"travelers": _admin_rows(booking, "Staff Fix"), "expectedRosterRevision": 0},
    )
    assert staff.status_code == 200, staff.text

    stale = await client.put(
        f"/api/public/bookings/{ref}/roster",
        headers=share,
        json={"travelers": rows, "expectedRosterRevision": 0},
    )
    assert stale.status_code == 409, stale.text
    assert stale.json()["error"]["code"] == "roster_stale"

    ok = await client.put(
        f"/api/public/bookings/{ref}/roster",
        headers=share,
        json={"travelers": rows, "expectedRosterRevision": 1},
    )
    assert ok.status_code == 200, ok.text
    assert ok.json()["rosterRevision"] == 2


@pytest.mark.asyncio
async def test_invitation_completion_and_permit_toggle_bump_revision(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    booking, ops = await _group(client, db_session)
    booking_id = booking["id"]
    url = f"/api/admin/bookings/{booking_id}/roster"

    created = await client.post(
        f"/api/admin/bookings/{booking_id}/invitations",
        headers=ops,
        json={"count": 1, "expiresInDays": 7},
    )
    assert created.status_code == 201, created.text
    token = created.json()["items"][0]["urlToken"]
    joined = await client.post(
        "/api/public/invitations/complete",
        json={
            "token": token,
            "fullName": "Invited Friend",
            "dob": "1999-04-12",
            "gender": "Female",
            "phone": "9845012345",
            "emergencyContactName": "Amma",
            "emergencyContactPhone": "9845098765",
            "emergencyContactRelationship": "Mother",
        },
    )
    assert joined.status_code == 200, joined.text

    # The editor opened before the participant joined: their save is stale.
    stale = await client.patch(
        url,
        headers=ops,
        json={"travelers": _admin_rows(booking, "Late Edit"), "expectedRosterRevision": 0},
    )
    assert stale.status_code == 409, stale.text

    permit = await client.patch(
        f"/api/admin/bookings/{booking_id}/forest-permit",
        headers=ops,
        json={"forestPermitTaken": True},
    )
    assert permit.status_code == 200, permit.text
    assert permit.json()["rosterRevision"] == 2

    still_stale = await client.patch(
        url,
        headers=ops,
        json={"travelers": _admin_rows(booking, "Late Edit"), "expectedRosterRevision": 1},
    )
    assert still_stale.status_code == 409, still_stale.text


def _safety(expected: int | None) -> dict:
    body: dict = {
        "emergencyContactName": "Suresh Krishnan",
        "emergencyContactPhone": "+919845009999",
        "emergencyContactRelationship": "Brother",
        "travelers": [],
    }
    if expected is not None:
        body["expectedRosterRevision"] = expected
    return body


@pytest.mark.asyncio
async def test_emergency_contacts_make_an_open_safety_form_stale(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    booking, _ops = await _group(client, db_session)
    ref = booking["publicReference"]
    share = {"X-Booking-Token": booking["passAccessToken"]}
    lead_id = booking["travelers"][0]["id"]

    contacts = await client.put(
        f"/api/public/bookings/{ref}/emergency-contacts",
        headers=share,
        json={
            "contacts": [
                {
                    "travelerId": lead_id,
                    "name": "New Contact",
                    "phone": "+919845011111",
                    "relationship": "Sister",
                }
            ]
        },
    )
    assert contacts.status_code == 200, contacts.text
    assert contacts.json()["rosterRevision"] == 1

    # An empty traveller list still rewrites the lead's contact, so it is checked too.
    stale = await client.put(
        f"/api/public/bookings/{ref}/safety-profile", headers=share, json=_safety(0)
    )
    assert stale.status_code == 409, stale.text
    assert stale.json()["error"]["code"] == "roster_stale"
    fresh = await client.put(
        f"/api/public/bookings/{ref}/safety-profile", headers=share, json=_safety(1)
    )
    assert fresh.status_code == 200, fresh.text


@pytest.mark.asyncio
async def test_invitation_cannot_edit_a_traveller_moved_to_another_booking(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    booking, ops = await _group(client, db_session)
    other = await _create_offline_booking(
        client,
        ops,
        uuid.UUID(booking["batchId"]),
        seat_count=1,
        lead_phone="+919800003344",
        lead_email="other@example.com",
    )
    created = await client.post(
        f"/api/admin/bookings/{booking['id']}/invitations",
        headers=ops,
        json={"count": 1, "expiresInDays": 7},
    )
    token = created.json()["items"][0]["urlToken"]
    details = {
        "token": token,
        "fullName": "Invited Friend",
        "dob": "1999-04-12",
        "gender": "Female",
        "phone": "9845012345",
        "emergencyContactName": "Amma",
        "emergencyContactPhone": "9845098765",
        "emergencyContactRelationship": "Mother",
    }
    first = await client.post("/api/public/invitations/complete", json=details)
    assert first.status_code == 200, first.text

    invitation = (
        await db_session.execute(
            select(TravelerInvitation).where(
                TravelerInvitation.booking_id == uuid.UUID(booking["id"])
            )
        )
    ).scalar_one()
    traveler = await db_session.get(Traveler, invitation.traveler_id)
    assert traveler is not None
    traveler.booking_id = uuid.UUID(other["id"])  # as a split move does
    await db_session.commit()

    again = await client.post(
        "/api/public/invitations/complete", json={**details, "fullName": "Hijacked Name"}
    )
    assert again.status_code == 410, again.text
    await db_session.refresh(traveler)
    assert traveler.full_name == "Invited Friend"
