"""Brochure quality checks, draft booking links, export profile cache, and PDF readiness."""

import logging
import sys
from datetime import date, timedelta
from types import SimpleNamespace

import pytest
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import AdminRoleSlug, MediaAsset
from app.schemas.brochure import AdminBrochureRequest
from app.services.brochure import renderer
from app.services.brochure.context import build_brochure_context
from app.services.brochure.photos import PhotoDetail
from app.services.brochure.quality import assess_photos, check_brochure
from tests.test_brochures import _auth_headers, _create_trip, _fake_batch, _fake_trip

TODAY = date(2026, 12, 8)
COVER = "https://images.example.com/cover.jpg"


def _settings(**overrides: object) -> SimpleNamespace:
    values: dict[str, object] = {
        "site_title": "Raw Escape",
        "tagline": "",
        "footer_summary": "",
        "contact_email": "hello@rawescape.in",
        "contact_phone": "+91 98470 00000",
        "whatsapp_url": None,
        "social_links": [],
        "logo_url": None,
        "trust_badges": [],
        "brochure_terms_and_conditions": ["Carry ID."],
        "brochure_cancellation_policy": {"intro": "Ask us.", "items": ["30 days: 90%"]},
        "brochure_phones": ["+91 98470 00000"],
        "brochure_email": "trips@rawescape.in",
        "brochure_website": "https://rawescape.in",
        "brochure_watermark_opacity": 0.06,
    }
    values.update(overrides)
    return SimpleNamespace(**values)


def _complete_trip(**overrides: object) -> SimpleNamespace:
    values: dict[str, object] = {
        "cover_image_url": "https://images.example.com/cover.jpg",
        "gallery_images": [
            {"url": f"https://images.example.com/g{i}.jpg"} for i in range(7)
        ],
        "itinerary": [
            {"day": 1, "title": "Start", "description": "Walk."},
            {"day": 2, "title": "Summit", "description": "Climb."},
        ],
        "brochure_tagline": "Above the clouds",
        "trip_highlights": [{"icon": "mountain", "label": "Max altitude", "value": "12,500 ft"}],
        "inclusions": ["Meals"],
        "exclusions": ["Flights"],
        "hotel_details": [
            {"city": "Sankri", "nights": 1, "propertyName": "Camp", "roomBasis": "Twin"}
        ],
    }
    values.update(overrides)
    return _fake_trip(**values)


def _run_check(
    trip: SimpleNamespace | None = None,
    *,
    options: AdminBrochureRequest | None = None,
    settings_row: SimpleNamespace | None = None,
    batches: list[SimpleNamespace] | None = None,
    page_is_public: bool = True,
    booking_open: bool = True,
    photo_details: dict[str, PhotoDetail] | None = None,
) -> list:
    trip_obj = trip or _complete_trip()
    opts = options or AdminBrochureRequest()
    settings = _settings() if settings_row is None else settings_row
    batch_list = [_fake_batch(10)] if batches is None else batches
    context, images = build_brochure_context(
        trip=trip_obj,  # type: ignore[arg-type]
        batches=batch_list,  # type: ignore[list-item]
        settings_row=settings,  # type: ignore[arg-type]
        reviews=[],
        options=opts,
        site_url="https://rawescape.in",
        today=TODAY,
        is_custom_quote=False,
        page_is_public=page_is_public,
        booking_open=booking_open,
        photo_details=photo_details,
    )
    return check_brochure(
        trip=trip_obj,  # type: ignore[arg-type]
        context=context,
        images=images,
        options=opts,
        today=TODAY,
        photo_quality=assess_photos(context, images),
    )


def _codes(issues: list) -> set[str]:
    return {issue.code for issue in issues}


def test_clean_published_trip_has_no_issues() -> None:
    issues = _run_check(photo_details={COVER: PhotoDetail(2100, 2970)})
    assert issues == []


