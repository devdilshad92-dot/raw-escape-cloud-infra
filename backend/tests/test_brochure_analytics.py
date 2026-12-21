"""Tests for privacy-preserving public brochure download analytics."""

import uuid
from datetime import timedelta

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.clock import today_ist
from app.models import AdminRoleSlug, BrochureDownloadDaily
from app.services import brochure_analytics
from app.services.brochure import renderer
from tests.test_brochures import _auth_headers, _create_trip


@pytest.fixture
def fast_pdf(monkeypatch: pytest.MonkeyPatch) -> int:
    calls = 0

    def fake_pdf(html: str, profile: str = "standard") -> bytes:
        nonlocal calls
        calls += 1
        return b"%PDF-stub"

    renderer.pdf_cache.clear()
    monkeypatch.setattr(renderer, "html_to_pdf", fake_pdf)
    monkeypatch.setattr(renderer, "fetch_images", lambda *_args, **_kwargs: {})
    return calls


@pytest.mark.asyncio
async def test_public_downloads_record_trip_design_template_and_source(
    client: AsyncClient, db_session: AsyncSession, fast_pdf: int
) -> None:
    headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.SUPER_ADMIN)
    trip = await _create_trip(client, headers, isPublished=True)
    slug = trip["slug"]
    trip_id = uuid.UUID(trip["id"])
    today = today_ist()

    # Default (no template, no source) -> TRIP_DESIGN + direct
    r1 = await client.get(f"/api/public/trips/{slug}/brochure.pdf")
    assert r1.status_code == 200
    assert r1.content.startswith(b"%PDF-")

    # Repeat same day/trip/edition/source increments same row (render-cache hit still counts).
    r2 = await client.get(f"/api/public/trips/{slug}/brochure.pdf")
    assert r2.status_code == 200

    # Template + explicit source
    r3 = await client.get(
        f"/api/public/trips/{slug}/brochure.pdf",
        params={"template": "desert_royal", "source": "featured"},
    )
    assert r3.status_code == 200

    # Unknown source -> 422, not counted
    r_bad = await client.get(
        f"/api/public/trips/{slug}/brochure.pdf",
        params={"source": "newsletter"},
    )
    assert r_bad.status_code == 422

    rows = (
        await db_session.execute(
            select(BrochureDownloadDaily).order_by(BrochureDownloadDaily.edition.asc())
        )
    ).scalars().all()
    assert len(rows) == 2
    assert rows[0].day == today
    assert rows[0].trip_id == trip_id
    assert rows[0].edition == "DESERT_ROYAL"
    assert rows[0].source == "featured"
    assert rows[0].download_count == 1
    assert rows[1].day == today
    assert rows[1].trip_id == trip_id
    assert rows[1].edition == "TRIP_DESIGN"
    assert rows[1].source == "direct"
    assert rows[1].download_count == 2


@pytest.mark.asyncio
async def test_hidden_disabled_unknown_and_admin_requests_are_not_counted(
    client: AsyncClient, db_session: AsyncSession, fast_pdf: int
) -> None:
    headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.SUPER_ADMIN)
    pub = await _create_trip(client, headers, slug="pub-trek", title="Pub Trek", isPublished=True)
    draft = await _create_trip(
        client, headers, slug="draft-trek", title="Draft Trek", isPublished=False
    )

    # Unknown and unpublished trips
    assert (await client.get("/api/public/trips/no-such-trip/brochure.pdf")).status_code == 404
    assert (await client.get(f"/api/public/trips/{draft['slug']}/brochure.pdf")).status_code == 404

    # Admin brochure PDF, custom quote PDF, and HTML preview must NOT be counted
    assert (
        await client.post(
            f"/api/admin/trips/{pub['id']}/brochure.pdf",
            headers=headers,
            json={"template": "alpine_snow"},
        )
    ).status_code == 200
    assert (
        await client.post(
            f"/api/admin/trips/{pub['slug']}/custom-brochure.pdf",
            headers=headers,
            json={"template": "alpine_snow"},
        )
    ).status_code == 200
    assert (
        await client.post(
            f"/api/admin/trips/{pub['id']}/brochure/preview",
            headers=headers,
            json={"template": "alpine_snow"},
        )
    ).status_code == 200

    # Configure hidden edition
    settings_res = await client.put(
        "/api/admin/settings",
        headers=headers,
        json={
            "siteTitle": "Raw Escape",
            "brochureSectionEnabled": True,
            "featuredBrochureTemplate": "DESERT_ROYAL",
            "brochurePickerTemplates": ["DESERT_ROYAL"],
        },
    )
    assert settings_res.status_code == 200
    assert (
        await client.get(
            f"/api/public/trips/{pub['slug']}/brochure.pdf",
            params={"template": "alpine_minimal"},
        )
    ).status_code == 404

    # Disabled section
    disable_res = await client.put(
        "/api/admin/settings",
        headers=headers,
        json={
            "siteTitle": "Raw Escape",
            "brochureSectionEnabled": False,
            "brochurePickerTemplates": ["DESERT_ROYAL"],
        },
    )
    assert disable_res.status_code == 200
    assert (await client.get(f"/api/public/trips/{pub['slug']}/brochure.pdf")).status_code == 404

    rows = (await db_session.execute(select(BrochureDownloadDaily))).scalars().all()
    assert rows == []


