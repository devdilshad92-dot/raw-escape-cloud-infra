"""CMS-managed header navigation: defaults, admin edits, validation, public exposure."""

from typing import Any

import pytest
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import AdminRoleSlug, SiteSettings
from app.schemas.public import DEFAULT_NAVIGATION, NAV_LINK_KEYS, resolve_navigation
from tests.test_promo_codes import _auth_headers

SETTINGS_URL = "/api/admin/settings"


async def _settings(db: AsyncSession, **values: Any) -> SiteSettings:
    row = SiteSettings(site_title="Raw Escape", tagline="Tours", footer_summary="", **values)
    db.add(row)
    await db.commit()
    return row


def _nav(**overrides: Any) -> dict[str, Any]:
    return {
        "links": [
            {"key": "faqs", "label": "  Questions ", "showOnDesktop": True, "showOnMobile": True},
            {"key": "destinations", "label": "Treks", "showOnDesktop": True, "showOnMobile": False},
        ],
        "desktopCta": {"enabled": False, "label": "Book"},
        "whatsappCta": {"enabled": True, "label": "Message us"},
        **overrides,
    }


def test_defaults_cover_every_link_key_once() -> None:
    nav = resolve_navigation(None)
    assert [link.key for link in nav.links] == list(NAV_LINK_KEYS)
    assert nav.whatsapp_cta.label == DEFAULT_NAVIGATION["whatsapp_cta"]["label"]
    # Stored data that no longer validates falls back instead of failing the page.
    assert resolve_navigation({"links": "broken"}).links == nav.links


@pytest.mark.asyncio
async def test_public_settings_expose_navigation_and_visible_sections(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    await _settings(
        db_session,
        navigation={
            "links": [{"key": "faqs", "label": "Help"}],
            "desktop_cta": {"enabled": True, "label": "Explore"},
            "whatsapp_cta": {"enabled": False, "label": "Chat"},
        },
        sections_config=[
            {"key": "faqs", "visible": True, "order": 2},
            {"key": "reviews", "visible": False, "order": 1},
            {"key": "hero", "visible": True, "order": 1},
        ],
    )
    body = (await client.get("/api/public/settings")).json()
    assert body["navigation"]["links"] == [
        {"key": "faqs", "label": "Help", "showOnDesktop": True, "showOnMobile": True}
    ]
    assert body["navigation"]["whatsappCta"] == {"enabled": False, "label": "Chat"}
    assert body["homepageSections"][:2] == ["hero", "faqs"]
    assert "reviews" not in body["homepageSections"]


@pytest.mark.asyncio
async def test_public_settings_fall_back_to_default_navigation(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    await _settings(db_session)
    body = (await client.get("/api/public/settings")).json()
    assert [link["key"] for link in body["navigation"]["links"]] == list(NAV_LINK_KEYS)


@pytest.mark.asyncio
async def test_admin_saves_renamed_reordered_navigation(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.CONTENT_MANAGER)
    res = await client.put(
        SETTINGS_URL, json={"siteTitle": "Raw Escape", "navigation": _nav()}, headers=headers
    )
    assert res.status_code == 200, res.text
    nav = res.json()["navigation"]
    assert [link["key"] for link in nav["links"]] == ["faqs", "destinations"]
    assert nav["links"][0]["label"] == "Questions"
    assert nav["links"][1]["showOnMobile"] is False
    assert nav["desktopCta"] == {"enabled": False, "label": "Book"}
    assert (await client.get(SETTINGS_URL, headers=headers)).json()["navigation"] == nav


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "navigation",
    [
        _nav(links=[{"key": "faqs", "label": "A"}, {"key": "faqs", "label": "B"}]),
        _nav(links=[{"key": "blog", "label": "Blog"}]),
        _nav(links=[{"key": "faqs", "label": "   "}]),
        _nav(whatsappCta={"enabled": True, "label": "x" * 41}),
    ],
)
async def test_admin_rejects_invalid_navigation(
    client: AsyncClient, db_session: AsyncSession, navigation: dict[str, Any]
) -> None:
    headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.CONTENT_MANAGER)
    res = await client.put(
        SETTINGS_URL, json={"siteTitle": "Raw Escape", "navigation": navigation}, headers=headers
    )
    assert res.status_code == 422
