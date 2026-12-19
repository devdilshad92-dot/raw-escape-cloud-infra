"""Vibe badges on trips and batches, and the CMS-configured trek comparison settings."""

from datetime import date, timedelta
from typing import Any

import pytest
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import AdminRoleSlug, SiteSettings
from app.schemas.public import (
    DEFAULT_TREK_COMPARISON,
    merge_vibe_badges,
    resolve_trek_comparison,
)
from tests.test_promo_codes import _auth_headers
from tests.trail_details import TRAIL_DETAILS

SETTINGS_URL = "/api/admin/settings"
TRIP = {
    "slug": "vibe-trek",
    "title": "Vibe Trek",
    "locationSummary": "Chikmagalur, Karnataka",
    "durationLabel": "2D/1N",
    "basePriceInr": 2599,
    "maxAltitudeM": 1520,
    "coverImageUrl": "https://example.com/cover.jpg",
    "coverImageAlt": "Vibe",
    **TRAIL_DETAILS,
}


async def _trip_with_batch(
    client: AsyncClient, headers: dict[str, str], **batch: Any
) -> tuple[dict[str, Any], dict[str, Any]]:
    trip = await client.post(
        "/api/admin/trips",
        json={**TRIP, "vibeBadges": ["  Sunrise   Summit ", "sunrise summit", "", "Beginner"]},
        headers=headers,
    )
    assert trip.status_code == 201, trip.text
    start = date.today() + timedelta(days=10)
    created = await client.post(
        "/api/admin/batches",
        json={
            "tripId": trip.json()["id"],
            "batchCode": "Batch #1",
            "startDate": str(start),
            "endDate": str(start + timedelta(days=1)),
            "priceInr": 2599,
            "totalSeats": 10,
            **batch,
        },
        headers=headers,
    )
    assert created.status_code == 201, created.text
    return trip.json(), created.json()


@pytest.mark.asyncio
async def test_badges_are_cleaned_and_shown_on_cards_detail_and_catalog(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    db_session.add(SiteSettings(site_title="Raw Escape", tagline="", footer_summary=""))
    await db_session.commit()
    headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.SUPER_ADMIN)
    trip, batch = await _trip_with_batch(
        client, headers, vibeBadges=["Full Moon Batch", "beginner"]
    )
    assert trip["vibeBadges"] == ["Sunrise Summit", "Beginner"]
    assert batch["vibeBadges"] == ["Full Moon Batch", "beginner"]

    # Cards list the departure's badges first, then the trip's, without repeats.
    cards = (await client.get("/api/public/batches")).json()
    assert cards[0]["vibeBadges"] == ["Full Moon Batch", "beginner", "Sunrise Summit"]

    detail = (await client.get("/api/public/trips/vibe-trek")).json()
    assert detail["vibeBadges"] == ["Sunrise Summit", "Beginner"]
    assert detail["batches"][0]["vibeBadges"] == ["Full Moon Batch", "beginner"]

    summary = (await client.get("/api/public/trips")).json()[0]
    assert summary["vibeBadges"] == ["Sunrise Summit", "Beginner"]
    assert summary["maxAltitudeM"] == 1520

    cleared = await client.patch(
        f"/api/admin/batches/{batch['id']}", json={"vibeBadges": None}, headers=headers
    )
    assert cleared.status_code == 200, cleared.text
    assert cleared.json()["vibeBadges"] == []
    cleared = await client.patch(
        f"/api/admin/trips/{trip['id']}", json={"vibeBadges": []}, headers=headers
    )
    assert cleared.json()["vibeBadges"] == []


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "badges",
    [["x" * 25], ["One", "Two", "Three", "Four", "Five"], [42]],
)
async def test_invalid_badges_are_rejected(
    client: AsyncClient, db_session: AsyncSession, badges: list[Any]
) -> None:
    headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.CONTENT_MANAGER)
    res = await client.post(
        "/api/admin/trips", json={**TRIP, "vibeBadges": badges}, headers=headers
    )
    assert res.status_code == 422


def test_merge_caps_badges_and_ignores_junk() -> None:
    assert merge_vibe_badges(["A", "b"], ["B", "C", None, "D", "E"]) == ["A", "b", "C", "D"]
    assert merge_vibe_badges(None, "not a list") == []


@pytest.mark.asyncio
async def test_public_settings_carry_trek_comparison(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    stored = {
        **DEFAULT_TREK_COMPARISON,
        "max_trips": 2,
        "fields": [{"key": "price", "label": "Fee"}],
    }
    db_session.add(
        SiteSettings(site_title="Raw Escape", tagline="", footer_summary="", trek_comparison=stored)
    )
    await db_session.commit()
    config = (await client.get("/api/public/settings")).json()["trekComparison"]
    assert config["maxTrips"] == 2
    assert config["fields"] == [{"key": "price", "label": "Fee"}]


def test_missing_or_invalid_comparison_falls_back_to_defaults() -> None:
    assert resolve_trek_comparison(None).compare_label == "Compare"
    assert resolve_trek_comparison({"enabled": False}).fields[0].key == "price"


@pytest.mark.asyncio
async def test_admin_saves_comparison_and_rejects_bad_values(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.CONTENT_MANAGER)
    config = {
        "enabled": False,
        "compareLabel": "  Add  to compare ",
        "openLabel": "See side by side",
        "maxTrips": 2,
        "fields": [
            {"key": "difficulty", "label": "Effort"},
            {"key": "price", "label": "From"},
        ],
    }
    res = await client.put(
        SETTINGS_URL, json={"siteTitle": "Raw Escape", "trekComparison": config}, headers=headers
    )
    assert res.status_code == 200, res.text
    assert res.json()["trekComparison"] == {**config, "compareLabel": "Add to compare"}

    bad_values = (
        {**config, "maxTrips": 4},
        {**config, "fields": []},
        {**config, "fields": [{"key": "price", "label": "A"}, {"key": "price", "label": "B"}]},
        {**config, "fields": [{"key": "guide_name", "label": "Guide"}]},
        {**config, "openLabel": " "},
    )
    for bad in bad_values:
        res = await client.put(
            SETTINGS_URL, json={"siteTitle": "Raw Escape", "trekComparison": bad}, headers=headers
        )
        assert res.status_code == 422, bad
