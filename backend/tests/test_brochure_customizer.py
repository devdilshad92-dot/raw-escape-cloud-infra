"""Brochure & PDF customizer: saved themes, cover layouts, section toggles, branding and quotes."""

import re
import zlib
from datetime import date

import pytest
from httpx import AsyncClient
from pydantic import ValidationError
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import AdminRoleSlug
from app.schemas.brochure import (
    AdminBrochureRequest,
    BrochureSectionsSchema,
    resolve_brochure_sections,
    theme_template_key,
)
from app.services.brochure import renderer, service
from app.services.brochure.context import build_brochure_context, resolve_show
from tests.test_brochures import _auth_headers, _create_trip, _fake_batch, _fake_trip

TODAY = date(2026, 12, 10)
THEMES = ("EMERALD_EXPEDITION", "DESERT_ROYAL", "ALPINE_SNOW")


def _settings(**overrides: object) -> object:
    from types import SimpleNamespace

    values: dict[str, object] = {
        "site_title": "Raw Escape",
        "tagline": "",
        "footer_summary": "",
        "contact_email": "hello@rawescape.in",
        "contact_phone": "+91 90000 00000",
        "whatsapp_url": None,
        "social_links": [],
        "logo_url": None,
        "trust_badges": [],
        "brochure_terms_and_conditions": ["Advance confirms the seat."],
        "brochure_cancellation_policy": {"intro": "Write to us.", "items": ["30+ days: 90%"]},
        "brochure_phones": ["+91 98470 00000"],
        "brochure_email": "trips@rawescape.in",
        "brochure_website": "https://rawescape.in",
        "brochure_watermark_opacity": 0.12,
    }
    values.update(overrides)
    return SimpleNamespace(**values)


def _customised_trip(**overrides: object) -> object:
    values: dict[str, object] = {
        "region": "Kashmir",
        "route_label": "Srinagar → Gulmarg → Pahalgam",
        "brochure_tagline": "Meadows, lakes and pine valleys.",
        "trip_highlights": [
            {"icon": "mountain", "label": "Max Altitude", "value": "13,750 ft"},
            {"icon": "not-an-icon", "label": "Broken", "value": "dropped"},
        ],
        "hotel_details": [
            {
                "city": "Srinagar",
                "nights": 2,
                "propertyName": "Internal Supplier Name",
                "displayName": "Lakeview Houseboat",
                "disclosure": "CONFIRMED",
                "roomBasis": "Twin",
            }
        ],
        "itinerary": [
            {
                "day": 1,
                "title": "Arrive Srinagar",
                "description": "Shikara ride.",
                "stay": "Houseboat",
                "meals": ["Breakfast", "Dinner"],
            }
        ],
        "inclusions": ["All meals"],
        "exclusions": ["Flights"],
        "packing_list": [{"category": "Clothing", "items": ["Down jacket"]}],
    }
    values.update(overrides)
    return _fake_trip(**values)


def _render(trip: object, options: AdminBrochureRequest, **kwargs: object) -> tuple[dict, str]:
    context, images = build_brochure_context(
        trip=trip,  # type: ignore[arg-type]
        batches=[_fake_batch(20)],  # type: ignore[list-item]
        settings_row=kwargs.get("settings_row", _settings()),  # type: ignore[arg-type]
        reviews=[],
        options=options,
        site_url="https://rawescape.in",
        today=TODAY,
        is_custom_quote=bool(kwargs.get("is_custom_quote", False)),
    )
    return context, renderer.render_brochure_html(context, images, for_pdf=False)


# ---------------------------------------------------------------- themes and layouts


@pytest.mark.parametrize("theme", THEMES)
def test_saved_theme_selects_its_magazine_template(theme: str) -> None:
    context, html = _render(_customised_trip(brochure_theme=theme), AdminBrochureRequest())

    key = theme.lower()
    assert context["template"] == key
    assert context["is_magazine"] is True
    assert f'class="tpl-{key} ' in html
    # The theme's own stylesheet is inlined after the shared magazine layout.
    assert (renderer.TEMPLATES_DIR / f"{key}.css").read_text().splitlines()[0] in html
    assert "Explore" in html and "Kashmir" in html


def test_request_template_overrides_saved_theme_and_classic_templates_still_work() -> None:
    trip = _customised_trip(brochure_theme="DESERT_ROYAL")

    context, _ = _render(trip, AdminBrochureRequest(template="alpine_snow"))
    assert context["template"] == "alpine_snow"

    classic, html = _render(trip, AdminBrochureRequest(template="editorial_heritage"))
    assert classic["is_magazine"] is False
    assert "tpl-editorial_heritage" in html


