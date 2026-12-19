"""Waiver versions, signing by travellers and guardians, and what the departure sees."""

import uuid
from datetime import timedelta
from typing import Any

import pytest
from httpx import AsyncClient
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.clock import today_ist
from app.models import (
    AdminRoleSlug,
    AdminUser,
    AuditLog,
    Batch,
    Booking,
    Traveler,
    WaiverSignature,
    WaiverVersion,
)
from app.services.waivers import waiver_html
from tests.test_departures import _seed_confirmed_booking
from tests.test_offline_bookings_and_exports import _seed_trip_and_batch
from tests.test_promo_codes import _auth_headers

ADMIN = "/api/admin/waivers"
TEXT = {
    "title": "Trek waiver",
    "body": "Trekking has risks. " * 10 + "\n\n<b>Follow your leader.</b>",
    "guardianStatement": "I am this child's parent or guardian and I agree for them.",
}
DRAWN = {"signatureKind": "DRAWN", "strokes": [[x for i in range(12) for x in (i * 50, i * 9)]]}


async def _publish(client: AsyncClient, headers: dict[str, str], **text: str) -> str:
    draft = await client.post(ADMIN, headers=headers, json={**TEXT, **text})
    assert draft.status_code == 201, draft.text
    res = await client.post(f"{ADMIN}/{draft.json()['id']}/publish", headers=headers)
    assert res.status_code == 200, res.text
    return str(res.json()["id"])


async def _group(db: AsyncSession, *, days: int = 10) -> tuple[Batch, Booking, dict[str, str]]:
    _trip, batch = await _seed_trip_and_batch(db, total_seats=10)
    batch.start_date = today_ist() + timedelta(days=days)
    batch.end_date = batch.start_date + timedelta(days=1)
    booking = await _seed_confirmed_booking(
        db,
        batch,
        seat_count=3,
        travelers=[
            {"full_name": "Asha Nair", "age": 30, "position": 0},
            {"full_name": "Dev Nair", "age": 12, "position": 1},
            {"full_name": "Ravi Raj", "position": 2},
        ],
    )
    booking.pass_access_token = "pass-token-for-tests"
    await db.commit()
    rows = await db.execute(
        select(Traveler.full_name, Traveler.id).where(Traveler.booking_id == booking.id)
    )
    return batch, booking, {name: str(t_id) for name, t_id in rows.all()}


def _url(booking: Booking, tail: str, token: str = "pass-token-for-tests") -> str:
    return f"/api/public/bookings/{booking.public_reference}/{tail}?token={token}"


def _sign(waiver_id: str, name: str, **extra: Any) -> dict[str, Any]:
    return {"waiverId": waiver_id, "agreed": True, "signerName": name, **DRAWN, **extra}


