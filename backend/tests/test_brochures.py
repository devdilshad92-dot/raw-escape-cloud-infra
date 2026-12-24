"""Brochure generator: data mapping, SSRF guards, renderer sandboxing, and API access rules.

No test touches the network: remote image fetching is replaced with a recorder, and the
image fetcher's own tests use a fake DNS resolver that only returns non-public addresses.
"""

from datetime import UTC, date, datetime, timedelta
from types import SimpleNamespace

import pytest
from httpx import AsyncClient
from pydantic import ValidationError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import create_access_token, hash_password
from app.models import AdminRoleSlug, AdminUser
from app.schemas.brochure import AdminBrochureRequest
from app.services.admin_auth import ensure_default_roles
from app.services.brochure import image_fetch, renderer, service
from app.services.brochure.context import absolute_image_url, build_brochure_context
from tests.trail_details import WEATHER_LOCATION

TODAY = date(2026, 12, 8)


@pytest.fixture(autouse=True)
def no_remote_images(monkeypatch: pytest.MonkeyPatch) -> list[list[str | None]]:
    """Record image URLs the renderer asks for and resolve none of them."""
    calls: list[list[str | None]] = []

    def fake_fetch(urls: list[str | None]) -> dict[str, str | None]:
        calls.append(list(urls))
        return {u: None for u in urls if u}

    monkeypatch.setattr(renderer, "fetch_images", fake_fetch)
    image_fetch.image_cache.clear()
    renderer.pdf_cache.clear()
    return calls


async def _auth_headers(
    db: AsyncSession, *, role_slug: AdminRoleSlug, can_view_devops: bool = False
) -> dict[str, str]:
    roles = await ensure_default_roles(db)
    role = roles[role_slug.value]
    suffix = "-devops" if can_view_devops else ""
    user = AdminUser(
        email=f"{role_slug.value}{suffix}@rawescape.in",
        full_name=role.name,
        password_hash=hash_password("AdminPass123!"),
        role_id=role.id,
        can_view_devops=can_view_devops,
    )
    db.add(user)
    await db.commit()
    token, _ = create_access_token(
        subject=str(user.id),
        role=role.slug,
        permissions=list(role.permissions or []),
    )
    return {"Authorization": f"Bearer {token}"}


def _trip_payload(**overrides: object) -> dict[str, object]:
    payload: dict[str, object] = {
        "slug": "netravathi-peak",
        "title": "Netravathi Peak Trek",
        "locationSummary": "Chikmagalur, Western Ghats",
        "durationLabel": "2D/1N",
        "difficulty": "Moderate",
        "shortDescription": "Grassland ridges above the clouds.",
        "description": "Day one climbs through shola forest.\n\nDay two is the summit.",
        "basePriceInr": 2599,
        "coverImageUrl": "https://images.example.com/netravathi.jpg",
        "coverImageAlt": "Netravathi Peak",
        "itinerary": [
            {"day": 1, "title": "Base camp", "description": "Walk to camp.", "altitudeFt": 3100}
        ],
        **WEATHER_LOCATION,
        "inclusions": ["Trek leader"],
        "exclusions": ["Insurance"],
        "pickupPoints": [{"name": "Kochi", "time": "21:00"}],
    }
    payload.update(overrides)
    return payload


async def _create_trip(client: AsyncClient, headers: dict[str, str], **overrides: object) -> dict:
    res = await client.post("/api/admin/trips", headers=headers, json=_trip_payload(**overrides))
    assert res.status_code == 201, res.text
    return res.json()


# ---------------------------------------------------------------- context mapping


def _fake_trip(**overrides: object) -> SimpleNamespace:
    values: dict[str, object] = {
        "title": "Kedarkantha Trek",
        "slug": "kedarkantha",
        "location_summary": "Uttarakhand",
        "duration_label": "6D/5N",
        "difficulty": "Moderate",
        "short_description": "Winter summit.",
        "description": "",
        "cover_image_alt": "",
        "cover_image_url": "/media/cover.jpg",
        "gallery_images": [{"url": "http://insecure.example.com/a.jpg"}],
        "base_price_inr": 12000,
        "original_price_inr": 15000,
        "itinerary": [],
        "inclusions": [],
        "exclusions": [],
        "pickup_points": [],
        "packing_list": [],
        "region": None,
        "cancellation_policy": None,
        "brochure_theme": "EMERALD_EXPEDITION",
        "brochure_cover_layout": "EDITORIAL_COLLAGE",
        "route_label": None,
        "brochure_tagline": None,
        "trip_highlights": [],
        "hotel_details": [],
        "brochure_sections": None,
    }
    values.update(overrides)
    return SimpleNamespace(**values)