def test_unknown_saved_theme_falls_back_to_emerald() -> None:
    assert theme_template_key("SOMETHING_ELSE") == "emerald_expedition"
    assert theme_template_key(None) == "emerald_expedition"


@pytest.mark.parametrize(
    ("layout", "css_class"),
    [("FULL_BLEED", "cover--full"), ("EDITORIAL_COLLAGE", "cover--collage")],
)
def test_cover_layout_switches_between_full_bleed_and_collage(
    layout: str, css_class: str
) -> None:
    trip = _customised_trip(
        brochure_cover_layout=layout,
        gallery_images=[{"url": "https://img.example.com/a.jpg"}],
    )
    _, html = _render(trip, AdminBrochureRequest())
    assert css_class in html


@pytest.mark.parametrize("theme", THEMES)
def test_each_theme_renders_a_real_pdf(theme: str) -> None:
    _, html = _render(_customised_trip(brochure_theme=theme), AdminBrochureRequest())
    pdf = renderer.html_to_pdf(html)
    assert pdf.startswith(b"%PDF-")
    assert b"https://rawescape.in/destinations/kedarkantha" in _inflated(pdf)


def _inflated(pdf: bytes) -> bytes:
    """Raw PDF plus every Flate stream decompressed, so link annotations can be searched."""
    chunks = [pdf]
    for match in re.finditer(rb"stream\r?\n(.*?)\r?\nendstream", pdf, re.DOTALL):
        try:
            chunks.append(zlib.decompress(match.group(1)))
        except zlib.error:
            continue
    return b"\n".join(chunks)


def test_full_bleed_cover_matches_the_brand_layout() -> None:
    _, html = _render(
        _customised_trip(brochure_cover_layout="FULL_BLEED"), AdminBrochureRequest()
    )
    cover = html[html.index('<section class="cover'):html.index('<main class="flow">')]

    assert '<span class="cover-script">Explore</span>' in cover
    assert '<h1 class="cover-title">Kashmir</h1>' in cover
    assert "size-xl" in cover
    assert 'href="tel:+919847000000"' in cover
    assert 'href="mailto:trips@rawescape.in"' in cover
    assert 'href="https://rawescape.in">https://rawescape.in</a>' in cover
    assert "Srinagar → Gulmarg → Pahalgam" in cover
    assert 'class="book-pill"' in cover
    assert "cover-band" not in cover


def test_collage_cover_adds_duration_banner_and_up_to_four_thumbnails() -> None:
    trip = _customised_trip(
        gallery_images=[{"url": f"https://img.example.com/{i}.jpg"} for i in range(6)],
    )
    _, html = _render(trip, AdminBrochureRequest())
    cover = html[html.index('<section class="cover'):html.index('<main class="flow">')]

    assert '<p class="cover-duration">6D/5N</p>' in cover
    assert 'class="cover-route-banner"' in cover
    assert "cover-thumbs-4" in cover
    assert cover.count('<img src="https://img.example.com/') == 4


def test_inner_pages_carry_running_chrome_mastheads_and_photography() -> None:
    trip = _customised_trip(
        gallery_images=[{"url": f"https://img.example.com/{i}.jpg"} for i in range(6)],
    )
    _, html = _render(trip, AdminBrochureRequest())
    flow = html[html.index('<main class="flow">'):]

    for running in ("run-head-left", "run-head-right", "run-foot", "flight-path"):
        assert f'class="{running}' in flow
    assert 'href="mailto:trips@rawescape.in"' in flow
    assert '<span class="mh-block">Travel</span><span class="mh-script">Itinerary</span>' in flow
    assert '<span class="mh-block">Stay</span><span class="mh-script">Essentials</span>' in flow
    assert (
        '<span class="mh-block">Terms</span><span class="mh-script">&amp; Policies</span>' in flow
    )
    assert '<span class="day-pill">Day 01</span>' in flow
    # Itinerary rail uses gallery 4-6, one polaroid for this two-line list, the band the last.
    assert "photo-rail-2" in flow
    assert flow.count('class="polaroid polaroid-') == 1
    assert '<figure class="band-photo"><img src="https://img.example.com/5.jpg"' in flow
    assert '<aside class="legal-photo">' in flow


