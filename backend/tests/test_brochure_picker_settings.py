"""Admin settings and public enforcement for the trip page "Trip Brochure" section."""

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import AdminRoleSlug
from app.models.settings import SiteSettings
from app.schemas.public import DEFAULT_BROCHURE_SECTION_COPY
from app.services.brochure import renderer
from tests.test_brochures import _auth_headers, _create_trip


@pytest.fixture
def fast_pdf(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(renderer, "html_to_pdf", lambda html, profile="standard": b"%PDF-stub")


@pytest.mark.asyncio
async def test_public_settings_returns_defaults_when_unconfigured(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.SUPER_ADMIN)
    created = await client.put("/api/admin/settings", headers=headers, json={"siteTitle": "Raw"})
    assert created.status_code == 200, created.text
    assert created.json()["brochureSectionEnabled"] is True
    assert created.json()["brochurePickerTemplates"] is None
    assert created.json()["brochureSectionCopy"] is None
    assert created.json()["brochurePresentation"] is None

    public = (await client.get("/api/public/settings")).json()
    assert public["brochureSectionEnabled"] is True
    assert public["brochurePickerTemplates"] is None
    assert public["brochureSectionCopy"] == {
        "heading": DEFAULT_BROCHURE_SECTION_COPY["heading"],
        "description": DEFAULT_BROCHURE_SECTION_COPY["description"],
        "downloadLabel": DEFAULT_BROCHURE_SECTION_COPY["download_label"],
        "tripDesignLabel": DEFAULT_BROCHURE_SECTION_COPY["trip_design_label"],
        "eyebrow": DEFAULT_BROCHURE_SECTION_COPY["eyebrow"],
        "alternativesLabel": DEFAULT_BROCHURE_SECTION_COPY["alternatives_label"],
        "viewAllLabel": DEFAULT_BROCHURE_SECTION_COPY["view_all_label"],
        "notice": DEFAULT_BROCHURE_SECTION_COPY["notice"],
    }
    assert public["brochurePresentation"] == {
        "displayMode": "ALL",
        "alternativesCount": 3,
        "showEditionDescriptions": False,
    }


@pytest.mark.asyncio
async def test_admin_round_trip_and_blank_copy_fallback(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.SUPER_ADMIN)
    payload = {
        "siteTitle": "Raw Escape",
        "brochureSectionEnabled": True,
        "featuredBrochureTemplate": "DESERT_ROYAL",
        "brochurePickerTemplates": ["DESERT_ROYAL", "NOMAD_JOURNAL"],
        "brochureSectionCopy": {
            "heading": "  Download PDF  ",
            "description": "   ",
            "downloadLabel": "Get {trip} Guide",
            "tripDesignLabel": "",
            "eyebrow": "  Edition guide  ",
            "alternativesLabel": "   ",
            "viewAllLabel": "See every style",
            "notice": "   ",
        },
        "brochurePresentation": {
            "displayMode": "RECOMMENDED_PLUS_ALTERNATIVES",
            "alternativesCount": 4,
            "showEditionDescriptions": True,
        },
    }
    saved = await client.put("/api/admin/settings", headers=headers, json=payload)
    assert saved.status_code == 200, saved.text
    assert saved.json()["brochurePickerTemplates"] == ["DESERT_ROYAL", "NOMAD_JOURNAL"]
    assert saved.json()["brochureSectionCopy"] == {
        "heading": "Download PDF",
        "description": None,
        "downloadLabel": "Get {trip} Guide",
        "tripDesignLabel": None,
        "eyebrow": "Edition guide",
        "alternativesLabel": None,
        "viewAllLabel": "See every style",
        "notice": None,
    }
    assert saved.json()["brochurePresentation"] == {
        "displayMode": "RECOMMENDED_PLUS_ALTERNATIVES",
        "alternativesCount": 4,
        "showEditionDescriptions": True,
    }

    fetched = (await client.get("/api/admin/settings", headers=headers)).json()
    assert fetched["brochurePickerTemplates"] == ["DESERT_ROYAL", "NOMAD_JOURNAL"]
    assert fetched["brochureSectionCopy"]["heading"] == "Download PDF"
    assert fetched["brochureSectionCopy"]["description"] is None
    assert fetched["brochureSectionCopy"]["eyebrow"] == "Edition guide"
    assert fetched["brochurePresentation"] == {
        "displayMode": "RECOMMENDED_PLUS_ALTERNATIVES",
        "alternativesCount": 4,
        "showEditionDescriptions": True,
    }

    public = (await client.get("/api/public/settings")).json()
    assert public["brochurePickerTemplates"] == ["DESERT_ROYAL", "NOMAD_JOURNAL"]
    assert public["brochureSectionCopy"] == {
        "heading": "Download PDF",
        "description": DEFAULT_BROCHURE_SECTION_COPY["description"],
        "downloadLabel": "Get {trip} Guide",
        "tripDesignLabel": DEFAULT_BROCHURE_SECTION_COPY["trip_design_label"],
        "eyebrow": "Edition guide",
        "alternativesLabel": DEFAULT_BROCHURE_SECTION_COPY["alternatives_label"],
        "viewAllLabel": "See every style",
        "notice": DEFAULT_BROCHURE_SECTION_COPY["notice"],
    }
    assert public["brochurePresentation"] == {
        "displayMode": "RECOMMENDED_PLUS_ALTERNATIVES",
        "alternativesCount": 4,
        "showEditionDescriptions": True,
    }

    # Empty list is allowed when the section is disabled.
    empty = await client.put(
        "/api/admin/settings",
        headers=headers,
        json={
            "siteTitle": "Raw Escape",
            "brochureSectionEnabled": False,
            "brochurePickerTemplates": [],
        },
    )
    assert empty.status_code == 200, empty.text
    assert empty.json()["brochurePickerTemplates"] == []


@pytest.mark.asyncio
async def test_invalid_stored_presentation_falls_back_to_defaults(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.SUPER_ADMIN)
    created = await client.put("/api/admin/settings", headers=headers, json={"siteTitle": "Raw"})
    assert created.status_code == 200, created.text

    row = await db_session.scalar(select(SiteSettings).order_by(SiteSettings.id.asc()).limit(1))
    assert row is not None
    row.brochure_presentation = {"display_mode": "UNKNOWN", "alternatives_count": 99}
    row.brochure_section_copy = {"eyebrow": "   ", "alternatives_label": 123, "notice": "  Note  "}
    await db_session.commit()

    admin_settings = (await client.get("/api/admin/settings", headers=headers)).json()
    assert admin_settings["brochurePresentation"] is None

    public = (await client.get("/api/public/settings")).json()
    assert public["brochurePresentation"] == {
        "displayMode": "ALL",
        "alternativesCount": 3,
        "showEditionDescriptions": False,
    }
    assert public["brochureSectionCopy"]["eyebrow"] == ""
    assert public["brochureSectionCopy"]["alternativesLabel"] == "Prefer another style?"
    assert public["brochureSectionCopy"]["viewAllLabel"] == "View all editions"
    assert public["brochureSectionCopy"]["notice"] == "Note"


@pytest.mark.asyncio
async def test_validation_rejects_duplicates_unknown_themes_and_long_copy(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.SUPER_ADMIN)
    base = {"siteTitle": "Raw Escape"}

    dup = await client.put(
        "/api/admin/settings",
        headers=headers,
        json={
            **base,
            "featuredBrochureTemplate": "DESERT_ROYAL",
            "brochurePickerTemplates": ["DESERT_ROYAL", "DESERT_ROYAL"],
        },
    )
    assert dup.status_code == 422
    assert "Each brochure edition can be listed once." in dup.text

    outside_top_pick = await client.put(
        "/api/admin/settings",
        headers=headers,
        json={
            **base,
            "brochureSectionEnabled": True,
            "featuredBrochureTemplate": "NOMAD_JOURNAL",
            "brochurePickerTemplates": ["DESERT_ROYAL"],
        },
    )
    assert outside_top_pick.status_code == 422
    assert "The Top Pick edition must be one customers can pick." in outside_top_pick.text

    empty_enabled = await client.put(
        "/api/admin/settings",
        headers=headers,
        json={**base, "brochureSectionEnabled": True, "brochurePickerTemplates": []},
    )
    assert empty_enabled.status_code == 422
    assert "The Top Pick edition must be one customers can pick." in empty_enabled.text

    allowed_when_disabled = await client.put(
        "/api/admin/settings",
        headers=headers,
        json={
            **base,
            "brochureSectionEnabled": False,
            "featuredBrochureTemplate": "NOMAD_JOURNAL",
            "brochurePickerTemplates": ["DESERT_ROYAL"],
        },
    )
    assert allowed_when_disabled.status_code == 200, allowed_when_disabled.text

    allowed_when_null = await client.put(
        "/api/admin/settings",
        headers=headers,
        json={
            **base,
            "brochureSectionEnabled": True,
            "featuredBrochureTemplate": "NOMAD_JOURNAL",
            "brochurePickerTemplates": None,
        },
    )
    assert allowed_when_null.status_code == 200, allowed_when_null.text

    for bad in (
        {"brochurePickerTemplates": ["NEON_RAVE"]},
        {"brochurePickerTemplates": ["desert_royal"]},
        {"brochureSectionCopy": {"heading": "x" * 61}},
        {"brochureSectionCopy": {"description": "x" * 301}},
        {"brochureSectionCopy": {"downloadLabel": "x" * 61}},
        {"brochureSectionCopy": {"tripDesignLabel": "x" * 61}},
        {"brochureSectionCopy": {"eyebrow": "x" * 61}},
        {"brochureSectionCopy": {"alternativesLabel": "x" * 61}},
        {"brochureSectionCopy": {"viewAllLabel": "x" * 61}},
        {"brochureSectionCopy": {"notice": "x" * 201}},
        {"brochurePresentation": {"displayMode": "CAROUSEL"}},
        {"brochurePresentation": {"alternativesCount": 0}},
        {"brochurePresentation": {"alternativesCount": 7}},
    ):
        res = await client.put("/api/admin/settings", headers=headers, json={**base, **bad})
        assert res.status_code == 422, bad


@pytest.mark.asyncio
async def test_public_brochure_endpoint_enforces_section_and_picker_list(
    client: AsyncClient, db_session: AsyncSession, fast_pdf: None
) -> None:
    headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.SUPER_ADMIN)
    trip = await _create_trip(client, headers, isPublished=True)
    slug = trip["slug"]

    # Configure a valid picker list containing the featured edition, plus SINGLE display mode
    # (display mode is presentation only and must not restrict downloadable editions).
    res = await client.put(
        "/api/admin/settings",
        headers=headers,
        json={
            "siteTitle": "Raw Escape",
            "brochureSectionEnabled": True,
            "brochurePickerTemplates": ["DESERT_ROYAL", "NOMAD_JOURNAL"],
            "featuredBrochureTemplate": "NOMAD_JOURNAL",
            "brochurePresentation": {"displayMode": "SINGLE", "alternativesCount": 1},
        },
    )
    assert res.status_code == 200, res.text

    # Simulate a legacy stored row where the featured edition was omitted from the list.
    row = await db_session.scalar(select(SiteSettings).order_by(SiteSettings.id.asc()).limit(1))
    assert row is not None
    row.brochure_picker_templates = ["DESERT_ROYAL"]
    await db_session.commit()

    assert (await client.get(f"/api/public/trips/{slug}/brochure.pdf")).status_code == 200
    assert (
        await client.get(
            f"/api/public/trips/{slug}/brochure.pdf", params={"template": "desert_royal"}
        )
    ).status_code == 200
    # Featured edition stays allowed even if omitted from the list.
    assert (
        await client.get(
            f"/api/public/trips/{slug}/brochure.pdf", params={"template": "nomad_journal"}
        )
    ).status_code == 200
    # Editions outside both the list and featured return 404.
    outside = await client.get(
        f"/api/public/trips/{slug}/brochure.pdf", params={"template": "alpine_minimal"}
    )
    assert outside.status_code == 404

    # Disabling the section hides all public downloads for the trip.
    disabled = await client.put(
        "/api/admin/settings",
        headers=headers,
        json={
            "siteTitle": "Raw Escape",
            "brochureSectionEnabled": False,
            "brochurePickerTemplates": ["DESERT_ROYAL"],
        },
    )
    assert disabled.status_code == 200, disabled.text
    assert (await client.get(f"/api/public/trips/{slug}/brochure.pdf")).status_code == 404
    assert (
        await client.get(
            f"/api/public/trips/{slug}/brochure.pdf", params={"template": "desert_royal"}
        )
    ).status_code == 404

    # NULL list keeps today's rule (any valid template allowed while section is enabled).
    reset = await client.put(
        "/api/admin/settings",
        headers=headers,
        json={
            "siteTitle": "Raw Escape",
            "brochureSectionEnabled": True,
            "brochurePickerTemplates": None,
        },
    )
    assert reset.status_code == 200, reset.text
    assert (
        await client.get(
            f"/api/public/trips/{slug}/brochure.pdf", params={"template": "alpine_minimal"}
        )
    ).status_code == 200
