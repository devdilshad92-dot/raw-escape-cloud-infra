"""Admin settings and public enforcement for the trip page "Trip Brochure" section."""

import pytest
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import AdminRoleSlug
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

    public = (await client.get("/api/public/settings")).json()
    assert public["brochureSectionEnabled"] is True
    assert public["brochurePickerTemplates"] is None
    assert public["brochureSectionCopy"] == {
        "heading": DEFAULT_BROCHURE_SECTION_COPY["heading"],
        "description": DEFAULT_BROCHURE_SECTION_COPY["description"],
        "downloadLabel": DEFAULT_BROCHURE_SECTION_COPY["download_label"],
        "tripDesignLabel": DEFAULT_BROCHURE_SECTION_COPY["trip_design_label"],
    }


@pytest.mark.asyncio
async def test_admin_round_trip_and_blank_copy_fallback(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.SUPER_ADMIN)
    payload = {
        "siteTitle": "Raw Escape",
        "brochureSectionEnabled": True,
        "brochurePickerTemplates": ["DESERT_ROYAL", "NOMAD_JOURNAL"],
        "brochureSectionCopy": {
            "heading": "  Download PDF  ",
            "description": "   ",
            "downloadLabel": "Get {trip} Guide",
            "tripDesignLabel": "",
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
    }

    fetched = (await client.get("/api/admin/settings", headers=headers)).json()
    assert fetched["brochurePickerTemplates"] == ["DESERT_ROYAL", "NOMAD_JOURNAL"]
    assert fetched["brochureSectionCopy"]["heading"] == "Download PDF"
    assert fetched["brochureSectionCopy"]["description"] is None

    public = (await client.get("/api/public/settings")).json()
    assert public["brochurePickerTemplates"] == ["DESERT_ROYAL", "NOMAD_JOURNAL"]
    assert public["brochureSectionCopy"] == {
        "heading": "Download PDF",
        "description": DEFAULT_BROCHURE_SECTION_COPY["description"],
        "downloadLabel": "Get {trip} Guide",
        "tripDesignLabel": DEFAULT_BROCHURE_SECTION_COPY["trip_design_label"],
    }

    # Empty list is allowed (only the trip's own design is offered).
    empty = await client.put(
        "/api/admin/settings",
        headers=headers,
        json={"siteTitle": "Raw Escape", "brochurePickerTemplates": []},
    )
    assert empty.status_code == 200, empty.text
    assert empty.json()["brochurePickerTemplates"] == []


@pytest.mark.asyncio
async def test_validation_rejects_duplicates_unknown_themes_and_long_copy(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.SUPER_ADMIN)
    base = {"siteTitle": "Raw Escape"}

    dup = await client.put(
        "/api/admin/settings",
        headers=headers,
        json={**base, "brochurePickerTemplates": ["DESERT_ROYAL", "DESERT_ROYAL"]},
    )
    assert dup.status_code == 422
    assert "Each brochure edition can be listed once." in dup.text

    for bad in (
        {"brochurePickerTemplates": ["NEON_RAVE"]},
        {"brochurePickerTemplates": ["desert_royal"]},
        {"brochureSectionCopy": {"heading": "x" * 61}},
        {"brochureSectionCopy": {"description": "x" * 301}},
        {"brochureSectionCopy": {"downloadLabel": "x" * 61}},
        {"brochureSectionCopy": {"tripDesignLabel": "x" * 61}},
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

    # Restrict picker to DESERT_ROYAL; featured defaults to EMERALD_EXPEDITION.
    res = await client.put(
        "/api/admin/settings",
        headers=headers,
        json={
            "siteTitle": "Raw Escape",
            "brochureSectionEnabled": True,
            "brochurePickerTemplates": ["DESERT_ROYAL"],
            "featuredBrochureTemplate": "NOMAD_JOURNAL",
        },
    )
    assert res.status_code == 200, res.text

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