def test_overview_opens_with_a_drop_cap_that_keeps_the_text_whole() -> None:
    trip = _customised_trip(description="Walk the ridge at dawn.\n\nSecond paragraph.")
    _, html = _render(trip, AdminBrochureRequest())

    assert '<span class="drop-cap">W</span>alk the ridge at dawn.' in html
    assert html.count('class="drop-cap"') == 1
    assert '<p class="body-copy">Second paragraph.</p>' in html


def test_inner_pages_skip_photography_without_images() -> None:
    _, html = _render(
        _customised_trip(gallery_images=[], cover_image_url=None), AdminBrochureRequest()
    )
    flow = html[html.index('<main class="flow">'):]

    assert "band-photo" not in flow
    assert "legal-photo" not in flow
    assert "polaroid" not in flow


def test_long_destination_names_step_down_the_wordmark_size() -> None:
    _, html = _render(
        _customised_trip(region="Spiti Valley and Beyond"), AdminBrochureRequest()
    )
    assert "cover-wordmark size-sm" in html


# ---------------------------------------------------------------- content mapping


def test_magazine_prints_highlights_hotels_badges_branding_and_policies() -> None:
    context, html = _render(_customised_trip(), AdminBrochureRequest())

    assert [h["label"] for h in context["trip"]["highlights"]] == ["Max Altitude"]
    assert "13,750 ft" in html
    assert "Srinagar → Gulmarg → Pahalgam" in html
    assert "Lakeview Houseboat" in html
    assert "Internal Supplier Name" not in html
    assert (
        '<span class="hotel-nights-num">02</span><span class="hotel-nights-word">nights</span>'
        in html
    )
    assert "Stay: Houseboat" in html and "Breakfast • Dinner" in html
    assert "Advance confirms the seat." in html
    assert "30+ days: 90%" in html
    assert 'href="tel:+919847000000"' in html
    assert 'href="mailto:trips@rawescape.in"' in html
    assert "--watermark-opacity: 0.12" in html


def test_trip_cancellation_policy_replaces_the_site_policy() -> None:
    _, html = _render(
        _customised_trip(cancellation_policy="Full refund until 7 days before."),
        AdminBrochureRequest(),
    )
    assert "Full refund until 7 days before." in html
    assert "30+ days: 90%" not in html


def test_contact_falls_back_to_site_contact_details() -> None:
    context, _ = _render(
        _customised_trip(),
        AdminBrochureRequest(),
        settings_row=_settings(brochure_phones=[], brochure_email=None, brochure_website=None),
    )
    assert context["contact"]["phones"] == ["+91 90000 00000"]
    assert context["contact"]["email"] == "hello@rawescape.in"
    assert context["contact"]["website"] == {
        "url": "https://rawescape.in",
        "label": "rawescape.in",
    }


# ---------------------------------------------------------------- section toggles


def test_saved_sections_hide_blocks() -> None:
    trip = _customised_trip(
        brochure_sections={
            "highlights": False,
            "hotels": False,
            "termsAndCancellation": False,
            "packingList": True,
        }
    )
    _, html = _render(trip, AdminBrochureRequest())

    assert "13,750 ft" not in html
    assert "Lakeview Houseboat" not in html
    assert "Terms &amp; Policies" not in html
    assert "Packing Checklist" in html and "Down jacket" in html


def test_packing_list_is_off_by_default() -> None:
    _, html = _render(_customised_trip(), AdminBrochureRequest())
    assert "Packing Checklist" not in html


def test_request_toggles_override_saved_sections() -> None:
    trip = _customised_trip(brochure_sections={"hotels": False, "itinerary": True})
    show = resolve_show(trip, AdminBrochureRequest(show_hotels=True, show_itinerary=False))  # type: ignore[arg-type]
    assert show["hotels"] is True
    assert show["itinerary"] is False


def test_pricing_toggle_hides_price_and_qr_on_standard_brochures() -> None:
    trip = _customised_trip(brochure_sections={"pricingAndQr": False})
    context, html = _render(trip, AdminBrochureRequest())

    assert context["show"]["pricing"] is False
    assert "Starting from" not in html
    assert "Scan to book instantly" not in html


def test_resolve_sections_ignores_unknown_and_non_boolean_values() -> None:
    sections = resolve_brochure_sections({"hotels": "no", "packingList": True, "evil": False})
    assert sections == BrochureSectionsSchema(packing_list=True)
    assert resolve_brochure_sections(None) == BrochureSectionsSchema()


# ---------------------------------------------------------------- personalised quotes


