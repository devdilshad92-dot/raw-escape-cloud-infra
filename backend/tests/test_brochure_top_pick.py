"""Every brochure template, studio-only cover/watermark overrides and the "Top Pick" setting."""

import pytest
from httpx import AsyncClient
from pydantic import ValidationError
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import AdminRoleSlug
from app.models.trip import BrochureTheme
from app.schemas.brochure import (
    BROCHURE_TEMPLATES,
    BROCHURE_THEMES,
    CLASSIC_TEMPLATES,
    MAGAZINE_TEMPLATES,
    AdminBrochureRequest,
    theme_template_key,
)
from app.services.brochure import renderer
from app.services.brochure.context import TEMPLATE_STYLES
from tests.test_brochure_customizer import _customised_trip, _inflated, _render, _settings
from tests.test_brochures import _auth_headers, _create_trip

NEW_THEMES = ("COASTAL_MONSOON", "HIMALAYAN_SUNRISE", "MISTY_HIGHLANDS", "NOMAD_JOURNAL")


def test_catalogue_is_the_same_in_every_layer() -> None:
    assert len(BROCHURE_TEMPLATES) == 11
    assert set(BROCHURE_THEMES) == {theme.value for theme in BrochureTheme}
    assert set(TEMPLATE_STYLES) == set(BROCHURE_TEMPLATES)
    for key in MAGAZINE_TEMPLATES + CLASSIC_TEMPLATES:
        assert (renderer.TEMPLATES_DIR / f"{key}.css").is_file(), key
    for theme in NEW_THEMES:
        assert theme.lower() in MAGAZINE_TEMPLATES


@pytest.mark.parametrize("theme", BROCHURE_THEMES)
def test_every_saved_theme_renders_a_valid_pdf(theme: str) -> None:
    context, html = _render(_customised_trip(brochure_theme=theme), AdminBrochureRequest())
    assert context["template"] == theme.lower()
    assert theme_template_key(theme) == theme.lower()

    pdf = renderer.html_to_pdf(html)
    assert pdf.startswith(b"%PDF-")
    assert pdf.rstrip().endswith(b"%%EOF")
    assert b"/Page" in _inflated(pdf)
    if context["is_magazine"]:
        # Magazine covers carry a clickable Book Now link back to the trip page.
        assert b"https://rawescape.in/destinations/kedarkantha" in _inflated(pdf)


@pytest.mark.parametrize("theme", NEW_THEMES)
def test_new_themes_inline_their_own_palette(theme: str) -> None:
    key = theme.lower()
    _, html = _render(_customised_trip(brochure_theme=theme), AdminBrochureRequest())
    assert f'class="tpl-{key} ' in html
    assert (renderer.TEMPLATES_DIR / f"{key}.css").read_text().splitlines()[0] in html
    assert f"--accent: {TEMPLATE_STYLES[key].accent}" in html


def test_cover_tagline_and_route_overrides_apply_to_one_render_only() -> None:
    trip = _customised_trip(brochure_cover_layout="FULL_BLEED")
    _, html = _render(
        trip,
        AdminBrochureRequest(
            cover_tagline="  A winter fairy tale. ", route_label="Jammu → Patnitop"
        ),
    )
    assert "A winter fairy tale." in html
    assert "Jammu → Patnitop" in html
    assert "Meadows, lakes and pine valleys." not in html

    _, saved = _render(trip, AdminBrochureRequest())
    assert "Meadows, lakes and pine valleys." in saved
    assert "Srinagar → Gulmarg → Pahalgam" in saved


def test_watermark_can_be_switched_off_or_retuned() -> None:
    trip = _customised_trip()
    settings_row = _settings(site_title="Raw Escape")

    context, html = _render(trip, AdminBrochureRequest(), settings_row=settings_row)
    assert context["watermark_opacity"] == 0.12
    assert 'class="watermark"' in html

    tuned, html = _render(
        trip, AdminBrochureRequest(watermark_opacity=0.2), settings_row=settings_row
    )
    assert tuned["watermark_opacity"] == 0.2
    assert "--watermark-opacity: 0.2;" in html

    _, html = _render(trip, AdminBrochureRequest(show_watermark=False), settings_row=settings_row)
    assert 'class="watermark"' not in html

    _, html = _render(trip, AdminBrochureRequest(watermark_opacity=0), settings_row=settings_row)
    assert 'class="watermark"' not in html


def test_request_rejects_out_of_range_watermark_and_long_overrides() -> None:
    with pytest.raises(ValidationError):
        AdminBrochureRequest(watermark_opacity=0.5)
    with pytest.raises(ValidationError):
        AdminBrochureRequest(cover_tagline="x" * 201)
    assert AdminBrochureRequest(route_label="   ").route_label is None


@pytest.mark.asyncio
@pytest.mark.parametrize("theme", ("MIDNIGHT_EXPEDITION", "NOMAD_JOURNAL"))
async def test_trip_saves_any_of_the_ten_themes(
    client: AsyncClient, db_session: AsyncSession, theme: str
) -> None:
    headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.SUPER_ADMIN)
    trip = await _create_trip(client, headers)
    res = await client.patch(
        f"/api/admin/trips/{trip['id']}", headers=headers, json={"brochureTheme": theme}
    )
    assert res.status_code == 200, res.text
    assert res.json()["brochureTheme"] == theme

    bad = await client.patch(
        f"/api/admin/trips/{trip['id']}", headers=headers, json={"brochureTheme": "NEON_RAVE"}
    )
    assert bad.status_code == 422


@pytest.mark.asyncio
async def test_featured_brochure_template_persists_in_site_settings(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.SUPER_ADMIN)
    payload = {"siteTitle": "Raw Escape"}
    created = await client.put("/api/admin/settings", headers=headers, json=payload)
    assert created.status_code == 200, created.text
    assert created.json()["featuredBrochureTemplate"] == "EMERALD_EXPEDITION"
    assert created.json()["featuredBrochureBadgeLabel"] == "Top Pick"

    payload |= {
        "featuredBrochureTemplate": "HIMALAYAN_SUNRISE",
        "featuredBrochureBadgeLabel": "  Editor's   Choice ",
    }
    res = await client.put("/api/admin/settings", headers=headers, json=payload)
    assert res.status_code == 200, res.text
    assert res.json()["featuredBrochureTemplate"] == "HIMALAYAN_SUNRISE"
    assert res.json()["featuredBrochureBadgeLabel"] == "Editor's Choice"

    stored = (await client.get("/api/admin/settings", headers=headers)).json()
    assert stored["featuredBrochureTemplate"] == "HIMALAYAN_SUNRISE"
    public = (await client.get("/api/public/settings")).json()
    assert public["featuredBrochureTemplate"] == "HIMALAYAN_SUNRISE"
    assert public["featuredBrochureBadgeLabel"] == "Editor's Choice"

    for bad in (
        {"featuredBrochureTemplate": "emerald_expedition"},
        {"featuredBrochureTemplate": "NEON_RAVE"},
        {"featuredBrochureBadgeLabel": ""},
        {"featuredBrochureBadgeLabel": "x" * 41},
    ):
        rejected = await client.put("/api/admin/settings", headers=headers, json={**payload, **bad})
        assert rejected.status_code == 422, bad