def test_all_quality_checks_fire_with_expected_severities() -> None:
    trip = _complete_trip(
        cover_image_url=None,
        gallery_images=[{"url": "https://images.example.com/g1.jpg"}],
        itinerary=[
            {"day": 1, "title": "Start", "description": "Walk."},
            {"day": 3, "title": "Skip", "description": "Jump."},
        ],
        hotel_details=[
            {"city": "Sankri", "nights": 4, "propertyName": "Camp", "roomBasis": "Twin"}
        ],
        inclusions=[],
        exclusions=[],
    )
    no_contact_settings = _settings(
        contact_phone=None,
        contact_email=None,
        brochure_phones=[],
        brochure_email=None,
        brochure_terms_and_conditions=[],
        brochure_cancellation_policy=None,
    )
    options = AdminBrochureRequest(
        quote_valid_until=TODAY - timedelta(days=1),
        custom_batch_dates=[
            {"start_date": TODAY - timedelta(days=2), "end_date": TODAY + timedelta(days=2)}
        ],
    )
    issues = _run_check(
        trip,
        options=options,
        settings_row=no_contact_settings,
        batches=[],
        page_is_public=False,
    )
    by_code = {i.code: i.severity for i in issues}
    assert by_code["quote_expired"] == "blocking"
    assert by_code["contact_missing"] == "warning"
    assert by_code["itinerary_day_gap"] == "warning"
    assert by_code["hotel_nights_mismatch"] == "warning"
    assert by_code["inclusions_missing"] == "warning"
    assert by_code["cover_missing"] == "warning"
    assert by_code["proposed_departure_past"] == "warning"
    assert by_code["terms_missing"] == "warning"
    assert by_code["page_not_public"] == "warning"
    assert by_code["photos_repeat"] == "suggestion"

    missing_itinerary_and_batches = _run_check(
        _complete_trip(itinerary=[]),
        batches=[],
        photo_details={COVER: PhotoDetail(800, 600)},
    )
    by_code_2 = {i.code: i.severity for i in missing_itinerary_and_batches}
    assert by_code_2["itinerary_missing"] == "warning"
    assert by_code_2["no_departures"] == "warning"
    assert by_code_2["cover_low_resolution"] == "warning"


def test_wide_cover_is_judged_by_its_height_after_the_crop() -> None:
    # 1920 px wide looks plenty, but only 1280 px cover the 297 mm page height: 109 DPI.
    issues = _run_check(photo_details={COVER: PhotoDetail(1920, 1280)})
    found = [i for i in issues if i.code == "cover_low_resolution"]
    assert [i.severity for i in found] == ["suggestion"]
    assert "109 DPI" in found[0].message


def test_unknown_cover_size_is_not_judged() -> None:
    issues = _run_check()
    assert "cover_low_resolution" not in _codes(issues)


@pytest.mark.parametrize(
    ("template", "cover_layout"),
    [
        ("emerald_expedition", "EDITORIAL_COLLAGE"),
        ("emerald_expedition", "FULL_BLEED"),
        ("editorial_heritage", "EDITORIAL_COLLAGE"),
    ],
)
def test_draft_trip_omits_qr_and_booking_url_while_published_keeps_both(
    template: str, cover_layout: str
) -> None:
    trip = _complete_trip(brochure_cover_layout=cover_layout)
    options = AdminBrochureRequest(template=template, cover_layout=cover_layout)  # type: ignore[arg-type]

    draft_ctx, draft_imgs = build_brochure_context(
        trip=trip,  # type: ignore[arg-type]
        batches=[_fake_batch(10)],  # type: ignore[list-item]
        settings_row=_settings(),  # type: ignore[arg-type]
        reviews=[],
        options=options,
        site_url="https://rawescape.in",
        today=TODAY,
        is_custom_quote=False,
        page_is_public=False,
    )
    assert draft_ctx["booking_url"] is None
    assert draft_ctx["show"]["booking_qr"] is False
    draft_html = renderer.render_brochure_html(draft_ctx, draft_imgs, for_pdf=False)
    assert "https://rawescape.in/destinations/kedarkantha" not in draft_html
    assert "Book now" not in draft_html
    assert "data:image/svg+xml" not in draft_html
    assert "tel:+919847000000" in draft_html or "+91 98470 00000" in draft_html
    assert "trips@rawescape.in" in draft_html or "hello@rawescape.in" in draft_html

    pub_ctx, pub_imgs = build_brochure_context(
        trip=trip,  # type: ignore[arg-type]
        batches=[_fake_batch(10)],  # type: ignore[list-item]
        settings_row=_settings(),  # type: ignore[arg-type]
        reviews=[],
        options=options,
        site_url="https://rawescape.in",
        today=TODAY,
        is_custom_quote=False,
        page_is_public=True,
    )
    assert pub_ctx["booking_url"] == "https://rawescape.in/destinations/kedarkantha"
    assert pub_ctx["show"]["booking_qr"] is True
    pub_html = renderer.render_brochure_html(pub_ctx, pub_imgs, for_pdf=False)
    assert "https://rawescape.in/destinations/kedarkantha" in pub_html
    assert "data:image/svg+xml" in pub_html


