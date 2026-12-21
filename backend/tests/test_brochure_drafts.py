"""Saved studio drafts and the Signature page order."""

import re
import uuid

import pytest
from httpx import AsyncClient
from pydantic import ValidationError
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import AdminRoleSlug, AuditLog
from app.schemas.brochure import (
    DEFAULT_SECTION_ORDER,
    AdminBrochureRequest,
    resolve_section_order,
)
from tests.test_brochures import _auth_headers, _create_trip

CONFIG = {
    "template": "signature_editorial",
    "preparedFor": "Anika Menon",
    "customPriceInr": 18500,
    "sectionOrder": ["investment", "itinerary"],
}


def test_section_order_keeps_every_section_once() -> None:
    assert resolve_section_order(None) == list(DEFAULT_SECTION_ORDER)
    order = resolve_section_order(["terms", "itinerary"])
    assert order[:2] == ["terms", "itinerary"]
    assert sorted(order) == sorted(DEFAULT_SECTION_ORDER)
    for bad in (["terms", "terms"], ["../../secret"], ["cover"]):
        with pytest.raises(ValidationError):
            AdminBrochureRequest(section_order=bad)  # type: ignore[arg-type]


async def test_signature_preview_follows_the_section_order(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.SUPER_ADMIN)
    trip = await _create_trip(client, headers)

    async def sections(order: list[str] | None) -> list[str]:
        res = await client.post(
            f"/api/admin/trips/{trip['id']}/brochure/preview",
            headers=headers,
            json={"template": "signature_editorial", "sectionOrder": order},
        )
        assert res.status_code == 200, res.text
        found = re.findall(r'<section class="([a-z]+)', res.text)
        return [name for name in found if name in {"itinerary", "inclusions", "investment"}]

    assert await sections(None) == ["itinerary", "inclusions", "investment"]
    assert await sections(["investment", "inclusions"]) == [
        "investment",
        "inclusions",
        "itinerary",
    ]


async def test_draft_lifecycle_and_conflicts(client: AsyncClient, db_session: AsyncSession) -> None:
    headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.SUPER_ADMIN)
    trip = await _create_trip(client, headers)
    url = f"/api/admin/trips/{trip['id']}/brochure-drafts"

    created = await client.post(
        url, headers=headers, json={"name": " Menon  family ", "config": CONFIG}
    )
    assert created.status_code == 201, created.text
    draft = created.json()
    assert (draft["name"], draft["version"]) == ("Menon family", 1)
    # A draft keeps the quote details a style preset drops.
    assert draft["config"]["preparedFor"] == "Anika Menon"
    assert draft["config"]["sectionOrder"] == ["investment", "itinerary"]

    again = await client.post(url, headers=headers, json={"name": "Menon family", "config": {}})
    assert again.status_code == 409

    change = {"name": "Menon family", "config": {**CONFIG, "customPriceInr": 17000}, "version": 1}
    saved = await client.put(f"{url}/{draft['id']}", headers=headers, json=change)
    assert saved.status_code == 200 and saved.json()["version"] == 2
    previous = saved.json()["history"][0]
    assert previous["version"] == 1
    assert previous["config"] == draft["config"]
    stale = await client.put(f"{url}/{draft['id']}", headers=headers, json=change)
    assert stale.status_code == 409

    listed = (await client.get(url, headers=headers)).json()
    assert [d["config"]["customPriceInr"] for d in listed] == [17000]
    assert listed[0]["history"] == [previous]
    invalid = await client.post(
        url, headers=headers, json={"name": "Bad", "config": {"customPriceInr": -1}}
    )
    assert invalid.status_code == 422

    # The log says who and what, without the customer's name.
    rows = (
        await db_session.execute(
            AuditLog.__table__.select().where(AuditLog.resource_type == "brochure_draft")
        )
    ).all()
    assert len(rows) == 2 and "Menon" not in str([row.details for row in rows])

    assert (await client.delete(f"{url}/{draft['id']}", headers=headers)).status_code == 204
    assert (await client.get(url, headers=headers)).json() == []


async def test_drafts_are_staff_only_and_belong_to_their_trip(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.SUPER_ADMIN)
    trip = await _create_trip(client, headers)
    other = await _create_trip(client, headers, slug="other-trek", title="Other Trek")
    url = f"/api/admin/trips/{trip['id']}/brochure-drafts"
    draft = (
        await client.post(url, headers=headers, json={"name": "Draft", "config": CONFIG})
    ).json()

    assert (await client.get(url)).status_code == 401
    finance = await _auth_headers(db_session, role_slug=AdminRoleSlug.FINANCE_MANAGER)
    assert (await client.get(url, headers=finance)).status_code == 403

    wrong = f"/api/admin/trips/{other['id']}/brochure-drafts/{draft['id']}"
    body = {"name": "Draft", "config": {}, "version": 1}
    assert (await client.put(wrong, headers=headers, json=body)).status_code == 404
    assert (await client.delete(wrong, headers=headers)).status_code == 404
    missing = f"/api/admin/trips/{uuid.uuid4()}/brochure-drafts"
    assert (await client.get(missing, headers=headers)).status_code == 404