@pytest.mark.asyncio
async def test_counting_failure_does_not_block_download(
    client: AsyncClient,
    db_session: AsyncSession,
    fast_pdf: int,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.SUPER_ADMIN)
    trip = await _create_trip(client, headers, isPublished=True)

    async def boom(*_args: object, **_kwargs: object) -> None:
        raise RuntimeError("analytics write failed")

    monkeypatch.setattr(brochure_analytics, "_upsert_brochure_download", boom)

    res = await client.get(f"/api/public/trips/{trip['slug']}/brochure.pdf")
    assert res.status_code == 200
    assert res.content.startswith(b"%PDF-")


@pytest.mark.asyncio
async def test_admin_analytics_endpoint_aggregations_filters_and_validation(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.SUPER_ADMIN)
    trip_a = await _create_trip(client, headers, slug="trip-a", title="Trip A")
    trip_b = await _create_trip(client, headers, slug="trip-b", title="Trip B")
    today = today_ist()
    prev_day = today - timedelta(days=3)

    db_session.add_all(
        [
            BrochureDownloadDaily(
                day=today,
                trip_id=uuid.UUID(trip_a["id"]),
                edition="DESERT_ROYAL",
                source="featured",
                download_count=3,
            ),
            BrochureDownloadDaily(
                day=today,
                trip_id=uuid.UUID(trip_a["id"]),
                edition="TRIP_DESIGN",
                source="alternative",
                download_count=1,
            ),
            BrochureDownloadDaily(
                day=today - timedelta(days=1),
                trip_id=uuid.UUID(trip_b["id"]),
                edition="DESERT_ROYAL",
                source="expanded",
                download_count=6,
            ),
            # Previous 3-day window ([today-5, today-3])
            BrochureDownloadDaily(
                day=prev_day,
                trip_id=uuid.UUID(trip_a["id"]),
                edition="DESERT_ROYAL",
                source="featured",
                download_count=5,
            ),
        ]
    )
    await db_session.commit()

    # 3-day window: [today-2, today]
    date_from = (today - timedelta(days=2)).isoformat()
    date_to = today.isoformat()
    res = await client.get(
        "/api/admin/brochure-analytics",
        headers=headers,
        params={"date_from": date_from, "date_to": date_to},
    )
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["total"] == 10
    assert body["previousTotal"] == 5
    assert body["byEdition"] == [
        {"edition": "DESERT_ROYAL", "label": "Desert Royal", "downloads": 9, "share": 90.0},
        {"edition": "TRIP_DESIGN", "label": "Trip design (default)", "downloads": 1, "share": 10.0},
    ]
    assert [t["slug"] for t in body["byTrip"]] == ["trip-b", "trip-a"]
    assert [t["downloads"] for t in body["byTrip"]] == [6, 4]
    assert {s["source"]: s["downloads"] for s in body["bySource"]} == {
        "expanded": 6,
        "featured": 3,
        "alternative": 1,
    }
    assert body["daily"] == [
        {"day": (today - timedelta(days=2)).isoformat(), "downloads": 0},
        {"day": (today - timedelta(days=1)).isoformat(), "downloads": 6},
        {"day": today.isoformat(), "downloads": 4},
    ]
    assert "unique people" in body["measurement"]

    # Filter by trip_id and edition
    filtered = await client.get(
        "/api/admin/brochure-analytics",
        headers=headers,
        params={
            "date_from": date_from,
            "date_to": date_to,
            "trip_id": trip_a["id"],
            "edition": "desert_royal",
        },
    )
    assert filtered.status_code == 200
    fbody = filtered.json()
    assert fbody["total"] == 3
    assert fbody["previousTotal"] == 5
    assert len(fbody["byTrip"]) == 1
    assert fbody["byTrip"][0]["slug"] == "trip-a"

    # Invalid date ranges -> 422
    assert (
        await client.get(
            "/api/admin/brochure-analytics",
            headers=headers,
            params={"date_from": today.isoformat(), "date_to": date_from},
        )
    ).status_code == 422
    assert (
        await client.get(
            "/api/admin/brochure-analytics",
            headers=headers,
            params={
                "date_from": (today - timedelta(days=400)).isoformat(),
                "date_to": today.isoformat(),
            },
        )
    ).status_code == 422


@pytest.mark.asyncio
async def test_admin_analytics_role_guards(client: AsyncClient, db_session: AsyncSession) -> None:
    # Unauthenticated
    assert (await client.get("/api/admin/brochure-analytics")).status_code == 401

    content_headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.CONTENT_MANAGER)
    assert (
        await client.get("/api/admin/brochure-analytics", headers=content_headers)
    ).status_code == 403

    ops_headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.OPERATIONS_MANAGER)
    assert (
        await client.get("/api/admin/brochure-analytics", headers=ops_headers)
    ).status_code == 200