def test_pdf_cache_keeps_export_profiles_apart(monkeypatch: pytest.MonkeyPatch) -> None:
    calls: list[dict[str, object]] = []

    class FakeHTML:
        def __init__(self, **kwargs: object) -> None:
            self.kwargs = kwargs

        def render(self, **kwargs: object) -> "FakeHTML":
            return self

        def write_pdf(self, **kwargs: object) -> bytes:
            calls.append(kwargs)
            return f"%PDF-{kwargs['dpi']}".encode()

    monkeypatch.setattr("weasyprint.HTML", FakeHTML)
    renderer.pdf_cache.clear()

    html = "<html><body><p>hi</p></body></html>"
    wa = renderer.html_to_pdf(html, "whatsapp")
    std = renderer.html_to_pdf(html, "standard")
    prn = renderer.html_to_pdf(html, "print")

    assert wa == b"%PDF-110"
    assert std == b"%PDF-170"
    assert prn == b"%PDF-300"
    assert len(calls) == 3
    assert renderer.html_to_pdf(html, "whatsapp") is wa
    assert len(calls) == 3


def test_readiness_failure_hides_exception_text(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    secret_msg = "libsecret.so.99 missing at /private/path"

    class BrokenHTML:
        def __init__(self, **kwargs: object) -> None:
            raise OSError(secret_msg)

    monkeypatch.setattr("weasyprint.HTML", BrokenHTML)
    renderer.clear_readiness_cache()

    with caplog.at_level(logging.WARNING):
        assert renderer.pdf_renderer_status() == "render_failed"

    assert [getattr(r, "error", None) for r in caplog.records] == ["OSError"]
    assert secret_msg not in caplog.text


@pytest.mark.asyncio
async def test_telemetry_hides_pdf_readiness_exception_text(
    client: AsyncClient,
    db_session: AsyncSession,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    secret_msg = "sensitive-native-lib-error"

    class BrokenHTML:
        def __init__(self, **kwargs: object) -> None:
            raise OSError(secret_msg)

    monkeypatch.setattr("weasyprint.HTML", BrokenHTML)
    renderer.clear_readiness_cache()

    headers = await _auth_headers(
        db_session, role_slug=AdminRoleSlug.SUPER_ADMIN, can_view_devops=True
    )
    res = await client.get("/api/system/telemetry", headers=headers)
    assert res.status_code == 200
    body = res.json()
    assert body["pdfRendererStatus"] == "render_failed"
    assert secret_msg not in res.text

    pub = await client.get("/api/system/status")
    assert pub.status_code == 200
    assert "pdfRendererStatus" not in pub.json()


@pytest.mark.asyncio
async def test_check_route_rbac_404_and_media_width_lookup(
    client: AsyncClient,
    db_session: AsyncSession,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    super_headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.SUPER_ADMIN)
    finance_headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.FINANCE_MANAGER)
    content_headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.CONTENT_MANAGER)
    trip = await _create_trip(client, super_headers, isPublished=False)

    db_session.add(
        MediaAsset(
            object_key="public/trip_cover/netravathi.jpg",
            url="https://images.example.com/netravathi.jpg",
            content_type="image/jpeg",
            size=1024,
            width=900,
            height=600,
        )
    )
    await db_session.commit()

    def forbid_pdf(*args: object, **kwargs: object) -> bytes:
        raise AssertionError("check route must not render PDFs")

    monkeypatch.setattr(renderer, "html_to_pdf", forbid_pdf)

    url = f"/api/admin/trips/{trip['id']}/brochure/check"
    assert (await client.post(url, json={})).status_code == 401
    assert (await client.post(url, headers=finance_headers, json={})).status_code == 403
    assert (
        await client.post(
            "/api/admin/trips/00000000-0000-0000-0000-000000000000/brochure/check",
            headers=content_headers,
            json={},
        )
    ).status_code == 404

    res = await client.post(
        url,
        headers=content_headers,
        json={"quoteValidUntil": "2020-01-01"},
    )
    assert res.status_code == 200
    assert res.headers["cache-control"] == "no-store"
    body = res.json()
    assert body["canExport"] is False
    codes = {i["code"] for i in body["issues"]}
    assert "quote_expired" in codes
    assert "page_not_public" in codes
    assert "cover_low_resolution" in codes
    cover = body["images"][0]
    assert (cover["placement"], cover["effectiveDpi"], cover["rating"]) == ("Cover", 51, "low")


