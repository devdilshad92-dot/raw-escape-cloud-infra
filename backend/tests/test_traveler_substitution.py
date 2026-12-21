"""Participant substitution: a new person takes a seat; the old person's records stay theirs."""

import uuid
from datetime import UTC, datetime, timedelta

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import (
    AdminRoleSlug,
    Batch,
    BookingShare,
    Payment,
    Traveler,
    TravelerInvitation,
    TravelerSubstitution,
)
from app.services.split_payments import _hash_token
from tests.test_offline_bookings_and_exports import _seed_trip_and_batch
from tests.test_permit_id_photos import presigner  # noqa: F401  (fixture)
from tests.test_promo_codes import _auth_headers
from tests.test_traveler_invitations import _create_offline_booking


async def _setup(client: AsyncClient, db_session: AsyncSession) -> tuple[dict, dict, Batch]:
    _trip, batch = await _seed_trip_and_batch(db_session, total_seats=10, price_inr=2000)
    ops = await _auth_headers(db_session, role_slug=AdminRoleSlug.OPERATIONS_MANAGER)
    booking = await _create_offline_booking(
        client,
        ops,
        batch.id,
        seat_count=3,
        travelers=[
            {"fullName": "Lead Person", "phone": "+919800001122"},
            {"fullName": "Old Friend", "phone": "+919811112222"},
        ],
    )
    return booking, ops, batch


def _url(booking: dict, traveler_id: str) -> str:
    return f"/api/admin/bookings/{booking['id']}/travelers/{traveler_id}/substitute"


def _body(revision: int, name: str = "New Friend") -> dict:
    return {
        "fullName": name,
        "phone": "9845012345",
        "reason": "Original traveller fell ill",
        "expectedRosterRevision": revision,
    }