def test_personalised_quote_prints_client_group_total_and_validity() -> None:
    options = AdminBrochureRequest(
        prepared_for="Anika & friends",
        group_size=6,
        custom_price_inr=17500,
        quote_valid_until=date(2027, 1, 31),
        custom_note="Includes a private houseboat night.",
    )
    context, html = _render(_customised_trip(), options, is_custom_quote=True)

    assert context["price"]["group_total"] == "₹1,05,000"
    assert "Prepared for Anika &amp; friends" in html
    assert '<span class="mh-block">Your</span><span class="mh-script">Quotation</span>' in html
    assert "31 January 2027" in html
    assert "Includes a private houseboat night." in html
    assert "Personalised quotation · Prepared for Anika &amp; friends" in html


def test_validity_date_alone_counts_as_a_custom_quote() -> None:
    assert service._has_customization(AdminBrochureRequest(quote_valid_until=date(2027, 1, 1)))
    assert not service._has_customization(AdminBrochureRequest())


# ---------------------------------------------------------------- admin and public API


@pytest.mark.asyncio
async def test_admin_saves_and_returns_brochure_customizer_fields(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.SUPER_ADMIN)
    trip = await _create_trip(client, headers)
    assert trip["brochureTheme"] == "EMERALD_EXPEDITION"
    assert trip["brochureCoverLayout"] == "EDITORIAL_COLLAGE"
    assert trip["brochureSections"]["packingList"] is False

    res = await client.patch(
        f"/api/admin/trips/{trip['id']}",
        headers=headers,
        json={
            "brochureTheme": "ALPINE_SNOW",
            "brochureCoverLayout": "FULL_BLEED",
            "routeLabel": "  Srinagar  →  Gulmarg ",
            "brochureTagline": "Snow and pine.",
            "tripHighlights": [{"icon": "users", "label": "Group Size", "value": "12-18"}],
            "hotelDetails": [
                {"city": "Gulmarg", "nights": 2, "propertyName": "Pine Lodge", "roomBasis": ""}
            ],
            "brochureSections": {"packingList": True, "hotels": False},
            "itinerary": [
                {
                    "day": 1,
                    "title": "Arrive",
                    "description": "Check in.",
                    "stay": " Gulmarg ",
                    "meals": ["Dinner", "Breakfast", "Dinner"],
                    "altitudeFt": 8690,
                }
            ],
        },
    )
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["brochureTheme"] == "ALPINE_SNOW"
    assert body["brochureCoverLayout"] == "FULL_BLEED"
    assert body["routeLabel"] == "Srinagar → Gulmarg"
    assert body["tripHighlights"] == [{"icon": "users", "label": "Group Size", "value": "12-18"}]
    assert body["hotelDetails"][0]["propertyName"] == "Pine Lodge"
    assert body["brochureSections"]["packingList"] is True
    assert body["brochureSections"]["hotels"] is False
    assert body["brochureSections"]["itinerary"] is True

    # Null keeps the theme but clears list fields.
    cleared = await client.patch(
        f"/api/admin/trips/{trip['id']}",
        headers=headers,
        json={"brochureTheme": None, "tripHighlights": None, "brochureSections": None},
    )
    assert cleared.json()["brochureTheme"] == "ALPINE_SNOW"
    assert cleared.json()["tripHighlights"] == []
    assert cleared.json()["brochureSections"]["hotels"] is True


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "patch",
    [
        {"brochureTheme": "NEON"},
        {"brochureCoverLayout": "SPLIT"},
        {"tripHighlights": [{"icon": "rocket", "label": "x", "value": "y"}]},
        {"tripHighlights": [{"icon": "sun", "label": "x", "value": "y"}] * 7},
        {"hotelDetails": [{"city": "A", "nights": 99, "propertyName": "B"}]},
        {"itinerary": [{"day": 1, "title": "a", "description": "b", "meals": ["x" * 41]}]},
    ],
)
async def test_admin_rejects_invalid_customizer_values(
    client: AsyncClient, db_session: AsyncSession, patch: dict
) -> None:
    headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.SUPER_ADMIN)
    trip = await _create_trip(client, headers)
    res = await client.patch(f"/api/admin/trips/{trip['id']}", headers=headers, json=patch)
    assert res.status_code == 422


