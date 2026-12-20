"""Raw Escape Signature: design tokens, page plan, hotel disclosure, focal points and copy."""

import json
from types import SimpleNamespace

import pytest
from httpx import AsyncClient
from pydantic import ValidationError
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import AdminRoleSlug, MediaAsset
from app.schemas.brochure import (
    BROCHURE_TEMPLATES,
    AdminBrochureRequest,
    BrochureCopySchema,
    HotelDetailSchema,
    public_hotel_rows,
    resolve_brochure_copy,
)
from app.services.brochure import renderer
from app.services.brochure.context import BrochureImages, build_brochure_context
from app.services.brochure.design import Palette, SignatureDesign, TypeScale, cover_title_size
from app.services.brochure.photos import PhotoDetail, effective_dpi, object_position, rate_dpi
from app.services.brochure.signature import (
    MAX_ROUTE_STOPS,
    build_signature_plan,
    route_rows,
    route_stops,
)
from tests.test_brochure_customizer import (
    TODAY,
    _customised_trip,
    _inflated,
    _render,
    _settings,
)
from tests.test_brochures import _auth_headers, _create_trip

IMG = "https://img.example.com"
SECRET = "Supplier Contact Inn"


def _trip(**overrides: object) -> object:
    return _customised_trip(brochure_theme="SIGNATURE_EDITORIAL", **overrides)


def _gallery(count: int, captions: int = 0) -> list[dict[str, str]]:
    return [
        {"url": f"{IMG}/{i}.jpg", "caption": f"Caption {i}" if i < captions else ""}
        for i in range(count)
    ]


def _days(count: int, **fields: object) -> list[dict[str, object]]:
    return [
        {"day": i + 1, "title": f"Walk {i + 1}", "description": "Uphill.", **fields}
        for i in range(count)
    ]


def _plan(trip: object, options: AdminBrochureRequest | None = None, **kwargs: object) -> dict:
    context, images = build_brochure_context(
        trip=trip,  # type: ignore[arg-type]
        batches=[],
        settings_row=kwargs.pop("settings_row", _settings()),  # type: ignore[arg-type]
        reviews=[],
        options=options or AdminBrochureRequest(),
        site_url="https://rawescape.in",
        today=TODAY,
        is_custom_quote=False,
        **kwargs,  # type: ignore[arg-type]
    )
    return build_signature_plan(context, images)


# ---------------------------------------------------------------- design tokens


def test_faint_text_colours_and_out_of_range_sizes_are_rejected() -> None:
    with pytest.raises(ValidationError, match="contrast"):
        Palette(stone="#B9BDB9")
    with pytest.raises(ValidationError):
        TypeScale(body_editorial=8)
    css = SignatureDesign().css(accent="#AA0000")
    assert "--forest: #163C35;" in css and "--champagne: #AA0000;" in css


def test_cover_title_shrinks_for_long_titles_and_long_words() -> None:
    sizes = [
        cover_title_size(title, line_width_mm=174)
        for title in ("Kedarkantha", "Hampta Pass and Chandratal", "Word " * 20)
    ]
    assert sizes == sorted(sizes, reverse=True) and sizes[0] == 76
    assert cover_title_size("Thiruvananthapuramagasthyarkoodam", line_width_mm=174) < 48


# ---------------------------------------------------------------- photos


def test_effective_dpi_uses_the_side_that_limits_the_crop() -> None:
    assert effective_dpi(1920, 1280, 210, 297) == 109
    assert effective_dpi(2480, 3508, 210, 297) == 299
    ratings = [rate_dpi(v) for v in (250, 249, 180, 179, 140, 139, 100, 99)]
    assert ratings == [
        "excellent",
        "good",
        "good",
        "acceptable",
        "acceptable",
        "limited",
        "limited",
        "low",
    ]


