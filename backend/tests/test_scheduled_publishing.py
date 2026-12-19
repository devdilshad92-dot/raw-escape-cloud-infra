"""Tests for scheduled publishing window across every public surface."""

from datetime import UTC, datetime, timedelta

from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.clock import today_ist
from app.models import Batch, SiteSettings, Trip


async def _seed_scheduled_world(db: AsyncSession) -> tuple[Trip, Batch, Trip, Batch, Trip, Batch]:
    now = datetime.now(UTC)
    db.add(SiteSettings(site_title="Raw Escape", tagline="Treks", footer_summary=""))

    live_trip = Trip(
        slug="live-trek",
        title="Live Trek",
        location_summary="Kerala",
        duration_label="2D/1N",
        base_price_inr=2999,
        cover_image_url="https://cdn.example.com/live.jpg",
        cover_image_alt="Live",
        is_published=True,
        publish_at=now - timedelta(hours=1),
        unpublish_at=now + timedelta(days=2),
    )
    future_trip = Trip(
        slug="future-trek",
        title="Future Trek",
        location_summary="Kerala",
        duration_label="2D/1N",
        base_price_inr=2999,
        cover_image_url="https://cdn.example.com/future.jpg",
        cover_image_alt="Future",
        is_published=True,
        publish_at=now + timedelta(days=2),
    )
    expired_trip = Trip(
        slug="expired-trek",
        title="Expired Trek",
        location_summary="Kerala",
        duration_label="2D/1N",
        base_price_inr=2999,
        cover_image_url="https://cdn.example.com/expired.jpg",
        cover_image_alt="Expired",
        is_published=True,
        unpublish_at=now - timedelta(minutes=5),
    )
    db.add_all([live_trip, future_trip, expired_trip])
    await db.flush()

    start = today_ist() + timedelta(days=10)
    end = start + timedelta(days=1)
    live_batch = Batch(
        trip_id=live_trip.id,
        batch_code="LIVE-1",
        start_date=start,
        end_date=end,
        price_inr=2999,
        total_seats=10,
        status="OPEN",
        is_published=True,
    )
    future_batch = Batch(
        trip_id=future_trip.id,
        batch_code="FUT-1",
        start_date=start,
        end_date=end,
        price_inr=2999,
        total_seats=10,
        booked_seats=10,
        status="FULL",
        is_published=True,
    )
    expired_batch = Batch(
        trip_id=expired_trip.id,
        batch_code="EXP-1",
        start_date=start,
        end_date=end,
        price_inr=2999,
        total_seats=10,
        status="OPEN",
        is_published=True,
    )
    db.add_all([live_batch, future_batch, expired_batch])
    await db.commit()
    return live_trip, live_batch, future_trip, future_batch, expired_trip, expired_batch


async def test_every_public_surface_hides_scheduled_and_expired_trips(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _live_trip, live_batch, _future_trip, future_batch, _expired_trip, expired_batch = (
        await _seed_scheduled_world(db_session)
    )

    # Catalog & search
    trips_resp = await client.get("/api/public/trips")
    assert trips_resp.status_code == 200
    slugs = [t["slug"] for t in trips_resp.json()]
    assert slugs == ["live-trek"]

    search_resp = await client.get("/api/public/trips?search=Future")
    assert search_resp.json() == []

    # Detail
    assert (await client.get("/api/public/trips/live-trek")).status_code == 200
    assert (await client.get("/api/public/trips/future-trek")).status_code == 404
    assert (await client.get("/api/public/trips/expired-trek")).status_code == 404

    # Batches
    batches_resp = await client.get("/api/public/batches")
    assert [b["batchCode"] for b in batches_resp.json()] == ["LIVE-1"]

    # Sitemap
    sitemap = (await client.get("/sitemap.xml")).text
    assert "/destinations/live-trek" in sitemap
    assert "/destinations/future-trek" not in sitemap
    assert "/destinations/expired-trek" not in sitemap

    # Brochures
    assert (await client.get("/api/public/trips/future-trek/brochure.pdf")).status_code == 404
    assert (await client.get("/api/public/trips/expired-trek/brochure.pdf")).status_code == 404

    # Quote
    for hidden_batch in (future_batch, expired_batch):
        q = await client.post(
            "/api/public/pricing/quote",
            json={"batchId": str(hidden_batch.id), "seatCount": 1},
        )
        assert q.status_code == 404

    # Booking creation
    for hidden_batch in (future_batch, expired_batch):
        b = await client.post(
            "/api/public/bookings",
            json={
                "batchId": str(hidden_batch.id),
                "seatCount": 1,
                "leadName": "Asha",
                "leadEmail": "asha@example.com",
                "leadPhone": "9876543210",
            },
        )
        assert b.status_code == 404

    # Waitlist
    w = await client.post(
        f"/api/public/batches/{future_batch.id}/waitlist",
        json={
            "name": "Asha",
            "email": "asha@example.com",
            "phone": "9876543210",
            "seatsRequested": 1,
        },
    )
    assert w.status_code == 404

    # Valid quote works on the live batch
    ok_q = await client.post(
        "/api/public/pricing/quote",
        json={"batchId": str(live_batch.id), "seatCount": 1},
    )
    assert ok_q.status_code == 200
