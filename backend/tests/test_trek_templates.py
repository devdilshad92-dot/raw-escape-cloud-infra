"""Reusable trek-form starter templates (L9)."""

import pytest
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import AdminRoleSlug
from tests.test_rbac_team import _make_admin


@pytest.mark.asyncio
async def test_template_crud_forbidden_fields_and_archive(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _, ops = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)
    _, content = await _make_admin(db_session, AdminRoleSlug.CONTENT_MANAGER)

    # Prices, coordinates, empty content, and day altitude/place are rejected.
    for bad_content in (
        {},
        {"basePriceInr": 4999, "difficulty": "Easy"},
        {"latitude": 12.5, "difficulty": "Easy"},
        {"itinerary": [{"title": "Day 1", "altitudeFt": 5000}]},
        {"itinerary": [{"title": "Day 1", "distanceKm": 10}]},
        {"itinerary": [{"title": "Day 1", "durationHours": 5}]},
        {"itinerary": [{"title": "Day 1", "start": {"name": "Base"}}]},
    ):
        res = await client.post(
            "/api/admin/trek-templates",
            headers=ops,
            json={"name": "Bad", "content": bad_content},
        )
        assert res.status_code == 422, bad_content

    created = await client.post(
        "/api/admin/trek-templates",
        headers=content,
        json={
            "name": "Weekend Ridge Template",
            "description": "Reusable starter.",
            "content": {
                "durationLabel": "2D/1N",
                "difficulty": "Moderate",
                "itinerary": [
                    {
                        "title": "Base arrival",
                        "description": "Reach camp.",
                        "stay": "Homestay",
                        "meals": ["Dinner", "Breakfast"],
                        "terrain": ["Forest"],
                        "transport": ["Jeep"],
                        "notes": "Briefing at camp.",
                    }
                ],
                "inclusions": ["Meals during trek"],
            },
        },
    )
    assert created.status_code == 201, created.text
    tpl = created.json()
    assert tpl["dayCount"] == 1
    assert tpl["isArchived"] is False
    assert set(tpl["sections"]) == {"durationLabel", "difficulty", "itinerary", "inclusions"}
    assert tpl["content"]["itinerary"][0]["meals"] == ["Breakfast", "Dinner"]

    # List filter active / archived / all.
    active_list = (
        await client.get("/api/admin/trek-templates", headers=ops, params={"archived": "active"})
    ).json()
    assert [row["id"] for row in active_list] == [tpl["id"]]

    # Full replace.
    updated = await client.put(
        f"/api/admin/trek-templates/{tpl['id']}",
        headers=ops,
        json={
            "name": "Renamed Template",
            "content": {"dietOptions": ["Vegetarian", "Vegan"]},
        },
    )
    assert updated.status_code == 200
    assert updated.json()["sections"] == ["dietOptions"]
    assert updated.json()["dayCount"] == 0

    # Archive & restore (idempotent); editing archived -> 409.
    arch1 = await client.post(f"/api/admin/trek-templates/{tpl['id']}/archive", headers=ops)
    arch2 = await client.post(f"/api/admin/trek-templates/{tpl['id']}/archive", headers=ops)
    assert arch1.status_code == 200 and arch2.status_code == 200
    assert arch1.json()["isArchived"] is True

    edit_arch = await client.put(
        f"/api/admin/trek-templates/{tpl['id']}",
        headers=ops,
        json={"name": "Nope", "content": {"difficulty": "Easy"}},
    )
    assert edit_arch.status_code == 409

    rest = await client.post(f"/api/admin/trek-templates/{tpl['id']}/restore", headers=ops)
    assert rest.status_code == 200 and rest.json()["isArchived"] is False


@pytest.mark.asyncio
async def test_template_from_trip_strips_route_fields_and_checks_empty(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _, ops = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)
    trip = (
        await client.post(
            "/api/admin/trips",
            headers=ops,
            json={
                "slug": "tpl-source-trek",
                "title": "Source Trek",
                "locationSummary": "North Range",
                "durationLabel": "3D/2N",
                "difficulty": "Easy",
                "basePriceInr": 5500,
                "coverImageUrl": "https://example.com/cover.jpg",
                "coverImageAlt": "Cover",
                "latitude": 12.5,
                "longitude": 75.5,
                "itinerary": [
                    {
                        "day": 1,
                        "title": "Climb Day",
                        "description": "Walk up.",
                        "altitudeFt": 6200,
                        "distanceKm": 9.5,
                        "durationHours": 5.5,
                        "stay": "Campsite",
                        "meals": ["Lunch", "Dinner"],
                        "terrain": ["Rocky"],
                        "transport": ["Bus"],
                        "notes": "Start early.",
                        "start": {"name": "Trailhead", "elevationM": 1200},
                        "end": {"name": "Camp One", "elevationM": 1800},
                    }
                ],
                "inclusions": ["Guide"],
                "exclusions": [],
                "dietOptions": ["Vegetarian"],
            },
        )
    ).json()

    # Chosen section with no content -> 422.
    empty = await client.post(
        f"/api/admin/trek-templates/from-trip/{trip['id']}",
        headers=ops,
        json={"name": "Empty", "sections": ["exclusions"]},
    )
    assert empty.status_code == 422

    # Valid extraction strips altitudes, distances, durations, and places.
    created = await client.post(
        f"/api/admin/trek-templates/from-trip/{trip['id']}",
        headers=ops,
        json={
            "name": "Copied Template",
            "sections": ["itinerary", "inclusions", "dietOptions"],
        },
    )
    assert created.status_code == 201, created.text
    content = created.json()["content"]
    assert set(created.json()["sections"]) == {"itinerary", "inclusions", "dietOptions"}
    day = content["itinerary"][0]
    assert day["title"] == "Climb Day"
    assert day["stay"] == "Campsite"
    assert day["meals"] == ["Lunch", "Dinner"]
    assert day["terrain"] == ["Rocky"]
    assert day["transport"] == ["Bus"]
    assert day["notes"] == "Start early."
    for forbidden in ("altitudeFt", "distanceKm", "durationHours", "start", "end", "waypoints"):
        assert forbidden not in day


@pytest.mark.asyncio
async def test_trek_templates_roles(client: AsyncClient, db_session: AsyncSession) -> None:
    _, finance = await _make_admin(db_session, AdminRoleSlug.FINANCE_MANAGER)
    _, leader = await _make_admin(db_session, AdminRoleSlug.TREK_LEADER)
    for headers in (finance, leader):
        assert (await client.get("/api/admin/trek-templates", headers=headers)).status_code == 403
        assert (
            await client.post(
                "/api/admin/trek-templates",
                headers=headers,
                json={"name": "No", "content": {"difficulty": "Easy"}},
            )
        ).status_code == 403
