"""Trip how-to-reach notes and cancellation policy: admin management and public exposure."""

import pytest
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import AdminRoleSlug, Trip
from app.schemas.public import compact_how_to_reach
from tests.test_promo_codes import _auth_headers, _batch
from tests.trail_details import TRAIL_DETAILS

POLICY = "  Full refund up to 15 days before departure.\n50% up to 7 days. No refund after.  "


def test_compact_how_to_reach_drops_blank_and_unknown_modes() -> None:
    assert compact_how_to_reach(None) is None
    assert compact_how_to_reach({"bus": "  ", "ferry": "Boat"}) is None
    assert compact_how_to_reach({"bus": " KSRTC to Kottigehara ", "air": None}) == {
        "bus": "KSRTC to Kottigehara"
    }
    assert compact_how_to_reach(["not", "a", "dict"]) is None


@pytest.mark.asyncio
async def test_admin_sets_and_clears_travel_info(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.CONTENT_MANAGER)
    batch = await _batch(db_session)
    url = f"/api/admin/trips/{batch.trip_id}"

    res = await client.patch(
        url,
        json={
            "howToReach": {
                "bus": " Overnight KSRTC from Bengaluru to Kottigehara ",
                "train": "",
                "air": "Mangaluru airport, then a 3-hour drive",
            },
            "cancellationPolicy": POLICY,
        },
        headers=headers,
    )
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["howToReach"] == {
        "bus": "Overnight KSRTC from Bengaluru to Kottigehara",
        "train": None,
        "air": "Mangaluru airport, then a 3-hour drive",
        "road": None,
    }
    assert body["cancellationPolicy"] == POLICY.strip()

    stored = await db_session.get(Trip, batch.trip_id)
    await db_session.refresh(stored)
    assert stored is not None
    assert stored.how_to_reach == {
        "bus": "Overnight KSRTC from Bengaluru to Kottigehara",
        "air": "Mangaluru airport, then a 3-hour drive",
    }

    detail = (await client.get("/api/public/trips/netravathi-peak")).json()
    assert detail["howToReach"]["air"] == "Mangaluru airport, then a 3-hour drive"
    assert detail["howToReach"]["train"] is None
    assert detail["cancellationPolicy"].startswith("Full refund")

    # Other edits leave the notes alone.
    await client.patch(url, json={"title": "Netravathi Peak Trek"}, headers=headers)
    assert (await client.get("/api/public/trips/netravathi-peak")).json()["cancellationPolicy"]

    cleared = await client.patch(
        url,
        json={"howToReach": {"bus": " ", "road": ""}, "cancellationPolicy": "   "},
        headers=headers,
    )
    assert cleared.json()["howToReach"] is None
    assert cleared.json()["cancellationPolicy"] is None
    detail = (await client.get("/api/public/trips/netravathi-peak")).json()
    assert detail["howToReach"] is None
    assert detail["cancellationPolicy"] is None


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "body",
    [
        {"howToReach": {"bus": "x" * 1001}},
        {"cancellationPolicy": "x" * 4001},
        {"howToReach": "by bus"},
    ],
)
async def test_travel_info_validation(
    client: AsyncClient, db_session: AsyncSession, body: dict
) -> None:
    headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.CONTENT_MANAGER)
    batch = await _batch(db_session)
    res = await client.patch(f"/api/admin/trips/{batch.trip_id}", json=body, headers=headers)
    assert res.status_code == 422


@pytest.mark.asyncio
async def test_trip_create_accepts_travel_info(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.CONTENT_MANAGER)
    res = await client.post(
        "/api/admin/trips",
        json={
            "slug": "kodikuthimala",
            "title": "Kodikuthimala",
            "locationSummary": "Malappuram",
            "durationLabel": "1D",
            "basePriceInr": 999,
            "coverImageUrl": "https://example.com/c.jpg",
            "coverImageAlt": "Cover",
            **TRAIL_DETAILS,
            "howToReach": {"road": "Park at the base village."},
            "cancellationPolicy": "Non-refundable.",
        },
        headers=headers,
    )
    assert res.status_code == 201, res.text
    assert res.json()["howToReach"]["road"] == "Park at the base village."
    assert res.json()["cancellationPolicy"] == "Non-refundable."


@pytest.mark.asyncio
async def test_legacy_or_malformed_stored_notes_never_break_the_page(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    batch = await _batch(db_session)
    trip = await db_session.get(Trip, batch.trip_id)
    assert trip is not None
    trip.how_to_reach = {"bus": 42, "ferry": "Boat", "train": "Mangaluru Central"}
    await db_session.commit()
    detail = (await client.get("/api/public/trips/netravathi-peak")).json()
    assert detail["howToReach"]["train"] == "Mangaluru Central"
    assert detail["howToReach"]["bus"] is None