def _fake_batch(offset: int, **overrides: object) -> SimpleNamespace:
    values: dict[str, object] = {
        "is_published": True,
        "status": "OPEN",
        "start_date": TODAY + timedelta(days=offset),
        "end_date": TODAY + timedelta(days=offset + 5),
        "batch_code": f"KED-{offset}",
        "price_inr": 12000,
        "original_price_inr": None,
        "seats_left": 3,
        "booking_closes_at": None,
    }
    values.update(overrides)
    return SimpleNamespace(**values)


def _review(author: str, trip_title: str) -> SimpleNamespace:
    return SimpleNamespace(
        author_name=author, trip_title=trip_title, rating=5, comment="Great.", is_verified=True
    )


def test_context_uses_live_batches_and_hides_past_or_unpublished() -> None:
    batches = [
        _fake_batch(30),
        _fake_batch(10, seats_left=0, status="FULL"),
        _fake_batch(-20),
        _fake_batch(40, is_published=False),
        _fake_batch(50, status="CLOSED"),
    ]
    context, _ = build_brochure_context(
        trip=_fake_trip(),
        batches=batches,
        settings_row=None,
        reviews=[],
        options=AdminBrochureRequest(),
        site_url="https://rawescape.in",
        today=TODAY,
        is_custom_quote=False,
    )

    assert [b["label"] for b in context["batches"]] == ["KED-10", "KED-30"]
    assert context["batches"][0]["availability"] == "Sold out"
    assert context["batches"][1]["availability"] == "3 seats left"
    assert context["price"]["amount"] == "₹12,000"
    assert context["price"]["original"] == "₹15,000"
    assert context["booking_url"] == "https://rawescape.in/destinations/kedarkantha"


def test_context_marks_a_departure_whose_online_booking_has_closed() -> None:
    context, _ = build_brochure_context(
        trip=_fake_trip(),
        batches=[_fake_batch(10, booking_closes_at=datetime(2020, 1, 1, tzinfo=UTC))],
        settings_row=None,
        reviews=[],
        options=AdminBrochureRequest(),
        site_url="https://rawescape.in",
        today=TODAY,
        is_custom_quote=False,
    )
    assert context["batches"][0]["availability"] == "Bookings closed"


def test_context_quote_overrides_prices_and_computes_group_total() -> None:
    options = AdminBrochureRequest(
        custom_price_inr=10500,
        custom_original_price_inr=12000,
        group_size=8,
        custom_batch_dates=[
            {"start_date": TODAY + timedelta(days=20), "end_date": TODAY + timedelta(days=25)}
        ],
        prepared_for="Team Acme",
    )
    context, _ = build_brochure_context(
        trip=_fake_trip(),
        batches=[_fake_batch(30)],
        settings_row=None,
        reviews=[],
        options=options,
        site_url="https://rawescape.in",
        today=TODAY,
        is_custom_quote=True,
    )

    assert context["price"] == {
        "amount": "₹10,500",
        "original": "₹12,000",
        "is_quote": True,
        "label": "Quoted price",
        "unit": "per person",
        "group_size": 8,
        "group_total": "₹84,000",
        "tiers": [],
    }
    assert context["batches_are_custom"] is True
    assert [b["price"] for b in context["batches"]] == ["₹10,500"]


def test_context_prefers_reviews_for_the_same_trip() -> None:
    reviews = [
        _review("A", "Goa Escape"),
        _review("B", "kedarkantha trek"),
        _review("C", "Wayanad"),
        _review("D", "Kedarkantha Trek"),
    ]
    context, _ = build_brochure_context(
        trip=_fake_trip(),
        batches=[],
        settings_row=None,
        reviews=reviews,
        options=AdminBrochureRequest(),
        site_url="https://rawescape.in",
        today=TODAY,
        is_custom_quote=False,
    )

    assert [r["author"] for r in context["reviews"]] == ["B", "D", "A"]


def test_context_only_keeps_https_images() -> None:
    _, images = build_brochure_context(
        trip=_fake_trip(),
        batches=[],
        settings_row=None,
        reviews=[],
        options=AdminBrochureRequest(),
        site_url="https://rawescape.in",
        today=TODAY,
        is_custom_quote=False,
    )

    assert images.cover == "https://rawescape.in/media/cover.jpg"
    assert images.gallery == []  # the http:// gallery image is dropped