def test_focal_points_reach_every_template_and_default_to_the_centre() -> None:
    assert object_position(None, None) == "50% 50%"
    trip_args = {"cover_image_url": f"{IMG}/cover.jpg", "gallery_images": _gallery(2)}
    details = {f"{IMG}/cover.jpg": PhotoDetail(focal_x=0.2, focal_y=0.755)}
    for key in BROCHURE_TEMPLATES:
        context, images = build_brochure_context(
            trip=_customised_trip(brochure_theme=key.upper(), **trip_args),  # type: ignore[arg-type]
            batches=[],
            settings_row=_settings(),  # type: ignore[arg-type]
            reviews=[],
            options=AdminBrochureRequest(),
            site_url="https://rawescape.in",
            today=TODAY,
            is_custom_quote=False,
            photo_details=details,
        )
        html = renderer.render_brochure_html(context, images, for_pdf=False)
        assert "object-position: 20% 75.5%" in html, key
        assert "object-position: 50% 50%" in html, key


def test_focal_point_override_applies_to_one_document() -> None:
    options = AdminBrochureRequest.model_validate({"coverFocalPoint": {"x": 1, "y": 0}})
    _, html = _render(_trip(cover_image_url=f"{IMG}/cover.jpg"), options)
    assert "object-position: 100% 0%" in html
    with pytest.raises(ValidationError):
        AdminBrochureRequest.model_validate({"coverFocalPoint": {"x": 1.2, "y": 0}})


