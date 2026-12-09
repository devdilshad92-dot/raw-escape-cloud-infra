"""CMS hero carousel, autoplay, animation preset and stories/gallery layout settings."""

import pytest
from httpx import AsyncClient
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import AdminRoleSlug, SiteSettings
from app.schemas.public import stored_hero_slides
from tests.test_promo_codes import _auth_headers

SLIDE = {
    "id": "kedarkantha",
    "imageUrl": "https://cdn.example.com/kedarkantha.jpg",
    "imageAlt": "  Snow   ridge at dawn ",
    "badgeText": " Winter 2026 ",
    "headline": "Summit Kedarkantha",
    "subheadline": "  Six days in the snow. ",
    "primaryCtaLabel": "Book now",
    "primaryCtaHref": "/destinations/kedarkantha",
    "secondaryCtaLabel": "",
    "secondaryCtaHref": "",
}
SECOND = {
    **SLIDE,
    "id": "netravathi",
    "imageUrl": "/media/netravathi.jpg",
    "headline": "Netravathi at sunrise",
    "secondaryCtaLabel": "See batches",
    "secondaryCtaHref": "#upcoming-treks-heading",
}


async def _put(client: AsyncClient, headers: dict[str, str], **fields: object):
    return await client.put(
        "/api/admin/settings", json={"siteTitle": "Raw Escape", **fields}, headers=headers
    )


@pytest.mark.asyncio
async def test_defaults_are_cinematic_carousels_and_single_hero_fallback(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    db_session.add(
        SiteSettings(
            site_title="Raw Escape",
            tagline="",
            footer_summary="",
            hero_headline="Find your trail",
            hero_image_url="https://cdn.example.com/hero.jpg",
            hero_cta_label="See treks",
            hero_cta_href="/destinations",
        )
    )
    await db_session.commit()

    settings = (await client.get("/api/public/settings")).json()
    assert settings["animationPreset"] == "CINEMATIC"
    assert settings["storiesLayout"] == "CAROUSEL"
    assert settings["galleryLayout"] == "CAROUSEL"

    landing = (await client.get("/api/public/landing")).json()
    assert [s["headline"] for s in landing["heroSlides"]] == ["Find your trail"]
    assert landing["heroSlides"][0]["primaryCtaHref"] == "/destinations"
    # One slide never autoplays.
    assert landing["heroAutoplayMs"] == 0


@pytest.mark.asyncio
async def test_admin_saves_slides_motion_and_layouts(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.CONTENT_MANAGER)
    res = await _put(
        client,
        headers,
        animationPreset="SUBTLE",
        heroSlides=[SLIDE, SECOND],
        heroAutoplayMs=7000,
        storiesLayout="GRID",
        galleryLayout="CAROUSEL",
    )
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["animationPreset"] == "SUBTLE"
    assert body["heroAutoplayMs"] == 7000
    assert body["storiesLayout"] == "GRID"
    first = body["heroSlides"][0]
    assert first["imageAlt"] == "Snow ridge at dawn"
    assert first["badgeText"] == "Winter 2026"
    assert first["subheadline"] == "Six days in the snow."

    landing = (await client.get("/api/public/landing")).json()
    assert [s["id"] for s in landing["heroSlides"]] == ["kedarkantha", "netravathi"]
    assert landing["heroAutoplayMs"] == 7000
    assert landing["siteSettings"]["animationPreset"] == "SUBTLE"
    assert landing["siteSettings"]["storiesLayout"] == "GRID"

    # Reordering is just a new list order.
    res = await _put(client, headers, heroSlides=[SECOND, SLIDE], heroAutoplayMs=0)
    assert [s["id"] for s in res.json()["heroSlides"]] == ["netravathi", "kedarkantha"]
    landing = (await client.get("/api/public/landing")).json()
    assert landing["heroAutoplayMs"] == 0


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "fields",
    [
        {"animationPreset": "WILD"},
        {"storiesLayout": "MASONRY"},
        {"galleryLayout": "list"},
        {"heroAutoplayMs": 500},
        {"heroAutoplayMs": 60000},
        {"heroSlides": [SLIDE, SLIDE]},
        {"heroSlides": [{**SLIDE, "headline": "  "}]},
        {"heroSlides": [{**SLIDE, "imageAlt": ""}]},
        {"heroSlides": [{**SLIDE, "imageUrl": "javascript:alert(1)"}]},
        {"heroSlides": [{**SLIDE, "primaryCtaHref": "javascript:alert(1)"}]},
        {"heroSlides": [{**SLIDE, "primaryCtaHref": ""}]},
        {"heroSlides": [{**SLIDE, "secondaryCtaLabel": "More"}]},
        {"heroSlides": [{**SLIDE, "id": "has space"}]},
        {"heroSlides": [{**SLIDE, "id": f"s{i}"} for i in range(9)]},
    ],
)
async def test_admin_rejects_invalid_motion_and_slide_input(
    client: AsyncClient, db_session: AsyncSession, fields: dict[str, object]
) -> None:
    headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.CONTENT_MANAGER)
    res = await _put(client, headers, **fields)
    assert res.status_code == 422, fields


@pytest.mark.asyncio
async def test_public_users_cannot_change_settings(client: AsyncClient) -> None:
    res = await client.put(
        "/api/admin/settings", json={"siteTitle": "x", "animationPreset": "NONE"}
    )
    assert res.status_code == 401


@pytest.mark.asyncio
async def test_database_rejects_unknown_preset(db_session: AsyncSession) -> None:
    db_session.add(
        SiteSettings(site_title="Raw Escape", tagline="", footer_summary="", animation_preset="X")
    )
    with pytest.raises(IntegrityError):
        await db_session.commit()
    await db_session.rollback()


def test_invalid_stored_slides_are_skipped() -> None:
    good = {
        "id": "ok",
        "image_url": "https://cdn.example.com/a.jpg",
        "image_alt": "A",
        "headline": "Fine",
    }
    slides = stored_hero_slides([good, {"id": "broken"}, "nope"])
    assert [s.id for s in slides] == ["ok"]
    assert stored_hero_slides(None) == []


@pytest.mark.asyncio
async def test_batch_cards_carry_altitude_and_filling_fast_settings_default_on(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    db_session.add(SiteSettings(site_title="Raw Escape", tagline="", footer_summary=""))
    await db_session.commit()
    discovery = (await client.get("/api/public/landing")).json()["batchDiscovery"]
    assert discovery["fillingFastSeats"] == 5
    assert discovery["fillingFastLabel"] == "Filling Fast"

    headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.CONTENT_MANAGER)
    current = (await client.get("/api/admin/settings", headers=headers)).json()
    res = await _put(
        client,
        headers,
        batchDiscovery={**current["batchDiscovery"], "fillingFastSeats": 0,
                        "fillingFastLabel": "  Last   seats "},
    )
    assert res.status_code == 200, res.text
    assert res.json()["batchDiscovery"]["fillingFastLabel"] == "Last seats"
    assert res.json()["batchDiscovery"]["fillingFastSeats"] == 0

    bad = {**current["batchDiscovery"], "fillingFastSeats": 51}
    assert (await _put(client, headers, batchDiscovery=bad)).status_code == 422