@pytest.mark.asyncio
async def test_substitution_retires_old_row_and_starts_the_new_person_clean(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    booking, ops, _batch = await _setup(client, db_session)
    old_id = booking["travelers"][1]["id"]
    old = await db_session.get(Traveler, uuid.UUID(old_id))
    assert old is not None
    old.id_proof_type = "Aadhaar"
    old.id_proof_number = "123412341234"
    old.waiver_signed_at = datetime.now(UTC)
    old.waiver_signed_name = "Old Friend"
    old.medical_notes = "Asthma"
    old.forest_permit_taken = True
    old.id_photo_object_key = "private/id-photos/old.jpg"
    await db_session.commit()

    res = await client.post(_url(booking, old_id), headers=ops, json=_body(0))
    assert res.status_code == 200, res.text
    assert res.headers.get("cache-control") == "no-store"
    body = res.json()
    assert body["rosterRevision"] == 1
    names = [t["fullName"] for t in body["travelers"]]
    assert names == ["Lead Person", "New Friend"]
    assert body["seatCount"] == 3
    assert "123412341234" not in res.text
    assert "Asthma" not in res.text

    db_session.expire_all()
    retired = await db_session.get(Traveler, uuid.UUID(old_id))
    assert retired is not None
    assert retired.cancelled_at is not None
    assert retired.cancellation_id is None  # not a refundable cancellation
    assert retired.waiver_signed_at is not None  # the old person's signature stays theirs
    new = await db_session.get(Traveler, retired.replaced_by_id)
    assert new is not None
    assert new.full_name == "New Friend"
    assert new.position == retired.position
    assert new.waiver_signed_at is None
    assert new.id_proof_number is None
    assert new.id_photo_object_key is None
    assert new.medical_notes is None
    assert new.forest_permit_taken is False

    record = (
        await db_session.execute(
            select(TravelerSubstitution).where(
                TravelerSubstitution.booking_id == uuid.UUID(booking["id"])
            )
        )
    ).scalar_one()
    assert (record.old_name, record.new_name) == ("Old Friend", "New Friend")

    history = await client.get(f"/api/admin/bookings/{booking['id']}/substitutions", headers=ops)
    assert history.status_code == 200, history.text
    assert history.json()[0]["oldName"] == "Old Friend"


@pytest.mark.asyncio
async def test_substitution_is_refused_when_stale_late_checked_in_or_forbidden(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    booking, ops, batch = await _setup(client, db_session)
    lead_id, old_id = (t["id"] for t in booking["travelers"])

    # A double submit meets the bumped revision instead of swapping twice.
    first = await client.post(_url(booking, old_id), headers=ops, json=_body(0))
    assert first.status_code == 200, first.text
    replay = await client.post(_url(booking, old_id), headers=ops, json=_body(0))
    assert replay.status_code == 409
    assert replay.json()["error"]["code"] == "roster_stale"

    # The retired row can no longer be swapped.
    gone = await client.post(_url(booking, old_id), headers=ops, json=_body(1))
    assert gone.status_code == 404

    missing_revision = await client.post(
        _url(booking, lead_id), headers=ops, json={**_body(1), "expectedRosterRevision": None}
    )
    assert missing_revision.status_code == 422

    finance = await _auth_headers(db_session, role_slug=AdminRoleSlug.FINANCE_MANAGER)
    forbidden = await client.post(_url(booking, lead_id), headers=finance, json=_body(1))
    assert forbidden.status_code == 403

    lead = await db_session.get(Traveler, uuid.UUID(lead_id))
    assert lead is not None
    lead.checked_in_at = datetime.now(UTC)
    await db_session.commit()
    checked_in = await client.post(_url(booking, lead_id), headers=ops, json=_body(1))
    assert checked_in.status_code == 409

    lead.checked_in_at = None
    db_batch = await db_session.get(Batch, batch.id)
    assert db_batch is not None
    db_batch.start_date = (datetime.now(UTC) + timedelta(hours=12)).date()
    await db_session.commit()
    too_late = await client.post(_url(booking, lead_id), headers=ops, json=_body(1))
    assert too_late.status_code == 409
    assert "too close to departure" in too_late.json()["error"]["message"]


@pytest.mark.asyncio
async def test_substitution_revokes_old_links_and_moves_the_split_share(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    booking, ops, _batch = await _setup(client, db_session)
    old_id = booking["travelers"][1]["id"]
    booking_uuid = uuid.UUID(booking["id"])

    invitation = TravelerInvitation(
        booking_id=booking_uuid,
        traveler_id=uuid.UUID(old_id),
        token_hash="a" * 64,
        created_via="STAFF",
        expires_at=datetime.now(UTC) + timedelta(days=7),
        completed_at=datetime.now(UTC),
    )
    share = BookingShare(
        booking_id=booking_uuid,
        traveler_id=uuid.UUID(old_id),
        label="Old Friend",
        seat_number=2,
        split_round=1,
        amount_inr=1000,
        status="ACTIVE",
        pay_token_hash=_hash_token("old-share-token-0123456789abcdef"),
        pay_token_expires_at=datetime.now(UTC) + timedelta(days=7),
    )
    db_session.add_all([invitation, share])
    await db_session.commit()
    invitation_id, share_id = invitation.id, share.id

    res = await client.post(_url(booking, old_id), headers=ops, json=_body(0))
    assert res.status_code == 200, res.text

    db_session.expire_all()
    inv = await db_session.get(TravelerInvitation, invitation_id)
    moved = await db_session.get(BookingShare, share_id)
    retired = await db_session.get(Traveler, uuid.UUID(old_id))
    assert inv is not None and inv.revoked_at is not None
    assert moved is not None and retired is not None
    assert moved.traveler_id == retired.replaced_by_id
    assert moved.label == "New Friend"
    assert moved.pay_token_hash is None

    # The old person's pay link cannot reach the seat any more.
    resolved = await client.post(
        "/api/public/share-payments/resolve", json={"token": "old-share-token-0123456789abcdef"}
    )
    assert resolved.status_code in {404, 410}


@pytest.mark.asyncio
@pytest.mark.usefixtures("presigner")
async def test_open_share_checkout_blocks_the_swap_and_old_id_photo_is_hidden(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    booking, ops, _batch = await _setup(client, db_session)
    old_id = booking["travelers"][1]["id"]
    booking_uuid = uuid.UUID(booking["id"])
    share = BookingShare(
        booking_id=booking_uuid,
        traveler_id=uuid.UUID(old_id),
        label="Old Friend",
        seat_number=2,
        split_round=1,
        amount_inr=1000,
        status="ACTIVE",
    )
    db_session.add(share)
    await db_session.flush()
    order = Payment(
        booking_id=booking_uuid,
        provider_order_id=f"order_{uuid.uuid4().hex[:12]}",
        amount_paise=100000,
        status="CREATED",
        share_id=share.id,
    )
    db_session.add(order)
    old = await db_session.get(Traveler, uuid.UUID(old_id))
    assert old is not None
    old.id_photo_object_key = "permits/old-person.jpg"
    await db_session.commit()

    blocked = await client.post(_url(booking, old_id), headers=ops, json=_body(0))
    assert blocked.status_code == 409
    assert "in progress" in blocked.json()["error"]["message"]

    # An order abandoned long ago no longer blocks the swap.
    order.created_at = datetime.now(UTC) - timedelta(hours=2)
    await db_session.commit()
    swapped = await client.post(_url(booking, old_id), headers=ops, json=_body(0))
    assert swapped.status_code == 200, swapped.text

    photo = await client.get(
        f"/api/admin/bookings/{booking['id']}/travelers/{old_id}/id-photo-url", headers=ops
    )
    assert photo.status_code == 404
