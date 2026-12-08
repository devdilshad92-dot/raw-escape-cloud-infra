from datetime import date, timedelta

import pytest
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Batch, Category, SiteSettings, SocialGalleryItem, Trip


async def _seed_sample_catalog(db: AsyncSession) -> None:
    today = date.today()
    settings = SiteSettings(
        site_title="Raw Escape",
        tagline="Tours & Expeditions",
        logo_url="/raw-escape-logo-badge.svg",
        footer_summary="Raw Escape Tours & Expeditions • Bengaluru & Dehradun",
        whatsapp_url="https://wa.me/919845022190",
        social_links=[
            {
                "id": "ig",
                "platform": "instagram",
                "label": "Instagram",
                "url": "https://instagram.com/rawescape.in",
            }
        ],
        announcement_message="Netravathi Batch #38: 4 seats left",
        announcement_cta_label="View",
        announcement_cta_href="#upcoming-treks-heading",
        announcement_visible=True,
        hero_headline="Let's escape | Raw world | Real peoples",
        hero_subheadline="Unfiltered small-batch treks.",
        hero_image_url="https://example.com/hero.jpg",
        hero_image_alt="Trekkers on ridge",
        hero_cta_label="View Live Batches",
        hero_cta_href="#upcoming-treks-heading",
        social_gallery={
            "heading": "Moments from Raw Escape",
            "subtitle": "Trail dispatches",
            "ctaLabel": "Follow",
            "ctaUrl": "https://instagram.com/rawescape.in",
        },
    )
    weekend = Category(slug="weekend", label="Weekend Treks", display_order=1, is_active=True)
    himalayan = Category(slug="himalayan", label="Himalayan", display_order=2, is_active=True)
    archived = Category(slug="archived", label="Archived", display_order=3, is_active=False)

    netravathi = Trip(
        slug="netravathi-peak",
        title="Netravathi Peak Trek",
        location_summary="Chikmagalur, Western Ghats",
        duration_label="2D/1N",
        difficulty="Moderate",
        short_description="Grassland ridge trek in Kudremukh range.",
        description="Full itinerary description.",
        base_price_inr=2599,
        cover_image_url="https://example.com/netravathi.jpg",
        cover_image_alt="Netravathi Peak",
        itinerary=[{"day": 1, "title": "Basecamp Arrival", "description": "Briefing and trek."}],
        inclusions=["Forest permits", "Meals"],
        exclusions=["Personal gear"],
        pickup_points=[{"name": "Bengaluru", "time": "21:30"}],
        is_featured=True,
        is_published=True,
        categories=[weekend],
    )
    kedarkantha = Trip(
        slug="kedarkantha",
        title="Kedarkantha Trek",
        location_summary="Sankri, Uttarakhand",
        duration_label="5D/4N",
        difficulty="Moderate",
        short_description="Classic winter snow summit trek.",
        base_price_inr=4999,
        cover_image_url="https://example.com/kedarkantha.jpg",
        cover_image_alt="Kedarkantha Trek",
        is_featured=False,
        is_published=True,
        categories=[himalayan],
    )
    draft_trip = Trip(
        slug="secret-draft",
        title="Draft Trek",
        location_summary="Nowhere",
        duration_label="1D",
        difficulty="Easy",
        base_price_inr=999,
        cover_image_url="https://example.com/draft.jpg",
        cover_image_alt="Draft",
        is_published=False,
        categories=[weekend],
    )

    upcoming_netravathi = Batch(
        trip=netravathi,
        batch_code="Batch #38",
        start_date=today + timedelta(days=7),
        end_date=today + timedelta(days=8),
        price_inr=2599,
        total_seats=20,
        booked_seats=14,
        reserved_seats=2,
        status="OPEN",
        is_published=True,
    )
    past_netravathi = Batch(
        trip=netravathi,
        batch_code="Batch #37",
        start_date=today - timedelta(days=10),
        end_date=today - timedelta(days=9),
        price_inr=2599,
        total_seats=20,
        booked_seats=20,
        reserved_seats=0,
        status="OPEN",
        is_published=True,
    )
    upcoming_kedarkantha = Batch(
        trip=kedarkantha,
        batch_code="Batch #14",
        start_date=today + timedelta(days=14),
        end_date=today + timedelta(days=18),
        price_inr=4999,
        total_seats=20,
        booked_seats=13,
        reserved_seats=0,
        status="OPEN",
        is_published=True,
    )
    unpublished_batch = Batch(
        trip=draft_trip,
        batch_code="Batch #1",
        start_date=today + timedelta(days=5),
        end_date=today + timedelta(days=6),
        price_inr=999,
        total_seats=10,
        booked_seats=0,
        reserved_seats=0,
        status="OPEN",
        is_published=True,
    )

    ridge_walk = SocialGalleryItem(
        caption="Ridge Walk",
        image_url="https://example.com/m1.jpg",
        image_alt="Ridge Walk",
        post_url="https://instagram.com/p/1",
        display_order=1,
        is_active=True,
    )

    db.add_all(
        [
            settings,
            ridge_walk,
            weekend,
            himalayan,
            archived,
            netravathi,
            kedarkantha,
            draft_trip,
            upcoming_netravathi,
            past_netravathi,
            upcoming_kedarkantha,
            unpublished_batch,
        ]
    )
    await db.commit()