def test_not_bookable_and_missing_content_are_flagged() -> None:
    issues = _run_check(
        _complete_trip(hotel_details=[], trip_highlights=[], brochure_tagline=None),
        booking_open=False,
    )
    severities = {i.code: i.severity for i in issues}
    assert severities["not_bookable"] == "warning"
    assert severities["hotels_missing"] == "warning"
    assert severities["tagline_missing"] == "suggestion"
    assert severities["highlights_missing"] == "suggestion"
    assert "page_not_public" not in severities


def test_missing_fonts_and_libraries_are_told_apart(monkeypatch: pytest.MonkeyPatch) -> None:
    renderer.clear_readiness_cache()
    monkeypatch.setitem(sys.modules, "weasyprint", None)
    assert renderer.pdf_renderer_status() == "libraries_missing"

    renderer.clear_readiness_cache()
    monkeypatch.setattr(renderer, "_FONT_FACES", (("Gone", "Gone.ttf", "400", "100%"),))
    assert renderer.pdf_renderer_status() == "fonts_missing"
    renderer.clear_readiness_cache()


def _links(template: str, *, public: bool, open_: bool, whatsapp: str | None) -> tuple[str, set]:
    """Rendered HTML plus the hyperlinks WeasyPrint writes into the real PDF."""
    from weasyprint import HTML

    context, images = build_brochure_context(
        trip=_complete_trip(cover_image_url=None, gallery_images=[]),  # type: ignore[arg-type]
        batches=[_fake_batch(10)],  # type: ignore[list-item]
        settings_row=_settings(whatsapp_url=whatsapp),  # type: ignore[arg-type]
        reviews=[],
        options=AdminBrochureRequest(template=template),  # type: ignore[arg-type]
        site_url="https://rawescape.in",
        today=TODAY,
        is_custom_quote=False,
        page_is_public=public,
        booking_open=open_,
    )
    html = renderer.render_brochure_html(context, images, for_pdf=True)
    document = HTML(string=html, url_fetcher=renderer._restricted_url_fetcher()).render()
    return html, {link[1] for page in document.pages for link in page.links}


