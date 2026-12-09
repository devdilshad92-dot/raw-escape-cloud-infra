"""CMS settings for the trek-page Visual Altitude Landmark Scale."""

import pytest
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import AdminRoleSlug, SiteSettings
from app.schemas.public import DEFAULT_ALTITUDE_SCALE, resolve_altitude_scale
from tests.test_promo_codes import _auth_headers

CONFIG = {
    "enabled": True,
    "heading": "  Summit   Heights ",
    "subtitle": "  Compare peaks. ",
    "landmarks": [
        {"name": "Everest Base Camp", "altitudeM": 5364},
        {"name": "Sea Level", "altitudeM": 0},
        {"name": "Anamudi Peak", "altitudeM": 2695},
    ],
}


@pytest.mark.asyncio
async def test_public_settings_default_to_altitude_scale(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    db_session.add(SiteSettings(site_title="Raw Escape", tagline="", footer_summary=""))
    await db_session.commit()
    scale = (await client.get("/api/public/settings")).json()["altitudeScale"]
    assert scale["enabled"] is True
    assert scale["heading"] == "Elevation Benchmark Scale"
    assert [lm["altitudeM"] for lm in scale["landmarks"]] == [0, 2695, 3810, 5364]


@pytest.mark.asyncio
async def test_admin_saves_sorted_landmarks_and_rejects_invalid_payloads(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.CONTENT_MANAGER)
    res = await client.put(
        "/api/admin/settings",
        json={"siteTitle": "Raw Escape", "altitudeScale": CONFIG},
        headers=headers,
    )
    assert res.status_code == 200, res.text
    saved = res.json()["altitudeScale"]
    assert saved["heading"] == "Summit Heights"
    assert saved["subtitle"] == "Compare peaks."
    assert [lm["altitudeM"] for lm in saved["landmarks"]] == [0, 2695, 5364]

    public = (await client.get("/api/public/settings")).json()["altitudeScale"]
    assert len(public["landmarks"]) == 3

    for bad in (
        {**CONFIG, "heading": " "},
        {**CONFIG, "landmarks": [{"name": "Only One", "altitudeM": 100}]},
        {
            **CONFIG,
            "landmarks": [
                {"name": "Peak", "altitudeM": 100},
                {"name": "peak", "altitudeM": 200},
            ],
        },
        {
            **CONFIG,
            "landmarks": [
                {"name": "Sea", "altitudeM": -1},
                {"name": "Too High", "altitudeM": 9001},
            ],
        },
    ):
        err_res = await client.put(
            "/api/admin/settings",
            json={"siteTitle": "Raw Escape", "altitudeScale": bad},
            headers=headers,
        )
        assert err_res.status_code == 422, bad


def test_invalid_stored_altitude_scale_falls_back_to_defaults() -> None:
    assert resolve_altitude_scale(None).heading == DEFAULT_ALTITUDE_SCALE["heading"]
    assert len(resolve_altitude_scale({"landmarks": []}).landmarks) == 4