def test_embedded_photos_keep_their_focal_point_and_caption(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(
        renderer,
        "fetch_images",
        lambda urls: {u: None if u.endswith("1.jpg") else f"data:image/png,{u[-5]}" for u in urls},
    )
    context, images = build_brochure_context(
        trip=_trip(cover_image_url=f"{IMG}/c.jpg", gallery_images=_gallery(3, captions=3)),  # type: ignore[arg-type]
        batches=[],
        settings_row=_settings(),  # type: ignore[arg-type]
        reviews=[],
        options=AdminBrochureRequest(),
        site_url="https://rawescape.in",
        today=TODAY,
        is_custom_quote=False,
        photo_details={f"{IMG}/2.jpg": PhotoDetail(focal_x=0.1, focal_y=0.9)},
    )
    html = renderer.render_brochure_html(context, images, for_pdf=True)
    assert "object-position: 10% 90%" in html
    assert "Caption 0" in html and "Caption 2" in html
    # A photo that could not be fetched takes its caption with it.
    assert "Caption 1" not in html and "https://img.example.com" not in html


# ---------------------------------------------------------------- page plan


def test_no_photo_is_used_twice() -> None:
    for count, captions, days in ((14, 6, 7), (14, 0, 14), (4, 4, 5), (1, 0, 2), (0, 0, 3)):
        plan = _plan(
            _trip(
                cover_image_url=f"{IMG}/cover.jpg",
                gallery_images=_gallery(count, captions),
                itinerary=_days(days),
            )
        )
        used = [p.src for p in plan["placements"]]
        assert len(used) == len(set(used))


@pytest.mark.parametrize("count", range(7))
def test_moments_adapt_to_the_number_of_captioned_photos(count: int) -> None:
    plan = _plan(_trip(gallery_images=_gallery(count, count)))
    assert sum(len(row) for row in plan["moment_rows"]) == count
    for row in plan["moment_rows"]:
        assert sum(item["width_mm"] for item in row) <= 170


def test_photos_without_captions_never_become_moments() -> None:
    _, html = _render(_trip(gallery_images=_gallery(5)), AdminBrochureRequest())
    assert "Moments along the way" not in html


def test_density_follows_the_number_of_days_unless_chosen() -> None:
    assert _plan(_trip(itinerary=_days(7)))["density"] == "editorial"
    assert _plan(_trip(itinerary=_days(14)))["density"] == "compact"
    chosen = AdminBrochureRequest(itinerary_density="editorial")
    assert _plan(_trip(itinerary=_days(14)), chosen)["density"] == "editorial"


def test_saved_cover_layout_picks_the_signature_cover() -> None:
    photo = {"cover_image_url": f"{IMG}/cover.jpg"}
    assert _plan(_trip(brochure_cover_layout="FULL_BLEED", **photo))["cover"] == "cinematic"
    assert _plan(_trip(brochure_cover_layout="EDITORIAL_COLLAGE", **photo))["cover"] == "editorial"
    assert _plan(_trip(cover_image_url=None, gallery_images=[]))["cover"] == "plain"


def test_missing_cover_borrows_a_gallery_photo_once() -> None:
    for captions in (0, 3):
        plan = _plan(
            _trip(
                cover_image_url=None,
                brochure_cover_layout="FULL_BLEED",
                gallery_images=_gallery(3, captions),
            )
        )
        assert plan["cover"] == "cinematic"
        used = [p.src for p in plan["placements"]]
        assert used[0] == plan["cover_photo"]
        assert len(used) == len(set(used))


def test_route_uses_saved_places_in_order_then_the_route_label() -> None:
    def day(*places: str) -> dict[str, object]:
        return {"places": list(places)}

    assert route_stops([day("Sankri", "Juda"), day("Juda", "Base"), day("Sankri")], None) == [
        "Sankri",
        "Juda",
        "Base",
        "Sankri",
    ]
    assert route_stops([], "Srinagar → Gulmarg → Pahalgam") == ["Srinagar", "Gulmarg", "Pahalgam"]
    assert route_stops([day("Sankri")], "One place only") == []
    long_days = [day(f"A{i}", f"B{i}", f"C{i}") for i in range(10)]
    assert 2 <= len(route_stops(long_days, None)) <= MAX_ROUTE_STOPS
    rows = route_rows([f"Stop {i}" for i in range(9)])
    assert [len(row["stops"]) for row in rows] == [5, 4]
    assert rows[0]["stops"][0]["edge"] and rows[-1]["stops"][-1]["edge"]


def test_route_reads_start_waypoints_and_end_from_the_itinerary() -> None:
    itinerary = _days(
        1, start={"name": "Sankri"}, end={"name": "Juda"}, waypoints=[{"name": "Ridge"}, {}]
    )
    _, html = _render(_trip(itinerary=itinerary), AdminBrochureRequest())
    route = html[html.index('class="route-names"') :]
    assert route.index("Sankri") < route.index("Ridge") < route.index("Juda")
    assert "Illustrative route, not to scale" in html


# ---------------------------------------------------------------- closing page


@pytest.mark.parametrize(
    ("kwargs", "settings", "mode", "label"),
    [
        ({}, {}, "booking", "Book now"),
        ({"booking_open": False}, {}, "booking", "View trip"),
        (
            {"page_is_public": False},
            {"whatsapp_url": "https://wa.me/910000000000"},
            "enquiry",
            "Enquire on WhatsApp",
        ),
        ({"page_is_public": False}, {}, "contact", None),
        (
            {"page_is_public": False},
            {
                "contact_phone": None,
                "contact_email": None,
                "brochure_phones": [],
                "brochure_email": None,
            },
            "brand",
            None,
        ),
    ],
)
def test_closing_page_matches_what_the_customer_can_do(
    kwargs: dict, settings: dict, mode: str, label: str | None
) -> None:
    closing = _plan(_trip(), settings_row=_settings(**settings), **kwargs)["closing"]
    assert (closing["mode"], closing["label"]) == (mode, label)


# ---------------------------------------------------------------- hotel disclosure


def _hotel(**fields: object) -> dict[str, object]:
    return {
        "city": "Manali",
        "nights": 2,
        "property_name": SECRET,
        "property_category": "Boutique lodge",
        "description": "By the river.",
        "image_url": f"{IMG}/hotel.jpg",
        "check_in": "2 PM",
        **fields,
    }


def test_old_hotel_rows_default_to_category_only() -> None:
    row = public_hotel_rows([{"city": "Manali", "nights": 2, "propertyName": SECRET}])[0]
    assert row["name"] == "" and SECRET not in json.dumps(row)


def test_disclosure_controls_name_photo_and_times() -> None:
    category, indicative, confirmed = public_hotel_rows(
        [
            _hotel(display_name="Pine Lodge"),
            _hotel(display_name="Pine Lodge", disclosure="INDICATIVE"),
            _hotel(display_name="Pine Lodge", disclosure="CONFIRMED"),
        ]
    )
    assert (category["name"], category["image_url"], category["description"]) == ("", None, "")
    assert category["category"] == "Boutique lodge"
    assert (indicative["name"], indicative["indicative"]) == ("Pine Lodge", True)
    assert indicative["check_in"] == ""
    assert (confirmed["confirmed"], confirmed["check_in"]) == (True, "2 PM")


@pytest.mark.parametrize("template", BROCHURE_TEMPLATES)
@pytest.mark.parametrize("disclosure", ["CATEGORY_ONLY", "INDICATIVE", "CONFIRMED"])
def test_internal_property_name_is_never_printed(template: str, disclosure: str) -> None:
    trip = _trip(hotel_details=[_hotel(disclosure=disclosure)])
    context, html = _render(trip, AdminBrochureRequest(template=template))  # type: ignore[arg-type]
    assert SECRET not in html and "hotel.jpg" not in html
    assert SECRET not in json.dumps(context["trip"], default=str)


def test_indicative_stays_print_the_similar_property_note_once() -> None:
    hotels = [_hotel(display_name="Pine Lodge", disclosure="INDICATIVE")] * 2
    copy = {"similarPropertyNote": "Or a similar stay."}
    for theme in ("SIGNATURE_EDITORIAL", "EMERALD_EXPEDITION"):
        _, html = _render(
            _customised_trip(brochure_theme=theme, hotel_details=hotels),
            AdminBrochureRequest(),
            settings_row=_settings(brochure_copy=copy),
        )
        assert html.count("Or a similar stay.") == 1
    _, confirmed = _render(
        _trip(hotel_details=[_hotel(display_name="Pine Lodge", disclosure="CONFIRMED")]),
        AdminBrochureRequest(),
    )
    assert "similar property" not in confirmed


def test_hotel_photo_must_be_a_safe_address() -> None:
    with pytest.raises(ValidationError):
        HotelDetailSchema(city="Manali", image_url="http://169.254.169.254/latest")


# ---------------------------------------------------------------- copy


def test_brochure_copy_falls_back_to_defaults() -> None:
    assert resolve_brochure_copy(None) == BrochureCopySchema()
    assert resolve_brochure_copy({"closing_heading": "x" * 500}) == BrochureCopySchema()
    mixed = resolve_brochure_copy({"closingHeading": " Come along ", "introHeading": " "})
    assert mixed.closing_heading == "Come along"
    assert mixed.intro_heading == BrochureCopySchema().intro_heading


def test_customer_text_is_escaped() -> None:
    _, html = _render(
        _trip(title="<script>alert(1)</script>", gallery_images=_gallery(0)),
        AdminBrochureRequest(prepared_for="<b>Anika</b>"),
        is_custom_quote=True,
    )
    assert "<script>" not in html and "<b>Anika" not in html


# ---------------------------------------------------------------- real PDFs


def test_signature_pdf_has_a_working_booking_link_and_no_near_empty_last_page() -> None:
    trip = _trip(itinerary=_days(5), cancellation_policy="\n\n".join(["Refund rule."] * 6))
    _, html = _render(trip, AdminBrochureRequest(show_packing_list=True))
    pdf = renderer.html_to_pdf(html)
    assert b"https://rawescape.in/destinations/kedarkantha" in _inflated(pdf)
    document = renderer.layout_pdf(html, renderer.PDF_EXPORT_PROFILES["standard"])
    assert renderer._last_flow_page_fill(document) >= renderer.MIN_LAST_PAGE_FILL


def test_nearly_empty_last_page_is_laid_out_again_with_less_space() -> None:
    html = (
        "<style>@page flow { size: 100mm 100mm; margin: 0 } body { margin: 0 } main { page: flow }"
        " div { height: 52mm } body[data-fit='tight'] div { height: 49mm }</style>"
        '<body data-fit="normal"><main><div>One</div><div>Two</div></main></body>'
    )
    document = renderer.layout_pdf(html, renderer.PDF_EXPORT_PROFILES["standard"])
    assert len(document.pages) == 1


def test_a_very_long_day_continues_on_the_next_page() -> None:
    long_text = "\n".join(["Walk along the ridge and rest at the spring. " * 8] * 14)
    trip = _trip(itinerary=[{"day": 1, "title": "Ridge " * 30, "description": long_text}])
    _, html = _render(trip, AdminBrochureRequest())
    assert "day--long" in html
    document = renderer.layout_pdf(html, renderer.PDF_EXPORT_PROFILES["standard"])
    assert len(document.pages) >= 4


# ---------------------------------------------------------------- API


@pytest.mark.asyncio
async def test_saved_hotel_fields_settings_copy_and_media_focal_point_round_trip(
    client: AsyncClient, db_session: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.SUPER_ADMIN)
    trip = await _create_trip(
        client,
        headers,
        brochureTheme="SIGNATURE_EDITORIAL",
        hotelDetails=[
            {
                "city": "Samse",
                "nights": 1,
                "propertyName": SECRET,
                "displayName": "Hill Home",
                "disclosure": "INDICATIVE",
                "amenities": [" Hot water ", "Hot water"],
            }
        ],
    )
    saved = trip["hotelDetails"][0]
    assert saved["propertyName"] == SECRET and saved["amenities"] == ["Hot water"]

    settings = await client.put(
        "/api/admin/settings",
        headers=headers,
        json={"siteTitle": "Raw Escape", "brochureCopy": {"closingHeading": "See you there"}},
    )
    assert settings.status_code == 200, settings.text
    assert settings.json()["brochureCopy"]["closingHeading"] == "See you there"
    assert settings.json()["brochureCopy"]["introHeading"]

    asset = MediaAsset(
        object_key="public/trip_cover/n.jpg",
        url="https://images.example.com/netravathi.jpg",
        content_type="image/jpeg",
        size=10,
        width=1800,
        height=2600,
    )
    db_session.add(asset)
    await db_session.commit()
    url = f"/api/admin/media/{asset.id}"
    for bad in ({"focalX": 0.3}, {"focalX": 0.3, "focalY": 1.5}, {"focalX": 0.3, "focalY": None}):
        assert (await client.patch(url, headers=headers, json=bad)).status_code == 422, bad
    ok = await client.patch(url, headers=headers, json={"focalX": 0.3, "focalY": 0.7})
    assert (ok.json()["focalX"], ok.json()["focalY"]) == (0.3, 0.7)

    preview = await client.post(
        f"/api/admin/trips/{trip['id']}/brochure/preview", headers=headers, json={}
    )
    assert preview.status_code == 200, preview.text
    assert "object-position: 30% 70%" in preview.text
    assert "See you there" in preview.text and "Hill Home" in preview.text
    assert SECRET not in preview.text

    # The public trip page never carries hotel rows at all.
    public = await client.get("/api/public/trips/netravathi-peak")
    assert public.status_code == 200
    assert SECRET not in public.text and "hotelDetails" not in public.json()

    reset = await client.patch(url, headers=headers, json={"focalX": None, "focalY": None})
    assert reset.json()["focalX"] is None


def test_images_without_stays_stay_compatible() -> None:
    images = BrochureImages(cover="https://a.example.com/x.jpg")
    assert images.all_urls() == ["https://a.example.com/x.jpg"]
    assert renderer.photo_position(images.cover) == "50% 50%"
    assert renderer.photo_position(SimpleNamespace()) == "50% 50%"