@pytest.mark.parametrize("template", ["emerald_expedition", "editorial_heritage"])
def test_pdf_links_follow_trip_visibility(template: str) -> None:
    whatsapp = "https://wa.me/919847000000"
    html, links = _links(template, public=False, open_=False, whatsapp=whatsapp)
    assert not any("/destinations/" in str(link) for link in links)
    assert whatsapp in links
    assert "Book now" not in html and "Scan to" not in html

    html, links = _links(template, public=False, open_=False, whatsapp="http://insecure.test")
    assert "Enquire on WhatsApp" not in html

    html, _ = _links(template, public=True, open_=False, whatsapp=whatsapp)
    assert "Scan to view the trip" in html
    assert "Book now" not in html and "Enquire on WhatsApp" not in html

    html, links = _links(template, public=True, open_=True, whatsapp=whatsapp)
    assert "Scan to" in html and "Scan to view the trip" not in html


@pytest.mark.asyncio
async def test_hidden_trip_exports_for_staff_only(
    client: AsyncClient, db_session: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    from app.services.brochure import service

    rendered: list[str] = []

    def capture(html: str, profile: str = "standard") -> bytes:
        rendered.append(html)
        return b"%PDF-stub"

    monkeypatch.setattr(service, "html_to_pdf", capture)
    headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.SUPER_ADMIN)
    trip = await _create_trip(client, headers, isPublished=False)
    res = await client.post(
        f"/api/admin/trips/{trip['id']}/brochure.pdf", headers=headers, json={}
    )
    assert res.status_code == 200
    assert f"/destinations/{trip['slug']}" not in rendered[0]
    public = await client.get(f"/api/public/trips/{trip['slug']}/brochure.pdf")
    assert public.status_code == 404


def test_every_magazine_booking_button_is_clickable_in_the_pdf() -> None:
    """WeasyPrint silently drops links on flex items, which once left "Book now" dead."""
    from weasyprint import HTML

    context, images = build_brochure_context(
        trip=_complete_trip(cover_image_url=None, gallery_images=[]),  # type: ignore[arg-type]
        batches=[],
        settings_row=_settings(),  # type: ignore[arg-type]
        reviews=[],
        options=AdminBrochureRequest(show_booking_qr=False, cover_layout="EDITORIAL_COLLAGE"),
        site_url="https://rawescape.in",
        today=TODAY,
        is_custom_quote=False,
    )
    html = renderer.render_brochure_html(context, images, for_pdf=True)
    document = HTML(string=html, url_fetcher=renderer._restricted_url_fetcher()).render()
    pages = [
        number
        for number, page in enumerate(document.pages)
        if any("/destinations/" in str(link[1]) for link in page.links)
    ]
    assert html.count("Book now") == 2
    assert len(pages) == 2


@pytest.mark.asyncio
async def test_identical_requests_share_one_render(monkeypatch: pytest.MonkeyPatch) -> None:
    import asyncio
    import time

    from app.services.brochure import service

    rendered: list[str] = []

    def slow_render(html: str, profile: str = "standard") -> bytes:
        rendered.append(f"{profile}:{html}")
        time.sleep(0.05)
        pdf = f"%PDF {profile} {html}".encode()
        renderer.pdf_cache.set(renderer.pdf_cache_key(html, profile), pdf)
        return pdf

    monkeypatch.setattr(service, "html_to_pdf", slow_render)
    same = await asyncio.gather(*(service._to_pdf("<p>dedupe</p>") for _ in range(4)))
    assert len(set(same)) == 1
    assert rendered == ["standard:<p>dedupe</p>"]

    other = await service._to_pdf("<p>dedupe</p>", "whatsapp")
    assert other != same[0]
    assert len(rendered) == 2


@pytest.mark.asyncio
async def test_a_failed_render_does_not_block_the_next_request(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from app.services.brochure import service

    def broken(html: str, profile: str = "standard") -> bytes:
        raise RuntimeError("render failed")

    monkeypatch.setattr(service, "html_to_pdf", broken)
    with pytest.raises(RuntimeError):
        await service._to_pdf("<p>broken</p>")
    monkeypatch.setattr(service, "html_to_pdf", lambda html, profile: b"%PDF ok")
    assert await service._to_pdf("<p>broken</p>") == b"%PDF ok"
