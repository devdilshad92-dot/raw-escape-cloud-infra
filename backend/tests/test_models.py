from datetime import date

import pytest
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.models import Batch, Category, SiteSettings, Trip


@pytest.mark.asyncio
async def test_site_settings_defaults_and_persistence(db_session: AsyncSession) -> None:
    settings = SiteSettings(
        site_title="Raw Escape",
        tagline="Tours & Expeditions",
        footer_summary="Raw Escape Tours & Expeditions",
    )
    db_session.add(settings)
    await db_session.commit()
    await db_session.refresh(settings)

    assert settings.id == 1
    assert len(settings.sections_config) == 3
    assert settings.announcement_visible is False


@pytest.mark.asyncio
async def test_category_trip_and_batch_relationships(db_session: AsyncSession) -> None:
    category = Category(slug="weekend", label="Weekend Treks", display_order=1)
    trip = Trip(
        slug="netravathi-peak",
        title="Netravathi Peak Trek",
        location_summary="Chikmagalur, Western Ghats",
        duration_label="2D/1N",
        difficulty="Moderate",
        base_price_inr=2599,
        cover_image_url="https://example.com/netravathi.jpg",
        cover_image_alt="Netravathi Peak",
        categories=[category],
    )
    batch = Batch(
        trip=trip,
        batch_code="Batch #38",
        start_date=date(2026, 12, 19),
        end_date=date(2026, 12, 20),
        price_inr=2599,
        total_seats=20,
        booked_seats=14,
        reserved_seats=2,
    )
    db_session.add_all([category, trip, batch])
    await db_session.commit()

    result = await db_session.execute(
        select(Trip)
        .options(selectinload(Trip.categories), selectinload(Trip.batches))
        .where(Trip.slug == "netravathi-peak")
    )
    loaded_trip = result.scalar_one()
    assert [c.slug for c in loaded_trip.categories] == ["weekend"]
    assert len(loaded_trip.batches) == 1
    assert loaded_trip.batches[0].seats_filled == 16
    assert loaded_trip.batches[0].seats_left == 4


@pytest.mark.asyncio
async def test_batch_capacity_check_constraint_enforced(db_session: AsyncSession) -> None:
    trip = Trip(
        slug="kedarkantha",
        title="Kedarkantha Trek",
        location_summary="Sankri, Uttarakhand",
        duration_label="5D/4N",
        difficulty="Moderate",
        base_price_inr=4999,
        cover_image_url="https://example.com/kedarkantha.jpg",
        cover_image_alt="Kedarkantha Trek",
    )
    bad_batch = Batch(
        trip=trip,
        batch_code="Batch #14",
        start_date=date(2026, 12, 24),
        end_date=date(2026, 12, 28),
        price_inr=4999,
        total_seats=10,
        booked_seats=8,
        reserved_seats=3,
    )
    db_session.add_all([trip, bad_batch])

    with pytest.raises(IntegrityError):
        await db_session.commit()
    await db_session.rollback()