@pytest.mark.parametrize(
    ("value", "site_url", "expected"),
    [
        ("https://cdn.example.com/a.jpg", "http://localhost:3000", "https://cdn.example.com/a.jpg"),
        ("/media/a.jpg", "https://rawescape.in/", "https://rawescape.in/media/a.jpg"),
        ("/media/a.jpg", "http://localhost:3000", None),
        ("//evil.example.com/a.jpg", "https://rawescape.in", None),
        ("file:///etc/passwd", "https://rawescape.in", None),
        ("http://169.254.169.254/latest", "https://rawescape.in", None),
        ("", "https://rawescape.in", None),
    ],
)
def test_absolute_image_url(value: str, site_url: str, expected: str | None) -> None:
    assert absolute_image_url(value, site_url) == expected


# ---------------------------------------------------------------- request validation


@pytest.mark.parametrize(
    "payload",
    [
        {"template": "comic_sans"},
        {"accentColorHex": "red"},
        {"accentColorHex": "#12345"},
        {"coverImageUrl": "http://example.com/a.jpg"},
        {"coverImageUrl": "javascript:alert(1)"},
        {"customOriginalPriceInr": 5000},
        {"customPriceInr": 5000, "customOriginalPriceInr": 5000},
        {"customPriceInr": -1},
        {"groupSize": 0},
        {"customBatchDates": [{"startDate": "2027-01-10", "endDate": "2027-01-09"}]},
        {"customNote": "x" * 1501},
    ],
)
def test_invalid_brochure_options_are_rejected(payload: dict[str, object]) -> None:
    with pytest.raises(ValidationError):
        AdminBrochureRequest.model_validate(payload)


def test_blank_text_options_become_none() -> None:
    options = AdminBrochureRequest.model_validate({"preparedFor": "   ", "customNote": "\n"})
    assert options.prepared_for is None
    assert options.custom_note is None


# ---------------------------------------------------------------- SSRF guards


@pytest.mark.parametrize(
    "addresses",
    [
        ["127.0.0.1"],
        ["10.0.0.5"],
        ["192.168.1.10"],
        ["169.254.169.254"],
        ["::1"],
        ["::ffff:127.0.0.1"],
        ["fd00::1"],
        ["93.184.216.34", "10.0.0.5"],  # one private answer poisons the lookup
        [],
    ],
)
def test_image_fetch_refuses_non_public_addresses(addresses: list[str]) -> None:
    def resolver(host: str, port: int) -> list[str]:
        return addresses

    assert (
        image_fetch.fetch_image_as_data_uri("https://img.example.com/a.jpg", resolver=resolver)
        is None
    )


@pytest.mark.parametrize(
    "url",
    [
        "http://img.example.com/a.jpg",
        "https://img.example.com:8443/a.jpg",
        "https://user:pass@img.example.com/a.jpg",
        "file:///etc/passwd",
        "ftp://img.example.com/a.jpg",
    ],
)
def test_image_fetch_refuses_unsafe_urls_without_resolving(url: str) -> None:
    def resolver(host: str, port: int) -> list[str]:
        raise AssertionError("must not resolve unsafe URLs")

    assert image_fetch.fetch_image_as_data_uri(url, resolver=resolver) is None


def test_renderer_url_fetcher_only_allows_data_and_bundled_assets() -> None:
    fetcher = renderer._restricted_url_fetcher()
    font = renderer.FONTS_DIR / "Mulish-Variable.ttf"

    assert fetcher.fetch(font.as_uri()) is not None
    assert fetcher.fetch("data:text/plain;base64,aGk=") is not None
    for url in (
        "https://example.com/a.png",
        "http://169.254.169.254/latest/meta-data/",
        "file:///etc/passwd",
        f"{renderer.FONTS_DIR.as_uri()}/../../../../core/config.py",
    ):
        with pytest.raises(ValueError):
            fetcher.fetch(url)


# ---------------------------------------------------------------- rendering


def _render_preview(**trip_overrides: object) -> str:
    context, images = build_brochure_context(
        trip=_fake_trip(**trip_overrides),
        batches=[_fake_batch(10)],
        settings_row=None,
        reviews=[_review("A", "Kedarkantha Trek")],
        options=AdminBrochureRequest(prepared_for="<b>Acme</b>"),
        site_url="https://rawescape.in",
        today=TODAY,
        is_custom_quote=True,
    )
    return renderer.render_brochure_html(context, images, for_pdf=False)


