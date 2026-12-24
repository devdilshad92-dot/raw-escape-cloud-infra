"""Private brochure links: frozen, expiring, revocable, and counted without personal data."""

import uuid
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import AdminRoleSlug, BrochureShareLink, EnquiryLead, Trip
from app.services import brochure_links
from app.services.brochure_links import delete_ended_link_files
from tests.test_offline_bookings_and_exports import _seed_trip_and_batch
from tests.test_rbac_team import _make_admin

PUBLIC = "/api/brochure-links"
CONFIG = {"template": "signature_editorial", "preparedFor": "Govt Engineering College"}


@pytest.fixture(autouse=True)
def fake_pdf(monkeypatch: pytest.MonkeyPatch) -> None:
    """Rendering is covered elsewhere; here the file's content follows the trip title."""

    async def render(db: AsyncSession, trip_id: uuid.UUID, _options: object) -> Any:
        trip = await db.get(Trip, trip_id)
        assert trip is not None
        return f"%PDF-{trip.title}".encode(), "trip-brochure.pdf", trip

    monkeypatch.setattr(brochure_links, "admin_brochure_pdf", render)


async def _setup(db: AsyncSession) -> tuple[Any, dict[str, str], str]:
    trip, _ = await _seed_trip_and_batch(db)
    trip.cover_image_url = "https://img.example.com/a.jpg"
    trip.itinerary = [{"day": 1, "title": "Climb", "description": "Up."}]
    await db.commit()
    _, ops = await _make_admin(db, AdminRoleSlug.OPERATIONS_MANAGER)
    return trip, ops, f"/api/admin/trips/{trip.id}/brochure-links"


async def _create(client: AsyncClient, url: str, headers: dict[str, str], **extra: Any) -> Any:
    res = await client.post(url, json={"config": CONFIG, **extra}, headers=headers)
    assert res.status_code == 201, res.text
    body = res.json()
    return body, body["path"].split("#")[1]


@pytest.mark.asyncio
async def test_link_serves_the_frozen_pdf_and_counts_visits(
    client: AsyncClient, db_session: AsyncSession, private_files: Path
) -> None:
    trip, ops, url = await _setup(db_session)
    title = trip.title
    body, token = await _create(client, url, ops, validDays=7)
    assert body["state"] == "ACTIVE" and body["path"].startswith("/brochure#")
    trip.title = "Renamed later"
    await db_session.commit()

    for _ in range(2):  # a reload is one visit
        opened = await client.post(f"{PUBLIC}/open", json={"token": token})
        assert opened.status_code == 200
    assert opened.json()["tripTitle"] == title
    assert set(opened.json()) == {"tripTitle", "preparedFor", "expiresAt", "sizeBytes"}
    pdf = await client.post(f"{PUBLIC}/pdf", json={"token": token})
    assert pdf.content == f"%PDF-{title}".encode()
    assert pdf.headers["cache-control"] == "private, no-store"

    [row] = (await client.get(url, headers=ops)).json()
    assert (row["openCount"], row["downloadCount"]) == (1, 1)
    assert "path" not in row
    stored = await db_session.scalar(select(BrochureShareLink))
    assert stored is not None and token not in stored.token_hash


@pytest.mark.asyncio
async def test_revoked_expired_and_unknown_links_look_the_same_and_lose_their_file(
    client: AsyncClient, db_session: AsyncSession, private_files: Path
) -> None:
    _, ops, url = await _setup(db_session)
    revoked, revoked_token = await _create(client, url, ops)
    expired, expired_token = await _create(client, url, ops)
    _, live_token = await _create(client, url, ops)
    assert (await client.delete(f"{url}/{revoked['id']}", headers=ops)).status_code == 204
    row = await db_session.get(BrochureShareLink, uuid.UUID(expired["id"]))
    assert row is not None
    row.expires_at = datetime.now(UTC) - timedelta(seconds=1)
    await db_session.commit()

    answers = [
        await client.post(f"{PUBLIC}/{action}", json={"token": token})
        for token in (revoked_token, expired_token, "x" * 43)
        for action in ("open", "pdf")
    ]
    assert {a.status_code for a in answers} == {404}
    assert len({a.text for a in answers}) == 1

    assert await delete_ended_link_files(db_session) == 2
    assert await delete_ended_link_files(db_session) == 0
    assert len(list(private_files.rglob("*.pdf"))) == 1
    assert (await client.post(f"{PUBLIC}/pdf", json={"token": live_token})).status_code == 200
    states = {r["state"] for r in (await client.get(url, headers=ops)).json()}
    assert states == {"ACTIVE", "EXPIRED", "REVOKED"}


@pytest.mark.asyncio
async def test_roles_enquiry_and_limits(
    client: AsyncClient, db_session: AsyncSession, private_files: Path
) -> None:
    _, ops, url = await _setup(db_session)
    lead = EnquiryLead(
        full_name="HOD",
        phone="+919800000009",
        source_channel="INSTAGRAM",
        lead_score="HOT",
        status="NEW",
    )
    db_session.add(lead)
    await db_session.commit()
    linked, _ = await _create(client, url, ops, leadId=str(lead.id))
    assert linked["hasEnquiry"] is True

    _, content = await _make_admin(db_session, AdminRoleSlug.CONTENT_MANAGER)
    await _create(client, url, content)
    body = {"config": CONFIG, "leadId": str(lead.id)}
    assert (await client.post(url, json=body, headers=content)).status_code == 403
    body["leadId"] = str(uuid.uuid4())
    assert (await client.post(url, json=body, headers=ops)).status_code == 404
    for days in (0, 91):
        bad = await client.post(url, json={"config": CONFIG, "validDays": days}, headers=ops)
        assert bad.status_code == 422
    for role in (AdminRoleSlug.FINANCE_MANAGER, AdminRoleSlug.TREK_LEADER):
        _, headers = await _make_admin(db_session, role)
        assert (await client.get(url, headers=headers)).status_code == 403
        assert (await client.post(url, json=body, headers=headers)).status_code == 403


@pytest.mark.asyncio
async def test_no_link_when_the_file_cannot_be_stored(
    client: AsyncClient, db_session: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    _, ops, url = await _setup(db_session)

    class Broken:
        async def save(self, *_: object) -> None:
            raise OSError("disk full")

    monkeypatch.setattr(brochure_links, "get_private_storage", Broken)
    res = await client.post(url, json={"config": CONFIG}, headers=ops)
    assert res.status_code == 503 and "disk" not in res.text
    assert await db_session.scalar(select(BrochureShareLink)) is None
