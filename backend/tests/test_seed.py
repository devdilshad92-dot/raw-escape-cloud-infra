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
    assert trips_count == 5
    assert batches_count == 5

    landing_res = await client.get("/api/public/landing")
    assert landing_res.status_code == 200
    payload = landing_res.json()
    slugs = {batch["tripSlug"] for batch in payload["upcomingBatches"]}
    assert slugs == {
        "netravathi-peak",
        "kedarkantha",
        "kodikuthimala",
        "wayanad",
        "goa",
    }