@pytest.mark.asyncio
async def test_landing_returns_404_when_settings_missing(client: AsyncClient) -> None:
    response = await client.get("/api/public/landing")
    assert response.status_code == 404
    assert response.json()["error"]["code"] == "not_found"


@pytest.mark.asyncio
async def test_landing_payload_matches_frontend_contract(
    client: AsyncClient,
    db_session: AsyncSession,
) -> None:
    await _seed_sample_catalog(db_session)

    response = await client.get("/api/public/landing")
    assert response.status_code == 200
    data = response.json()

    # Exact camelCase contract expected by /frontend/src/types/landing.ts
    assert data["siteSettings"]["siteTitle"] == "Raw Escape"
    assert data["siteSettings"]["logoUrl"] == "/raw-escape-logo-badge.svg"
    assert data["announcement"]["isVisible"] is True
    assert data["hero"]["headline"] == "Let's escape | Raw world | Real peoples"

    assert [c["slug"] for c in data["categories"]] == ["weekend", "himalayan"]

    batches = data["upcomingBatches"]
    assert len(batches) == 2
    assert batches[0]["tripSlug"] == "netravathi-peak"
    assert batches[0]["batchCode"] == "Batch #38"
    assert batches[0]["priceFormatted"] == "₹2,599"
    assert batches[0]["seatsLeft"] == 4
    assert batches[0]["seatsFilled"] == 16
    assert batches[0]["totalSeats"] == 20
    assert batches[0]["categorySlugs"] == ["weekend"]
    assert batches[1]["tripSlug"] == "kedarkantha"

    assert data["socialGallery"]["heading"] == "Moments from Raw Escape"
    # Layouts saved before the reviews section existed get it appended.
    assert [s["key"] for s in data["sections"]][-1] == "faqs"
    assert len(data["sections"]) == 6
    assert data["reviews"] == []
    assert data["faqs"] == []
    assert data["beginnerGuide"] is None


@pytest.mark.asyncio
async def test_public_settings_and_categories_endpoints(
    client: AsyncClient,
    db_session: AsyncSession,
) -> None:
    await _seed_sample_catalog(db_session)

    settings_res = await client.get("/api/public/settings")
    assert settings_res.status_code == 200
    assert settings_res.json()["siteTitle"] == "Raw Escape"

    cat_res = await client.get("/api/public/categories")
    assert cat_res.status_code == 200
    assert [c["slug"] for c in cat_res.json()] == ["weekend", "himalayan"]


@pytest.mark.asyncio
async def test_public_trips_filtering_and_detail(
    client: AsyncClient,
    db_session: AsyncSession,
) -> None:
    await _seed_sample_catalog(db_session)

    all_res = await client.get("/api/public/trips")
    assert all_res.status_code == 200
    assert [t["slug"] for t in all_res.json()] == ["netravathi-peak", "kedarkantha"]

    filtered_res = await client.get("/api/public/trips", params={"category": "himalayan"})
    assert filtered_res.status_code == 200
    assert [t["slug"] for t in filtered_res.json()] == ["kedarkantha"]

    search_res = await client.get("/api/public/trips", params={"search": "Chikmagalur"})
    assert search_res.status_code == 200
    assert [t["slug"] for t in search_res.json()] == ["netravathi-peak"]

    detail_res = await client.get("/api/public/trips/netravathi-peak")
    assert detail_res.status_code == 200
    detail = detail_res.json()
    assert detail["inclusions"] == ["Forest permits", "Meals"]
    assert len(detail["batches"]) == 1
    assert detail["batches"][0]["batchCode"] == "Batch #38"

    draft_res = await client.get("/api/public/trips/secret-draft")
    assert draft_res.status_code == 404


@pytest.mark.asyncio
async def test_public_batches_filtering(
    client: AsyncClient,
    db_session: AsyncSession,
) -> None:
    await _seed_sample_catalog(db_session)

    res = await client.get("/api/public/batches", params={"category": "weekend"})
    assert res.status_code == 200
    batches = res.json()
    assert len(batches) == 1
    assert batches[0]["batchCode"] == "Batch #38"