def test_preview_escapes_cms_and_admin_text() -> None:
    html = _render_preview(title='<script>alert("x")</script>')

    assert "<script>" not in html
    assert "&lt;script&gt;" in html
    assert "<b>Acme</b>" not in html
    assert "data:font/ttf;base64," in html  # fonts are inlined for the sandboxed preview


def test_pdf_render_embeds_only_bundled_fonts_and_is_cached() -> None:
    context, images = build_brochure_context(
        trip=_fake_trip(),
        batches=[_fake_batch(10)],
        settings_row=None,
        reviews=[],
        options=AdminBrochureRequest(template="midnight_expedition"),
        site_url="https://rawescape.in",
        today=TODAY,
        is_custom_quote=False,
    )
    html = renderer.render_brochure_html(context, images, for_pdf=True)

    assert "data:font/ttf" not in html
    pdf = renderer.html_to_pdf(html)
    assert pdf.startswith(b"%PDF-")
    assert renderer.html_to_pdf(html) is pdf


def test_brochure_filename_is_ascii_and_bounded() -> None:
    assert service.brochure_filename("kedarkantha", None) == "kedarkantha-brochure.pdf"
    name = service.brochure_filename("kedarkantha", 'Ácme "Corp"\r\n' + "x" * 80)
    assert name.isascii()
    assert '"' not in name and "\n" not in name
    assert name.startswith("kedarkantha-brochure-cme-corp-")


# ---------------------------------------------------------------- public API


@pytest.mark.asyncio
async def test_public_brochure_pdf_for_published_trip(
    client: AsyncClient,
    db_session: AsyncSession,
    no_remote_images: list[list[str | None]],
) -> None:
    headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.SUPER_ADMIN)
    await _create_trip(client, headers)

    res = await client.get(
        "/api/public/trips/netravathi-peak/brochure.pdf", params={"template": "alpine_minimal"}
    )

    assert res.status_code == 200
    assert res.headers["content-type"] == "application/pdf"
    assert res.headers["content-disposition"] == (
        'attachment; filename="netravathi-peak-brochure.pdf"'
    )
    assert res.content.startswith(b"%PDF-")
    assert no_remote_images == [["https://images.example.com/netravathi.jpg"]]


@pytest.mark.asyncio
async def test_public_brochure_hides_unpublished_and_unknown_trips(
    client: AsyncClient,
    db_session: AsyncSession,
) -> None:
    headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.SUPER_ADMIN)
    await _create_trip(client, headers, isPublished=False)

    for slug in ("netravathi-peak", "missing-trip"):
        res = await client.get(f"/api/public/trips/{slug}/brochure.pdf")
        assert res.status_code == 404
        assert res.json()["error"]["code"] == "not_found"

    bad = await client.get("/api/public/trips/netravathi-peak/brochure.pdf?template=nope")
    assert bad.status_code == 422


@pytest.mark.asyncio
async def test_public_brochure_is_rate_limited(
    client: AsyncClient,
    db_session: AsyncSession,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(service, "html_to_pdf", lambda html, profile="standard": b"%PDF-stub")
    headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.SUPER_ADMIN)
    await _create_trip(client, headers)
    url = "/api/public/trips/netravathi-peak/brochure.pdf"

    limit = service.get_settings().brochure_rate_limit_max_attempts
    for _ in range(limit):
        assert (await client.get(url)).status_code == 200

    blocked = await client.get(url)
    assert blocked.status_code == 429
    assert blocked.json()["error"]["code"] == "rate_limit_exceeded"
    assert "retry-after" in blocked.headers


# ---------------------------------------------------------------- admin studio API


@pytest.mark.asyncio
async def test_admin_brochure_requires_content_or_operations_role(
    client: AsyncClient,
    db_session: AsyncSession,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(service, "html_to_pdf", lambda html, profile="standard": b"%PDF-stub")
    super_headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.SUPER_ADMIN)
    trip = await _create_trip(client, super_headers)
    pdf_url = f"/api/admin/trips/{trip['id']}/brochure.pdf"
    preview_url = f"/api/admin/trips/{trip['id']}/brochure/preview"

    assert (await client.post(pdf_url, json={})).status_code == 401
    assert (await client.post(preview_url, json={})).status_code == 401

    finance = await _auth_headers(db_session, role_slug=AdminRoleSlug.FINANCE_MANAGER)
    assert (await client.post(pdf_url, headers=finance, json={})).status_code == 403
    assert (await client.post(preview_url, headers=finance, json={})).status_code == 403

    for role in (AdminRoleSlug.CONTENT_MANAGER, AdminRoleSlug.OPERATIONS_MANAGER):
        headers = await _auth_headers(db_session, role_slug=role)
        assert (await client.post(pdf_url, headers=headers, json={})).status_code == 200
        assert (await client.post(preview_url, headers=headers, json={})).status_code == 200
    assert (await client.post(pdf_url, headers=super_headers, json={})).status_code == 200


