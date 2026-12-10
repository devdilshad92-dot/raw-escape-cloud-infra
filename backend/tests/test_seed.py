import pytest
from httpx import AsyncClient
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Batch, Category, SiteSettings, Trip
from scripts.seed import seed_database


@pytest.mark.asyncio
async def test_seed_database_is_idempotent_and_populates_all_treks(
    client: AsyncClient,
    db_session: AsyncSession,
) -> None:
    await seed_database(db_session)
    # Second invocation must be a no-op with zero duplicates
    await seed_database(db_session)

    settings_count = await db_session.scalar(select(func.count()).select_from(SiteSettings))
    categories_count = await db_session.scalar(select(func.count()).select_from(Category))
    trips_count = await db_session.scalar(select(func.count()).select_from(Trip))
    batches_count = await db_session.scalar(select(func.count()).select_from(Batch))

    assert settings_count == 1
    assert categories_count == 4
    assert trips_count == 8
    assert batches_count == 8

    landing_res = await client.get("/api/public/landing")
    assert landing_res.status_code == 200
    payload = landing_res.json()
    slugs = {batch["tripSlug"] for batch in payload["upcomingBatches"]}
    assert {"netravathi-peak", "kedarkantha", "kodikuthimala", "wayanad", "goa"} <= slugs


FLAGSHIP_SLUGS = (
    "netravathi-peak",
    "kedarkantha",
    "sar-pass",
    "triund",
    "hampta-pass-chandratal",
)


@pytest.mark.asyncio
async def test_seed_populates_the_five_flagship_treks(
    client: AsyncClient,
    db_session: AsyncSession,
) -> None:
    await seed_database(db_session)
    await seed_database(db_session)

    for slug in FLAGSHIP_SLUGS:
        count = await db_session.scalar(
            select(func.count()).select_from(Trip).where(Trip.slug == slug)
        )
        assert count == 1, slug
        res = await client.get(f"/api/public/trips/{slug}")
        assert res.status_code == 200, slug
        assert len(res.json()["batches"]) == 1, slug

    netravathi = (await client.get("/api/public/trips/netravathi-peak")).json()
    assert netravathi["basePriceInr"] == 2599
    assert netravathi["originalPriceInr"] == 3699
    assert netravathi["advanceAmountInr"] == 1000
    assert netravathi["reportingTimeLabel"] == "10:30 PM at Mangalore Central Railway Station"
    assert "₹1,599" in netravathi["malayalamSummary"]
    assert "Forest permit" in netravathi["inclusions"]

    kedarkantha = (await client.get("/api/public/trips/kedarkantha")).json()
    assert kedarkantha["advanceAmountInr"] == 999
    assert kedarkantha["groupDiscountLabel"] == "Group Discount Available"
    assert [(p["id"], p["priceInr"]) for p in kedarkantha["packages"]] == [
        ("dehradun", 4999),
        ("delhi", 6499),
        ("kerala", 8499),
    ]
    assert kedarkantha["packages"][0]["originalPriceInr"] == 6499
    rent = {g["name"]: g["rentPriceInr"] for g in kedarkantha["gearItems"] if g["rentPriceInr"]}
    buy = {g["name"]: g["buyPriceInr"] for g in kedarkantha["gearItems"] if g["buyPriceInr"]}
    assert rent == {
        "Jacket": 400,
        "Trekking Shoes": 400,
        "Trek Pants": 250,
        "Headlamp": 150,
        "Thermo Flask": 300,
        "Wooden Stick": 50,
    }
    assert set(buy) == {"Gloves", "Woolen Cap", "Scarf", "Socks", "Raincoat"}
    assert set(buy.values()) == {150}
    assert [g["category"] for g in kedarkantha["packingList"]] == [
        "Clothing",
        "Footwear",
        "Accessories",
        "Documents",
    ]

    sar_pass = (await client.get("/api/public/trips/sar-pass")).json()
    assert (sar_pass["basePriceInr"], sar_pass["originalPriceInr"]) == (4999, 5999)
    assert sar_pass["maxAltitudeM"] == 4206

    triund = (await client.get("/api/public/trips/triund")).json()
    assert (triund["basePriceInr"], triund["originalPriceInr"]) == (1799, 1999)
    assert any("Bonfire" in line for line in triund["exclusions"])

    hampta = (await client.get("/api/public/trips/hampta-pass-chandratal")).json()
    assert (hampta["basePriceInr"], hampta["originalPriceInr"]) == (5499, 5999)
    assert "Kerala Group Departure" in hampta["batches"][0]["vibeBadges"]


@pytest.mark.asyncio
async def test_seed_backfills_new_fields_without_overwriting_admin_edits(
    db_session: AsyncSession,
) -> None:
    await seed_database(db_session)
    kedarkantha = await db_session.scalar(select(Trip).where(Trip.slug == "kedarkantha"))
    assert kedarkantha is not None
    # A trip seeded before these fields existed, plus one admin edit to keep.
    kedarkantha.packages = []
    kedarkantha.gear_items = []
    kedarkantha.advance_amount_inr = None
    kedarkantha.reporting_time_label = None
    kedarkantha.group_discount_label = "Flat 10% off for 6+"
    await db_session.commit()

    await seed_database(db_session)
    await db_session.refresh(kedarkantha)

    assert len(kedarkantha.packages) == 3
    assert len(kedarkantha.gear_items) == 11
    assert kedarkantha.advance_amount_inr == 999
    assert kedarkantha.reporting_time_label is not None
    assert kedarkantha.group_discount_label == "Flat 10% off for 6+"