@pytest.mark.asyncio
async def test_settings_round_trip_brochure_branding(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.SUPER_ADMIN)
    payload = {
        "siteTitle": "Raw Escape",
        "brochureTermsAndConditions": ["  Carry ID. ", "", "Carry ID."],
        "brochureCancellationPolicy": {"intro": "Write to us.", "items": ["30+ days: 90%"]},
        "brochurePhones": ["+91 98470 00000"],
        "brochureEmail": "trips@rawescape.in",
        "brochureWebsite": "https://rawescape.in",
        "brochureWatermarkOpacity": 0.1,
    }
    res = await client.put("/api/admin/settings", headers=headers, json=payload)
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["brochureTermsAndConditions"] == ["Carry ID."]
    assert body["brochureCancellationPolicy"] == {
        "intro": "Write to us.",
        "items": ["30+ days: 90%"],
    }
    assert body["brochureWatermarkOpacity"] == 0.1

    for bad in (
        {"brochureWatermarkOpacity": 0.9},
        {"brochureWebsite": "javascript:alert(1)"},
        {"brochurePhones": ["1", "2", "3", "4", "5"]},
    ):
        rejected = await client.put("/api/admin/settings", headers=headers, json={**payload, **bad})
        assert rejected.status_code == 422, bad


@pytest.mark.asyncio
async def test_public_brochure_uses_saved_theme_and_hides_hidden_trips(
    client: AsyncClient,
    db_session: AsyncSession,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    rendered: list[str] = []

    def capture(html: str, profile: str = "standard") -> bytes:
        rendered.append(html)
        return b"%PDF-stub"

    monkeypatch.setattr(service, "html_to_pdf", capture)
    headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.SUPER_ADMIN)
    trip = await _create_trip(client, headers, brochureTheme="DESERT_ROYAL")

    ok = await client.get("/api/public/trips/netravathi-peak/brochure.pdf")
    assert ok.status_code == 200
    assert "tpl-desert_royal" in rendered[-1]

    await client.patch(
        f"/api/admin/trips/{trip['id']}", headers=headers, json={"availabilityStatus": "HIDDEN"}
    )
    hidden = await client.get("/api/public/trips/netravathi-peak/brochure.pdf")
    assert hidden.status_code == 404


@pytest.mark.asyncio
async def test_custom_brochure_by_slug_generates_personalised_quote(
    client: AsyncClient,
    db_session: AsyncSession,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    rendered: list[str] = []

    def capture(html: str, profile: str = "standard") -> bytes:
        rendered.append(html)
        return b"%PDF-stub"

    monkeypatch.setattr(service, "html_to_pdf", capture)
    admin = await _auth_headers(db_session, role_slug=AdminRoleSlug.OPERATIONS_MANAGER)
    super_admin = await _auth_headers(db_session, role_slug=AdminRoleSlug.SUPER_ADMIN)
    # Hidden trips can still be quoted privately.
    await _create_trip(client, super_admin, availabilityStatus="HIDDEN")
    url = "/api/admin/trips/netravathi-peak/custom-brochure.pdf"
    body = {
        "preparedFor": "Meera Family",
        "groupSize": 4,
        "customPriceInr": 2400,
        "quoteValidUntil": "2027-01-15",
        "template": "desert_royal",
    }

    res = await client.post(url, headers=admin, json=body)
    assert res.status_code == 200, res.text
    assert res.headers["content-disposition"] == (
        'attachment; filename="netravathi-peak-brochure-meera-family.pdf"'
    )
    assert res.headers["cache-control"] == "no-store"
    html = rendered[-1]
    assert "Meera Family" in html and "₹9,600" in html and "15 January 2027" in html

    assert (await client.post(url, json=body)).status_code == 401
    missing = await client.post(
        "/api/admin/trips/nope/custom-brochure.pdf", headers=admin, json=body
    )
    assert missing.status_code == 404


def test_quote_request_rejects_bad_dates_and_layouts() -> None:
    with pytest.raises(ValidationError):
        AdminBrochureRequest.model_validate({"quoteValidUntil": "soon"})
    with pytest.raises(ValidationError):
        AdminBrochureRequest.model_validate({"coverLayout": "SPLIT"})


@pytest.mark.parametrize(
    "template", ["alpine_minimal", "editorial_heritage", "midnight_expedition"]
)
def test_classic_layouts_use_brochure_contacts(template: str) -> None:
    _, html = _render(
        _customised_trip(),
        AdminBrochureRequest(template=template),
        settings_row=_settings(brochure_website="https://trips.example.com"),
    )
    assert "trips@rawescape.in" in html
    assert "hello@rawescape.in" not in html
    assert "+91 98470 00000" in html
    assert "https://trips.example.com" in html
