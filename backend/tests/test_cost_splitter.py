"""CMS settings for the trek-page "Split Cost with Friends" drawer."""

import pytest
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import AdminRoleSlug, SiteSettings
from app.schemas.public import DEFAULT_COST_SPLITTER, resolve_cost_splitter
from tests.test_promo_codes import _auth_headers

CONFIG = {
    "enabled": False,
    "openLabel": "  Split   it ",
    "heading": "Split the cost",
    "intro": "  Share the plan. ",
    "perPersonLabel": "Each pays",
    "copyLabel": "Copy link",
    "copiedMessage": "Copied.",
    "whatsappLabel": "WhatsApp",
    "shareIntro": "Our plan:",
    "bookLabel": "Book",
    "note": "",
}


@pytest.mark.asyncio
async def test_public_settings_default_to_an_enabled_splitter(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    db_session.add(SiteSettings(site_title="Raw Escape", tagline="", footer_summary=""))
    await db_session.commit()
    config = (await client.get("/api/public/settings")).json()["costSplitter"]
    assert config["enabled"] is True
    assert config["openLabel"] == "Split Cost with Friends"


@pytest.mark.asyncio
async def test_admin_saves_trimmed_splitter_text_and_rejects_blanks(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.CONTENT_MANAGER)
    res = await client.put(
        "/api/admin/settings",
        json={"siteTitle": "Raw Escape", "costSplitter": CONFIG},
        headers=headers,
    )
    assert res.status_code == 200, res.text
    expected = {**CONFIG, "openLabel": "Split it", "intro": "Share the plan."}
    assert res.json()["costSplitter"] == expected
    public = (await client.get("/api/public/settings")).json()["costSplitter"]
    assert public["enabled"] is False

    for bad in (
        {**CONFIG, "openLabel": " "},
        {**CONFIG, "shareIntro": "x" * 121},
        {**CONFIG, "note": "x" * 201},
    ):
        res = await client.put(
            "/api/admin/settings",
            json={"siteTitle": "Raw Escape", "costSplitter": bad},
            headers=headers,
        )
        assert res.status_code == 422, bad


def test_invalid_stored_splitter_falls_back_to_defaults() -> None:
    assert resolve_cost_splitter(None).book_label == DEFAULT_COST_SPLITTER["book_label"]
    assert resolve_cost_splitter({"enabled": False}).enabled is True