@pytest.mark.asyncio
async def test_admin_preview_reflects_quote_and_is_sandboxed(
    client: AsyncClient,
    db_session: AsyncSession,
    no_remote_images: list[list[str | None]],
) -> None:
    headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.CONTENT_MANAGER)
    trip = await _create_trip(client, headers, isPublished=False)

    res = await client.post(
        f"/api/admin/trips/{trip['id']}/brochure/preview",
        headers=headers,
        json={
            "template": "midnight_expedition",
            "accentColorHex": "#2E8B6A",
            "preparedFor": "Team Acme",
            "customPriceInr": 2299,
            "customOriginalPriceInr": 2599,
            "groupSize": 12,
            "customNote": "Private bonfire evening included.",
            "showItinerary": False,
        },
    )

    assert res.status_code == 200
    assert res.headers["content-type"].startswith("text/html")
    csp = res.headers["content-security-policy"]
    assert "default-src 'none'" in csp and "sandbox" in csp
    assert res.headers["cache-control"] == "no-store"
    html = res.text
    assert "tpl-midnight_expedition" in html
    assert "--accent: #2E8B6A" in html
    assert "Prepared for Team Acme" in html
    assert "₹27,588" in html  # 12 × ₹2,299
    assert "Private bonfire evening included." in html
    assert "Day by Day" not in html
    assert no_remote_images == []  # the preview never fetches images server-side


@pytest.mark.asyncio
async def test_admin_brochure_pdf_names_file_and_validates(
    client: AsyncClient,
    db_session: AsyncSession,
) -> None:
    super_headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.SUPER_ADMIN)
    trip = await _create_trip(client, super_headers)
    headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.OPERATIONS_MANAGER)
    url = f"/api/admin/trips/{trip['id']}/brochure.pdf"

    res = await client.post(url, headers=headers, json={"preparedFor": "Team Acme"})
    assert res.status_code == 200
    assert res.headers["cache-control"] == "no-store"
    assert 'filename="netravathi-peak-brochure-team-acme.pdf"' in res.headers["content-disposition"]
    assert res.content.startswith(b"%PDF-")

    invalid = await client.post(url, headers=headers, json={"accentColorHex": "blue"})
    assert invalid.status_code == 422
    assert invalid.json()["error"]["code"] == "validation_error"

    missing = await client.post(
        "/api/admin/trips/00000000-0000-0000-0000-000000000000/brochure.pdf",
        headers=headers,
        json={},
    )
    assert missing.status_code == 404


def test_upgrade_image_url_for_print_bumps_thumbnail_params() -> None:
    upgraded = image_fetch.upgrade_image_url_for_print(
        "https://images.example.com/trek.jpg?w=600&q=75&dpr=1&auto=format"
    )
    assert "w=1600" in upgraded
    assert "q=95" in upgraded
    assert "dpr=2" in upgraded
    assert "auto=format" in upgraded

    already_hi = "https://images.example.com/trek.jpg?w=2400&q=98"
    assert image_fetch.upgrade_image_url_for_print(already_hi) == already_hi
    plain = "https://images.example.com/trek.jpg"
    assert image_fetch.upgrade_image_url_for_print(plain) == plain


def test_pdf_renderer_uses_print_dpi_high_jpeg_quality_and_vector_qr() -> None:
    assert renderer.PDF_EXPORT_PROFILES["print"]["dpi"] == 300
    assert renderer.PDF_EXPORT_PROFILES["print"]["jpeg_quality"] == 95
    assert renderer.PDF_EXPORT_PROFILES["print"]["optimize_images"] is False
    assert renderer.PDF_EXPORT_PROFILES["standard"] == {
        "dpi": 170,
        "jpeg_quality": 85,
        "optimize_images": True,
    }
    assert renderer.PDF_EXPORT_PROFILES["whatsapp"] == {
        "dpi": 110,
        "jpeg_quality": 72,
        "optimize_images": True,
    }
    qr_uri = renderer.booking_qr_data_uri("https://rawescape.in/destinations/netravathi-peak")
    assert qr_uri.startswith("data:image/svg+xml")
