import xml.etree.ElementTree as ET

import pytest
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import Settings, get_settings
from app.main import app
from app.models import Trip

_NS = {"sm": "http://www.sitemaps.org/schemas/sitemap/0.9"}


def _trip(slug: str, *, published: bool) -> Trip:
    return Trip(
        slug=slug,
        title=slug.replace("-", " ").title(),
        location_summary="Western Ghats",
        duration_label="2D/1N",
        difficulty="Moderate",
        short_description="Short",
        description="Long",
        base_price_inr=2499,
        cover_image_url="https://example.com/cover.jpg",
        cover_image_alt="Cover",
        is_published=published,
    )


@pytest.mark.asyncio
async def test_sitemap_lists_public_pages_and_published_trips_only(
    client: AsyncClient,
    db_session: AsyncSession,
) -> None:
    db_session.add_all(
        [
            _trip("netravathi-peak", published=True),
            _trip("kedarkantha", published=True),
            _trip("draft-trek", published=False),
        ]
    )
    await db_session.commit()
    app.dependency_overrides[get_settings] = lambda: Settings(
        public_site_url="https://rawescape.in/"
    )

    response = await client.get("/sitemap.xml")

    assert response.status_code == 200
    assert response.headers["content-type"].startswith("application/xml")
    assert "max-age=3600" in response.headers["cache-control"]

    root = ET.fromstring(response.text)
    locs = [el.text for el in root.findall("sm:url/sm:loc", _NS)]
    assert locs == [
        "https://rawescape.in/",
        "https://rawescape.in/destinations",
        "https://rawescape.in/destinations/kedarkantha",
        "https://rawescape.in/destinations/netravathi-peak",
    ]
    trip_entry = root.findall("sm:url", _NS)[2]
    assert trip_entry.find("sm:lastmod", _NS) is not None
    assert "draft-trek" not in response.text
    assert "/admin" not in response.text
    assert "/book" not in response.text


@pytest.mark.asyncio
async def test_sitemap_is_valid_with_no_trips(client: AsyncClient) -> None:
    response = await client.get("/sitemap.xml")

    assert response.status_code == 200
    root = ET.fromstring(response.text)
    assert len(root.findall("sm:url", _NS)) == 2


def test_production_requires_https_public_site_url() -> None:
    with pytest.raises(ValueError, match="PUBLIC_SITE_URL"):
        Settings(
            app_env="production",
            jwt_secret_key="x" * 40,
            public_site_url="http://rawescape.in",
        )
