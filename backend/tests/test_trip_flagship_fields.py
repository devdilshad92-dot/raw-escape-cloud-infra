"""Trip-wide advance default, group discount label, reporting time and Malayalam summary."""

import pytest
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import AdminRoleSlug, Trip
from app.schemas.brochure import AdminBrochureRequest
from tests.test_brochure_customizer import _customised_trip, _render
from tests.test_promo_codes import QUOTE_URL, _auth_headers, _batch
from tests.test_trip_packages import _packaged_batch

# ---------------------------------------------------------------- advance fallback chain


async def _quote(client: AsyncClient, batch_id: object, **extra: object) -> dict:
    res = await client.post(QUOTE_URL, json={"batchId": str(batch_id), "seatCount": 2, **extra})
    assert res.status_code == 200, res.text
    return res.json()


@pytest.mark.asyncio
async def test_trip_advance_applies_when_batch_sets_none(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    batch = await _batch(db_session, price=2599)
    trip = await db_session.get(Trip, batch.trip_id)
    assert trip is not None
    trip.advance_amount_inr = 1000
    await db_session.commit()

    body = await _quote(client, batch.id)
    assert body["advanceAmountInr"] == 1000
    assert body["advanceTotalInr"] == 2000
    # 2 × 2,599 = 5,198; balance payable at camp.
    assert body["balanceAfterAdvanceInr"] == 3198


@pytest.mark.asyncio
async def test_batch_and_package_advances_win_over_the_trip_default(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    batch = await _packaged_batch(db_session, price=2500)
    trip = await db_session.get(Trip, batch.trip_id)
    assert trip is not None
    trip.advance_amount_inr = 999
    await db_session.commit()

    # The Kochi package sets its own 1,000 deposit.
    assert (await _quote(client, batch.id, packageId="kochi"))["advanceAmountInr"] == 1000
    # Bengaluru has none, so the trip default applies...
    assert (await _quote(client, batch.id, packageId="bengaluru"))["advanceAmountInr"] == 999
    # ...until the batch sets its own.
    batch.advance_amount_inr = 800
    await db_session.commit()
    assert (await _quote(client, batch.id, packageId="bengaluru"))["advanceAmountInr"] == 800


@pytest.mark.asyncio
async def test_trip_advance_is_dropped_when_not_below_the_discounted_total(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    # 2 × 1,000 deposit is not below 2 × 1,200 less a 20% group discount (1,920).
    batch = await _batch(db_session, price=1200, group_min=2, group_percent=20)
    trip = await db_session.get(Trip, batch.trip_id)
    assert trip is not None
    trip.advance_amount_inr = 1000
    await db_session.commit()

    body = await _quote(client, batch.id)
    assert body["advanceTotalInr"] is None


# ---------------------------------------------------------------- admin CMS and public API


@pytest.mark.asyncio
async def test_admin_edits_flagship_fields_and_public_api_exposes_them(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.CONTENT_MANAGER)
    batch = await _batch(db_session, price=2599)
    url = f"/api/admin/trips/{batch.trip_id}"

    res = await client.patch(
        url,
        headers=headers,
        json={
            "advanceAmountInr": 1000,
            "groupDiscountLabel": "  Group   Discount Available ",
            "reportingTimeLabel": "10:30 PM at Mangalore Central Railway Station",
            "malayalamSummary": "  നേത്രാവതി പീക്ക്\nബാക്കി ക്യാമ്പിൽ  ",
        },
    )
    assert res.status_code == 200, res.text
    admin_body = res.json()
    assert admin_body["advanceAmountInr"] == 1000
    assert admin_body["groupDiscountLabel"] == "Group Discount Available"
    # Line breaks in the Malayalam summary are kept; only the ends are trimmed.
    assert admin_body["malayalamSummary"] == "നേത്രാവതി പീക്ക്\nബാക്കി ക്യാമ്പിൽ"

    detail = (await client.get("/api/public/trips/netravathi-peak")).json()
    assert detail["advanceAmountInr"] == 1000
    assert detail["groupDiscountLabel"] == "Group Discount Available"
    assert detail["reportingTimeLabel"] == "10:30 PM at Mangalore Central Railway Station"
    assert detail["malayalamSummary"].startswith("നേത്രാവതി")

    summary = next(
        t for t in (await client.get("/api/public/trips")).json() if t["slug"] == "netravathi-peak"
    )
    assert summary["advanceAmountInr"] == 1000
    assert summary["groupDiscountLabel"] == "Group Discount Available"
    assert "malayalamSummary" not in summary

    cleared = await client.patch(
        url,
        headers=headers,
        json={"advanceAmountInr": None, "groupDiscountLabel": " ", "malayalamSummary": None},
    )
    assert cleared.status_code == 200
    assert cleared.json()["advanceAmountInr"] is None
    assert cleared.json()["groupDiscountLabel"] is None
    assert cleared.json()["malayalamSummary"] is None


@pytest.mark.asyncio
async def test_admin_rejects_trip_advance_not_below_base_price(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.CONTENT_MANAGER)
    batch = await _batch(db_session, price=2599)
    url = f"/api/admin/trips/{batch.trip_id}"

    too_high = await client.patch(url, headers=headers, json={"advanceAmountInr": 2599})
    assert too_high.status_code == 409

    ok = await client.patch(url, headers=headers, json={"advanceAmountInr": 1000})
    assert ok.status_code == 200
    # Lowering the price below the saved advance is refused too.
    lowered = await client.patch(url, headers=headers, json={"basePriceInr": 900})
    assert lowered.status_code == 409

    create = await client.post(
        "/api/admin/trips",
        headers=headers,
        json={
            "slug": "triund",
            "title": "Triund Trek",
            "locationSummary": "McLeod Ganj",
            "durationLabel": "2D/1N",
            "basePriceInr": 1799,
            "advanceAmountInr": 1799,
            "coverImageUrl": "https://example.com/c.jpg",
            "coverImageAlt": "Cover",
        },
    )
    assert create.status_code == 422


@pytest.mark.asyncio
async def test_editing_flagship_fields_requires_admin_auth(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    batch = await _batch(db_session, price=2599)
    res = await client.patch(
        f"/api/admin/trips/{batch.trip_id}", json={"reportingTimeLabel": "6:30 AM"}
    )
    assert res.status_code == 401


# ---------------------------------------------------------------- brochure


@pytest.mark.parametrize("template", ["emerald_expedition", "editorial_heritage"])
def test_brochure_prints_the_reporting_time(template: str) -> None:
    trip = _customised_trip(
        reporting_time_label="6:30 AM at Prince Chowk, near Dehradun Railway Station",
        pickup_points=[{"name": "Prince Chowk", "time": "06:30", "location": "Dehradun"}],
    )
    context, html = _render(trip, AdminBrochureRequest(template=template))
    assert context["trip"]["reporting_time_label"].startswith("6:30 AM")
    assert "Reporting time:" in html
    assert "Prince Chowk, near Dehradun Railway Station" in html


def test_brochure_omits_the_reporting_line_when_unset() -> None:
    _, html = _render(_customised_trip(), AdminBrochureRequest(template="emerald_expedition"))
    assert "Reporting time:" not in html