@pytest.mark.asyncio
async def test_versions_are_super_admin_only_and_never_edited(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    sup = await _auth_headers(db_session, role_slug=AdminRoleSlug.SUPER_ADMIN)
    ops = await _auth_headers(db_session, role_slug=AdminRoleSlug.OPERATIONS_MANAGER)
    fin = await _auth_headers(db_session, role_slug=AdminRoleSlug.FINANCE_MANAGER)
    assert (await client.post(ADMIN, headers=ops, json=TEXT)).status_code == 403
    assert (await client.get(ADMIN, headers=fin)).status_code == 403
    assert (await client.post(ADMIN, headers=sup, json={**TEXT, "body": "x"})).status_code == 422

    first = await _publish(client, sup)
    assert (await client.put(f"{ADMIN}/{first}", headers=sup, json=TEXT)).status_code == 409
    assert (await client.delete(f"{ADMIN}/{first}", headers=sup)).status_code == 409
    assert (await client.post(f"{ADMIN}/{first}/publish", headers=sup)).status_code == 409
    second = await _publish(client, sup, title="Trek waiver 2")
    by_id = {w["id"]: w for w in (await client.get(ADMIN, headers=ops)).json()}
    assert (by_id[first]["status"], by_id[first]["version"]) == ("RETIRED", 1)
    assert (by_id[second]["status"], by_id[second]["version"]) == ("PUBLISHED", 2)
    res = await client.post(f"{ADMIN}/{second}/retire", headers=sup)
    assert res.json()["status"] == "RETIRED"


@pytest.mark.asyncio
async def test_each_traveller_signs_for_themselves_and_a_guardian_for_a_child(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    sup = await _auth_headers(db_session, role_slug=AdminRoleSlug.SUPER_ADMIN)
    _batch, booking, ids = await _group(db_session)
    nothing = (await client.get(_url(booking, "waivers"))).json()
    assert (nothing["waiver"], nothing["canSign"]) == (None, False)
    waiver = await _publish(client, sup)
    for bad in (_url(booking, "waivers", token="wrong"), _url(booking, "waivers").split("?")[0]):
        assert (await client.get(bad)).status_code == 404

    async def sign(name: str, body: dict[str, Any]) -> Any:
        return await client.post(_url(booking, f"travelers/{ids[name]}/waiver"), json=body)

    # Someone else cannot sign for an adult, and the box and the drawing must be real.
    assert (await sign("Asha Nair", _sign(waiver, "Ravi Raj"))).status_code == 422
    assert (await sign("Asha Nair", _sign(waiver, "Asha Nair", agreed=False))).status_code == 422
    for strokes in ([], [[1, 2]], [[1, 2, 3]], [[5000, 10] * 10]):
        body = _sign(waiver, "Asha Nair", strokes=strokes)
        assert (await sign("Asha Nair", body)).status_code == 422, strokes
    assert (await sign("Asha Nair", _sign(str(uuid.uuid4()), "Asha Nair"))).status_code == 409

    done = await sign("Asha Nair", _sign(waiver, " asha  nair "))
    assert done.status_code == 200, done.text
    assert (await sign("Asha Nair", _sign(waiver, "Asha Nair"))).status_code == 409

    # A 12-year-old needs a guardian, with a relationship, a phone and their own name.
    guardian = {"guardianRelationship": "Mother", "guardianPhone": "+919800000001"}
    res = await sign("Dev Nair", _sign(waiver, "Dev Nair"))
    assert res.json()["error"]["code"] == "guardian_required"
    res = await sign("Dev Nair", _sign(waiver, "Dev Nair", **guardian))
    assert res.json()["error"]["code"] == "guardian_required"
    res = await sign("Dev Nair", _sign(waiver, "Asha Nair", **guardian))
    assert res.status_code == 200, res.text

    # Nobody knows Ravi's age, so it is asked for, and it decides who signs.
    typed = {"signatureKind": "TYPED", "strokes": []}
    res = await sign("Ravi Raj", _sign(waiver, "Ravi Raj", **typed))
    assert res.json()["error"]["code"] == "date_of_birth_required"
    child = str(today_ist() - timedelta(days=365 * 15))
    res = await sign("Ravi Raj", _sign(waiver, "Ravi Raj", dateOfBirth=child, **typed))
    assert res.json()["error"]["code"] == "guardian_required"
    res = await sign("Ravi Raj", _sign(waiver, "Ravi Raj", dateOfBirth="1990-05-01", **typed))
    assert res.status_code == 200, res.text
    assert all(t["signed"] for t in res.json()["travelers"])

    rows = {s.traveler_name: s for s in await db_session.scalars(select(WaiverSignature))}
    assert (rows["Dev Nair"].is_minor, rows["Dev Nair"].signer_name) == (True, "Asha Nair")
    assert rows["Asha Nair"].is_minor is False
    logs = list(
        await db_session.scalars(select(AuditLog).where(AuditLog.action == "waiver.signed"))
    )
    assert len(logs) == 3 and "Asha" not in str([log.details for log in logs])

    # The signed copy shows the exact text, escaped, and belongs to the booking holder.
    version = await db_session.get(WaiverVersion, uuid.UUID(waiver))
    assert version is not None
    page = waiver_html(rows["Dev Nair"], version, collected_by=False)
    assert "&lt;b&gt;Follow your leader.&lt;/b&gt;" in page
    assert "Mother" in page and "<polyline" in page and TEXT["guardianStatement"][-20:] in page
    pdf = await client.get(_url(booking, f"travelers/{ids['Dev Nair']}/waiver.pdf"))
    assert pdf.status_code == 200 and pdf.content.startswith(b"%PDF")
    stranger = _url(booking, f"travelers/{ids['Dev Nair']}/waiver.pdf", token="wrong")
    assert (await client.get(stranger)).status_code == 404


@pytest.mark.asyncio
async def test_changing_who_travels_needs_a_new_signature(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    sup = await _auth_headers(db_session, role_slug=AdminRoleSlug.SUPER_ADMIN)
    _batch, booking, ids = await _group(db_session)
    waiver = await _publish(client, sup)
    url = _url(booking, f"travelers/{ids['Asha Nair']}/waiver")
    assert (await client.post(url, json=_sign(waiver, "Asha Nair"))).status_code == 200

    async def first() -> dict[str, Any]:
        body = (await client.get(_url(booking, "waivers"))).json()
        return next(t for t in body["travelers"] if t["travelerId"] == ids["Asha Nair"])

    # A newer version does not undo what was already signed.
    waiver = await _publish(client, sup, title="Trek waiver 2")
    assert (await first())["signed"] is True
    traveler = await db_session.get(Traveler, uuid.UUID(ids["Asha Nair"]))
    assert traveler is not None
    traveler.full_name = "Someone Else"
    await db_session.commit()
    assert (await first())["needsNewSignature"] is True
    assert (await client.post(url, json=_sign(waiver, "Someone Else"))).status_code == 200
    assert (await first())["signed"] is True
    # Both signatures are kept.
    assert await db_session.scalar(select(func.count()).select_from(WaiverSignature)) == 2


@pytest.mark.asyncio
async def test_departure_readiness_and_signing_on_the_leaders_phone(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    sup = await _auth_headers(db_session, role_slug=AdminRoleSlug.SUPER_ADMIN)
    leader = await _auth_headers(db_session, role_slug=AdminRoleSlug.TREK_LEADER)
    # The trek started yesterday: customers are too late, staff are not.
    batch, booking, ids = await _group(db_session, days=-1)
    detail_url = f"/api/admin/departures/{batch.id}"

    async def check() -> dict[str, Any] | None:
        body = (await client.get(detail_url, headers=sup)).json()
        return next((c for c in body["checks"] if c["key"] == "waivers_signed"), None)

    assert await check() is None  # switched off until a waiver is published
    waiver = await _publish(client, sup)
    state = await check()
    assert state is not None and state["mandatory"] and not state["done"]
    assert state["detail"] == "3 of 3 traveller(s) have not signed"

    body = _sign(waiver, "Asha Nair")
    late = await client.post(_url(booking, f"travelers/{ids['Asha Nair']}/waiver"), json=body)
    assert late.status_code == 409

    staff_url = f"/api/admin/bookings/{booking.id}/travelers/{ids['Asha Nair']}/waiver"
    for path in (staff_url, staff_url + ".pdf"):
        call = client.get if path.endswith("pdf") else client.post
        kwargs: dict[str, Any] = {} if path.endswith("pdf") else {"json": body}
        assert (await call(path, headers=leader, **kwargs)).status_code == 404  # not their trek
    leader_row = await db_session.scalar(
        select(AdminUser).where(AdminUser.email.like("trek_leader%"))
    )
    assert leader_row is not None
    batch.coordinator_admin_id = leader_row.id
    await db_session.commit()
    res = await client.post(staff_url, headers=leader, json=body)
    assert res.status_code == 200, res.text
    stored = await db_session.scalar(select(WaiverSignature))
    assert stored is not None and stored.collected_by_admin_id == leader_row.id
    state = await check()
    assert state is not None and state["detail"] == "2 of 3 traveller(s) have not signed"
    body_json = (await client.get(detail_url, headers=sup)).json()
    signed = [
        t["fullName"]
        for g in body_json["pickupGroups"]
        for b in g["bookings"]
        for t in b["travelers"]
        if t["waiverSigned"]
    ]
    assert signed == ["Asha Nair"]
