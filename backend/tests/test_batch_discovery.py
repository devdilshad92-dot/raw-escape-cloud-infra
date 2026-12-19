"""Homepage batch discovery: date pills, card fields, CMS controls, trip regions."""

from datetime import date, timedelta
from typing import Any

import pytest
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import AdminRoleSlug, Batch, SiteSettings, Trip
from app.schemas.public import DEFAULT_BATCH_DISCOVERY, resolve_batch_discovery
from tests.test_promo_codes import _auth_headers
from tests.trail_details import TRAIL_DETAILS

SETTINGS_URL = "/api/admin/settings"


def _trip(slug: str, **values: Any) -> Trip:
    return Trip(
        slug=slug,
        title=slug.title(),
        location_summary="Somewhere, Kerala",
        duration_label="2D/1N",
        difficulty=values.pop("difficulty", "Moderate"),
        base_price_inr=2000,
        cover_image_url="https://example.com/c.jpg",
        cover_image_alt="Cover",
        is_published=True,
        **values,
    )


def _batch(trip: Trip, code: str, days_ahead: int) -> Batch:
    start = date.today() + timedelta(days=days_ahead)
    return Batch(
        trip=trip,
        batch_code=code,
        start_date=start,
        end_date=start + timedelta(days=1),
        price_inr=2000,
        total_seats=10,
        status="OPEN",
        is_published=True,
    )


async def _catalog(db: AsyncSession, **settings: Any) -> None:
    db.add(SiteSettings(site_title="Raw Escape", tagline="", footer_summary="", **settings))
    peak = _trip("peak", region="Western Ghats", difficulty="Hard")
    beach = _trip("beach")
    db.add_all(
        [
            _batch(peak, "P4", 40),
            _batch(peak, "P1", 10),
            _batch(peak, "P3", 30),
            _batch(peak, "P2", 20),
            _batch(beach, "B1", 15),
        ]
    )
    await db.commit()


@pytest.mark.asyncio
async def test_landing_cards_carry_dates_region_and_the_trips_next_departures(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    await _catalog(db_session)
    body = (await client.get("/api/public/landing")).json()
    cards = {card["batchCode"]: card for card in body["upcomingBatches"]}
    assert list(cards) == ["P1", "B1", "P2", "P3", "P4"]

    p3 = cards["P3"]
    assert p3["startDate"] == str(date.today() + timedelta(days=30))
    assert p3["difficulty"] == "Hard"
    assert p3["region"] == "Western Ghats"
    # Every card of a trip shows the same first three departures, earliest first.
    pill_ids = [pill["id"] for pill in p3["datePills"]]
    assert pill_ids == [cards["P1"]["id"], cards["P2"]["id"], cards["P3"]["id"]]
    assert [pill["id"] for pill in cards["P4"]["datePills"]] == pill_ids
    assert p3["datePills"][0]["seatsLeft"] == 10
    assert [pill["id"] for pill in cards["B1"]["datePills"]] == [cards["B1"]["id"]]
    assert cards["B1"]["region"] is None

    assert body["batchesUpdatedAt"] is not None
    assert body["batchDiscovery"]["primaryCtaLabel"] == DEFAULT_BATCH_DISCOVERY["primary_cta_label"]


@pytest.mark.asyncio
async def test_landing_uses_stored_batch_discovery(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    stored = {**DEFAULT_BATCH_DISCOVERY, "show_month_filter": False, "date_pill_limit": 1}
    await _catalog(db_session, batch_discovery=stored)
    config = (await client.get("/api/public/landing")).json()["batchDiscovery"]
    assert config["showMonthFilter"] is False
    assert config["datePillLimit"] == 1


def test_invalid_stored_batch_discovery_falls_back_to_defaults() -> None:
    assert resolve_batch_discovery({"date_pill_limit": 9}).date_pill_limit == 3
    assert resolve_batch_discovery(None).any_option_label == "Any"


@pytest.mark.asyncio
async def test_admin_saves_batch_discovery_and_rejects_bad_values(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.CONTENT_MANAGER)
    config = {
        "showMonthFilter": True,
        "showRegionFilter": False,
        "showDifficultyFilter": True,
        "showCategoryPills": False,
        "showFreshnessBadge": False,
        "monthFilterLabel": "  When  ",
        "regionFilterLabel": "Where",
        "difficultyFilterLabel": "Effort",
        "anyOptionLabel": "All",
        "freshnessLabel": "Dates refreshed",
        "datePillLimit": 2,
        "primaryCtaLabel": "See dates",
        "whatsappCtaEnabled": False,
        "whatsappCtaLabel": "Chat",
    }
    res = await client.put(
        SETTINGS_URL, json={"siteTitle": "Raw Escape", "batchDiscovery": config}, headers=headers
    )
    assert res.status_code == 200, res.text
    saved = res.json()["batchDiscovery"]
    # Fields the client omitted come back with their defaults.
    assert saved == {
        **config,
        "monthFilterLabel": "When",
        "fillingFastSeats": 5,
        "fillingFastLabel": "Filling Fast",
    }

    for bad in ({**config, "datePillLimit": 4}, {**config, "primaryCtaLabel": "  "}):
        res = await client.put(
            SETTINGS_URL, json={"siteTitle": "Raw Escape", "batchDiscovery": bad}, headers=headers
        )
        assert res.status_code == 422


@pytest.mark.asyncio
async def test_admin_sets_and_clears_trip_region(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.CONTENT_MANAGER)
    payload = {
        "slug": "kodachadri-trek",
        "title": "Kodachadri Trek",
        "locationSummary": "Shimoga, Karnataka",
        "durationLabel": "2D/1N",
        "basePriceInr": 2999,
        "coverImageUrl": "https://example.com/cover.jpg",
        "coverImageAlt": "Kodachadri",
        **TRAIL_DETAILS,
        "region": "  Western   Ghats ",
    }
    created = await client.post("/api/admin/trips", json=payload, headers=headers)
    assert created.status_code == 201, created.text
    assert created.json()["region"] == "Western Ghats"
    detail = (await client.get("/api/public/trips/kodachadri-trek")).json()
    assert detail["region"] == "Western Ghats"

    cleared = await client.patch(
        f"/api/admin/trips/{created.json()['id']}", json={"region": "  "}, headers=headers
    )
    assert cleared.status_code == 200
    assert cleared.json()["region"] is None
