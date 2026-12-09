"""Idempotent database seed script for local Raw Escape Trek Discovery development.

Usage (from `/backend`):
    .venv/bin/python -m scripts.seed
"""

import asyncio
import copy
from datetime import date, timedelta
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import AsyncSessionLocal
from app.models import Batch, Category, SiteSettings, SocialGalleryItem, Trip
from app.schemas.public import (
    DEFAULT_ALTITUDE_SCALE,
    DEFAULT_BATCH_DISCOVERY,
    DEFAULT_COST_SPLITTER,
    DEFAULT_DEPARTURE_HUB,
    DEFAULT_LIVE_WEATHER,
    DEFAULT_NAVIGATION,
    DEFAULT_POST_BOOKING_ADDONS,
    DEFAULT_READINESS_CHECK,
    DEFAULT_TREK_COMPARISON,
)

CATEGORY_SEEDS: list[dict[str, Any]] = [
    {
        "slug": "weekend",
        "label": "Weekend Treks",
        "description": "Quick 1–3 day escapes from Bengaluru and Kerala.",
        "display_order": 1,
    },
    {
        "slug": "himalayan",
        "label": "Himalayan",
        "description": "Multi-day high-altitude snow and ridge expeditions.",
        "display_order": 2,
    },
    {
        "slug": "camping",
        "label": "Camping",
        "description": "Tented basecamps under mountain and coastal skies.",
        "display_order": 3,
    },
    {
        "slug": "coastal",
        "label": "Coastal & Offbeat",
        "description": "Ridge walks overlooking Arabian Sea coves and trails.",
        "display_order": 4,
    },
]


# Demo hero carousel slides (editable in Admin → Site & Hero CMS).
HERO_SLIDE_SEEDS: list[dict[str, str]] = [
    {
        "id": "netravathi",
        "image_url": "https://images.unsplash.com/photo-1551632811-561732d1e306?auto=format&fit=crop&w=1600&q=80",
        "image_alt": "Group of trekkers hiking along a misty green mountain ridge",
        "badge_text": "Weekend Western Ghats",
        "headline": "Let's escape | Raw world | Real peoples",
        "subheadline": "Small-batch treks from Bengaluru with certified trek leaders.",
        "primary_cta_label": "View Live Batches",
        "primary_cta_href": "#upcoming-treks-heading",
        "secondary_cta_label": "Explore Destinations",
        "secondary_cta_href": "/destinations",
    },
    {
        "id": "kedarkantha",
        "image_url": "https://images.unsplash.com/photo-1464822759023-fed622ff2c3b?auto=format&fit=crop&w=1600&q=80",
        "image_alt": "Snow-covered Himalayan ridge under a clear blue sky",
        "badge_text": "Winter Himalaya",
        "headline": "Summit Kedarkantha in the snow",
        "subheadline": "Six days above Sankri with Juda Ka Talab camp and 360° peak views.",
        "primary_cta_label": "See the Trek",
        "primary_cta_href": "/destinations/kedarkantha",
        "secondary_cta_label": "",
        "secondary_cta_href": "",
    },
    {
        "id": "kodikuthimala",
        "image_url": "https://images.unsplash.com/photo-1501785888041-af3ef285b470?auto=format&fit=crop&w=1600&q=80",
        "image_alt": "Mountain lake framed by forested hills at golden hour",
        "badge_text": "Kerala Highlands",
        "headline": "Sunrise above the clouds at Kodikuthimala",
        "subheadline": "A short Malappuram climb to one of Kerala's best sunrise viewpoints.",
        "primary_cta_label": "See the Trek",
        "primary_cta_href": "/destinations/kodikuthimala",
        "secondary_cta_label": "",
        "secondary_cta_href": "",
    },
]


TRUST_BADGE_SEEDS: list[str] = [
    "Malayalam-speaking trek leaders",
    "Kerala & Bengaluru departures",
    "Small groups, fixed batches",
    "Group discounts available",
]


SOCIAL_GALLERY_SEEDS: list[dict[str, Any]] = [
    {
        "caption": "Netravathi #38",
        "image_url": "https://images.unsplash.com/photo-1551632811-561732d1e306?auto=format&fit=crop&w=800&q=80",
        "image_alt": "Netravathi Peak ridge walk",
        "post_url": "https://instagram.com/rawescape.in",
        "display_order": 1,
    },
    {
        "caption": "Kedarkantha",
        "image_url": "https://images.unsplash.com/photo-1464822759023-fed622ff2c3b?auto=format&fit=crop&w=800&q=80",
        "image_alt": "Kedarkantha snow ridge",
        "post_url": "https://instagram.com/rawescape.in",
        "display_order": 2,
    },
    {
        "caption": "Kodikuthimala",
        "image_url": "https://images.unsplash.com/photo-1501785888041-af3ef285b470?auto=format&fit=crop&w=800&q=80",
        "image_alt": "Kodikuthimala misty valley",
        "post_url": "https://instagram.com/rawescape.in",
        "display_order": 3,
    },
    {
        "caption": "Goa Coast",
        "image_url": "https://images.unsplash.com/photo-1507525428034-b723cf961d3e?auto=format&fit=crop&w=800&q=80",
        "image_alt": "South Goa coastal trail",
        "post_url": "https://instagram.com/rawescape.in",
        "display_order": 4,
    },
]


def _build_trip_seeds(today: date) -> list[dict[str, Any]]:
    return [
        {
            "slug": "netravathi-peak",
            "title": "Netravathi Peak Trek",
            "location_summary": "Chikmagalur, Western Ghats",
            "region": "Western Ghats",
            "vibe_badges": ["Sunrise Summit", "Beginner-Friendly"],
            "duration_label": "2D/1N",
            "difficulty": "Moderate",
            "short_description": (
                "Emerald shola forests, misty grassland ridges, and a sunrise summit in Kudremukh."
            ),
            "description": (
                "A guided small-batch Western Ghats expedition starting from Bengaluru, "
                "combining forest stream crossings, Samse homestay hospitality, and the "
                "panoramic Netravathi summit climb."
            ),
            "base_price_inr": 2599,
            "cover_image_url": "https://images.unsplash.com/photo-1551632811-561732d1e306?auto=format&fit=crop&w=1200&q=80",
            "cover_image_alt": "Trekkers ascending emerald mountain grasslands",
            "gallery_images": [
                {
                    "url": "https://images.unsplash.com/photo-1551632811-561732d1e306?auto=format&fit=crop&w=1200&q=80",
                    "alt": "Misty green ridge trail",
                    "caption": "Morning ridge ascent",
                }
            ],
            "itinerary": [
                {
                    "day": 1,
                    "title": "Bengaluru Departure & Basecamp",
                    "description": "Overnight non-AC pushback transit to Samse homestay.",
                },
                {
                    "day": 2,
                    "title": "Netravathi Summit & Return",
                    "description": "Guided 12 km ridge trek, packed trail lunch, evening return.",
                },
            ],
            "inclusions": [
                "Round-trip non-AC transport from Bengaluru",
                "Forest entry permits & trek leader",
                "2 breakfasts, 1 packed lunch, 1 dinner",
                "Shared homestay accommodation",
            ],
            "exclusions": [
                "Personal trekking shoes and rain gear",
                "Meals during highway transit",
            ],
            "pickup_points": [
                {"name": "Indiranagar Metro Station", "time": "21:30", "location": "Bengaluru"},
                {"name": "Majestic", "time": "22:15", "location": "Bengaluru"},
                {"name": "Yeshwanthpur", "time": "22:45", "location": "Bengaluru"},
            ],
            "is_featured": True,
            "categories": ["weekend", "camping"],
            "batches": [
                {
                    "batch_code": "Batch #38",
                    "vibe_badges": ["Full Moon Batch"],
                    "start_date": today + timedelta(days=5),
                    "end_date": today + timedelta(days=6),
                    "price_inr": 2599,
                    "total_seats": 20,
                    "booked_seats": 14,
                    "reserved_seats": 2,
                    "status": "OPEN",
                }
            ],
        },
        {
            "slug": "kedarkantha",
            "title": "Kedarkantha Trek",
            "location_summary": "Sankri, Uttarakhand",
            "region": "Himalayas",
            "vibe_badges": ["Snow Trek", "Himalayan Summit"],
            "show_elevation_profile": True,
            # Approximate Sankri base-camp coordinates for the dev weather card; edit in the CMS.
            "latitude": 31.08,
            "longitude": 78.18,
            "trail_condition": "SNOW_COVERED",
            "trail_status_note": "Microspikes recommended above Juda Ka Talab.",
            "duration_label": "5D/4N",
            "difficulty": "Moderate",
            "short_description": (
                "Classic Himalayan winter summit trek through snow-laden pine forests."
            ),
            "description": (
                "Climb to 12,500 ft above Sankri village with certified mountaineering guides, "
                "Juda Ka Talab high-altitude camp, and 360-degree Himalayan peak views."
            ),
            "base_price_inr": 4999,
            "cover_image_url": "https://images.unsplash.com/photo-1464822759023-fed622ff2c3b?auto=format&fit=crop&w=1200&q=80",
            "cover_image_alt": "Snow-dusted Himalayan ridge at sunrise",
            "gallery_images": [],
            "itinerary": [
                {
                    "day": 1,
                    "title": "Dehradun to Sankri",
                    "description": "Scenic mountain drive along the Tons river valley.",
                    "altitude_ft": 6400,
                },
                {
                    "day": 2,
                    "title": "Sankri to Juda Ka Talab",
                    "description": "Pine and oak forest climb to alpine lake campsite.",
                    "altitude_ft": 9100,
                    "distance_km": 4,
                },
                {
                    "day": 3,
                    "title": "Kedarkantha Basecamp",
                    "description": "Short acclimatization trek above tree line.",
                    "altitude_ft": 11250,
                    "distance_km": 4,
                },
                {
                    "day": 4,
                    "title": "Summit Push & Hargaon",
                    "description": "Pre-dawn summit climb and descent through snow ridges.",
                    "altitude_ft": 12500,
                    "distance_km": 9,
                },
                {
                    "day": 5,
                    "title": "Return to Dehradun",
                    "description": "Descend to Sankri and drive back by evening.",
                    "altitude_ft": 6400,
                    "distance_km": 6,
                },
            ],
            "inclusions": [
                "All camp meals and nutritious trail snacks",
                "Alpine tents, sleeping bags, microspikes & gaiters",
                "Certified trek leader and local support crew",
            ],
            "exclusions": [
                "Travel to and from Dehradun",
                "Personal winter layering and backpack offloading",
            ],
            "pickup_points": [
                {"name": "Dehradun Railway Station", "time": "06:30", "location": "Dehradun"},
            ],
            "is_featured": True,
            "categories": ["himalayan", "camping"],
            "batches": [
                {
                    "batch_code": "Batch #14",
                    "start_date": today + timedelta(days=12),
                    "end_date": today + timedelta(days=16),
                    "price_inr": 4999,
                    "total_seats": 20,
                    "booked_seats": 13,
                    "reserved_seats": 0,
                    "status": "OPEN",
                }
            ],
        },
        {
            "slug": "kodikuthimala",
            "title": "Kodikuthimala Sunrise Trek",
            "location_summary": "Malappuram, Kerala",
            "region": "Kerala",
            "vibe_badges": ["Monsoon Greens"],
            "duration_label": "1D",
            "difficulty": "Easy",
            "short_description": (
                "Known as the Ooty of Malappuram — rolling mist-covered meadows and ridge trails."
            ),
            "description": (
                "Beginner-friendly one-day ridge trek through Amminikkadan hills featuring "
                "panoramic Western Ghats views and group trail breakfast."
            ),
            "base_price_inr": 1299,
            "cover_image_url": "https://images.unsplash.com/photo-1501785888041-af3ef285b470?auto=format&fit=crop&w=1200&q=80",
            "cover_image_alt": "Misty green valley hills in Kerala",
            "gallery_images": [],
            "itinerary": [
                {
                    "day": 1,
                    "title": "Sunrise Ridge Walk & Watchtower",
                    "description": "Early morning ascent, meadow walk, and local Kerala breakfast.",
                }
            ],
            "inclusions": [
                "Local trek coordinators & entry fees",
                "Traditional Kerala breakfast & refreshments",
            ],
            "exclusions": ["Personal travel to Perinthalmanna meetup point"],
            "pickup_points": [
                {"name": "Perinthalmanna Town", "time": "05:30", "location": "Malappuram"},
            ],
            "is_featured": False,
            "categories": ["weekend"],
            "batches": [
                {
                    "batch_code": "Batch #22",
                    "start_date": today + timedelta(days=9),
                    "end_date": today + timedelta(days=9),
                    "price_inr": 1299,
                    "total_seats": 25,
                    "booked_seats": 18,
                    "reserved_seats": 1,
                    "status": "OPEN",
                }
            ],
        },
        {
            "slug": "wayanad",
            "title": "Wayanad Shola & Camp Trail",
            "location_summary": "Wayanad, Kerala",
            "region": "Kerala",
            "vibe_badges": ["Monsoon Greens"],
            "duration_label": "2D/1N",
            "difficulty": "Moderate",
            "short_description": (
                "Tea estate trails, misty ridge viewpoints, and hillside tented camping."
            ),
            "description": (
                "Weekend community expedition in the Wayanad highlands with guided forest trails, "
                "waterfall stops, and campfire storytelling."
            ),
            "base_price_inr": 2899,
            "cover_image_url": "https://images.unsplash.com/photo-1506744038136-46273834b3fb?auto=format&fit=crop&w=1200&q=80",
            "cover_image_alt": "Wayanad forest valley and mist",
            "gallery_images": [],
            "itinerary": [
                {
                    "day": 1,
                    "title": "Basecamp Check-in & Sunset Ridge",
                    "description": "Arrive in Meppadi, short hike, and campfire dinner.",
                },
                {
                    "day": 2,
                    "title": "Shola Forest Trail & Return",
                    "description": "Guided morning hike through tea estates and waterfalls.",
                },
            ],
            "inclusions": [
                "Tented accommodation & sleeping gear",
                "Dinner and breakfast",
                "Guided trail permits",
            ],
            "exclusions": ["Transit to Meppadi basecamp"],
            "pickup_points": [
                {"name": "Kalpetta Bus Stand", "time": "08:00", "location": "Wayanad"},
            ],
            "is_featured": False,
            "categories": ["weekend", "camping"],
            "batches": [
                {
                    "batch_code": "Batch #19",
                    "start_date": today + timedelta(days=19),
                    "end_date": today + timedelta(days=20),
                    "price_inr": 2899,
                    "total_seats": 18,
                    "booked_seats": 10,
                    "reserved_seats": 2,
                    "status": "OPEN",
                }
            ],
        },
        {
            "slug": "goa",
            "title": "South Goa Coastal Ridge & Camp",
            "location_summary": "Canacona, South Goa",
            "region": "Goa",
            "vibe_badges": ["Beach Camping"],
            "duration_label": "3D/2N",
            "difficulty": "Easy",
            "short_description": (
                "Cliffside coastal hikes, hidden coves, and beachside camp evenings."
            ),
            "description": (
                "Explore Goa beyond tourist beaches via guided coastal headland hikes, "
                "kayaking sessions, and community camp nights in South Goa."
            ),
            "base_price_inr": 4499,
            "cover_image_url": "https://images.unsplash.com/photo-1507525428034-b723cf961d3e?auto=format&fit=crop&w=1200&q=80",
            "cover_image_alt": "South Goa coastal trail and ocean cove",
            "gallery_images": [],
            "itinerary": [
                {
                    "day": 1,
                    "title": "Campsite Arrival & Sunset Cove",
                    "description": "Check in near Agonda and hike to hidden headland.",
                },
                {
                    "day": 2,
                    "title": "Coastal Cliff Traverse",
                    "description": "Guided trek across Cabo de Rama ridge and secret coves.",
                },
                {
                    "day": 3,
                    "title": "Morning Kayaking & Departure",
                    "description": "Calm backwater paddle and trip wrap-up.",
                },
            ],
            "inclusions": [
                "2 nights coastal camp stay",
                "Guided headland treks & kayaking session",
                "Breakfasts and camp dinner",
            ],
            "exclusions": ["Intercity train/bus tickets to Margao"],
            "pickup_points": [
                {"name": "Madgaon Railway Station", "time": "09:30", "location": "Goa"},
            ],
            "is_featured": False,
            "categories": ["weekend", "coastal", "camping"],
            "batches": [
                {
                    "batch_code": "Batch #09",
                    "start_date": today + timedelta(days=26),
                    "end_date": today + timedelta(days=28),
                    "price_inr": 4499,
                    "total_seats": 22,
                    "booked_seats": 15,
                    "reserved_seats": 0,
                    "status": "OPEN",
                }
            ],
        },
    ]


async def seed_database(session: AsyncSession) -> None:
    """Idempotently populate SiteSettings, Categories, Trips, Batches, and gallery photos."""
    settings_result = await session.execute(select(SiteSettings).limit(1))
    settings = settings_result.scalar_one_or_none()
    if settings is None:
        settings = SiteSettings(
            site_title="Raw Escape",
            tagline="Tours & Expeditions",
            logo_url="/raw-escape-logo-badge.svg",
            footer_summary="Raw Escape Tours & Expeditions • Kerala, Bengaluru & Himalayas",
            whatsapp_url="https://wa.me/919249007332",
            contact_email="hello@rawescape.in",
            contact_phone="+91 92490 07332",
            social_links=[
                {
                    "id": "instagram",
                    "platform": "instagram",
                    "label": "Instagram",
                    "url": "https://instagram.com/rawescape.in",
                },
                {
                    "id": "youtube",
                    "platform": "youtube",
                    "label": "YouTube",
                    "url": "https://youtube.com/@rawescape",
                },
            ],
            announcement_message="Netravathi Batch #38: 4 seats left • Bengaluru pickup",
            announcement_cta_label="View",
            announcement_cta_href="#upcoming-treks-heading",
            announcement_visible=True,
            hero_headline="Let's escape | Raw world | Real peoples",
            hero_subheadline=(
                "Unfiltered small-batch treks across the Western Ghats, Kerala, and Himalayas."
            ),
            hero_image_url="https://images.unsplash.com/photo-1551632811-561732d1e306?auto=format&fit=crop&w=1600&q=80",
            hero_image_alt="Group of trekkers hiking along a misty green mountain ridge",
            hero_cta_label="View Live Batches",
            hero_cta_href="#upcoming-treks-heading",
            social_gallery={
                "heading": "Moments from Raw Escape (@rawescape.in)",
                "subtitle": "Unfiltered trail dispatches from recent batches across India.",
                "ctaLabel": "Follow @rawescape.in",
                "ctaUrl": "https://instagram.com/rawescape.in",
            },
            trust_badges=list(TRUST_BADGE_SEEDS),
            navigation=copy.deepcopy(DEFAULT_NAVIGATION),
            batch_discovery=copy.deepcopy(DEFAULT_BATCH_DISCOVERY),
            trek_comparison=copy.deepcopy(DEFAULT_TREK_COMPARISON),
            post_booking_addons=copy.deepcopy(DEFAULT_POST_BOOKING_ADDONS),
            readiness_check=copy.deepcopy(DEFAULT_READINESS_CHECK),
            live_weather=copy.deepcopy(DEFAULT_LIVE_WEATHER),
            cost_splitter=copy.deepcopy(DEFAULT_COST_SPLITTER),
            departure_hub=copy.deepcopy(DEFAULT_DEPARTURE_HUB),
            altitude_scale=copy.deepcopy(DEFAULT_ALTITUDE_SCALE),
            enable_squad_referrals=True,
            referral_discount_inr=250,
            hero_slides=copy.deepcopy(HERO_SLIDE_SEEDS),
        )
        session.add(settings)
    else:
        if not settings.trust_badges:
            # Backfill databases seeded before trust badges existed; admins edit them in the CMS.
            settings.trust_badges = list(TRUST_BADGE_SEEDS)
        if not settings.navigation:
            settings.navigation = copy.deepcopy(DEFAULT_NAVIGATION)
        if not settings.batch_discovery:
            settings.batch_discovery = copy.deepcopy(DEFAULT_BATCH_DISCOVERY)
        if not settings.trek_comparison:
            settings.trek_comparison = copy.deepcopy(DEFAULT_TREK_COMPARISON)
        if not settings.post_booking_addons:
            settings.post_booking_addons = copy.deepcopy(DEFAULT_POST_BOOKING_ADDONS)
        if not settings.readiness_check:
            settings.readiness_check = copy.deepcopy(DEFAULT_READINESS_CHECK)
        if not settings.live_weather:
            settings.live_weather = copy.deepcopy(DEFAULT_LIVE_WEATHER)
        if not settings.cost_splitter:
            settings.cost_splitter = copy.deepcopy(DEFAULT_COST_SPLITTER)
        if not settings.departure_hub:
            settings.departure_hub = copy.deepcopy(DEFAULT_DEPARTURE_HUB)
        if not settings.altitude_scale:
            settings.altitude_scale = copy.deepcopy(DEFAULT_ALTITUDE_SCALE)
        if not settings.hero_slides:
            settings.hero_slides = copy.deepcopy(HERO_SLIDE_SEEDS)
        if settings.referral_discount_inr is None:
            settings.referral_discount_inr = 250

    has_gallery_items = await session.scalar(select(SocialGalleryItem.id).limit(1))
    if has_gallery_items is None:
        session.add_all(
            [SocialGalleryItem(**item, is_active=True) for item in SOCIAL_GALLERY_SEEDS]
        )

    category_map: dict[str, Category] = {}
    for cat_data in CATEGORY_SEEDS:
        res = await session.execute(select(Category).where(Category.slug == cat_data["slug"]))
        category = res.scalar_one_or_none()
        if category is None:
            category = Category(**cat_data, is_active=True)
            session.add(category)
        category_map[cat_data["slug"]] = category

    await session.flush()

    today = date.today()
    for trip_data in _build_trip_seeds(today):
        batches_data = trip_data.pop("batches")
        category_slugs = trip_data.pop("categories")

        res = await session.execute(select(Trip).where(Trip.slug == trip_data["slug"]))
        trip = res.scalar_one_or_none()
        if trip is None:
            trip = Trip(
                **trip_data,
                is_published=True,
                categories=[category_map[slug] for slug in category_slugs],
            )
            session.add(trip)
            await session.flush()
        else:
            if trip.region is None and trip_data.get("region"):
                # Backfill trips seeded before regions existed; admins edit them in the CMS.
                trip.region = trip_data["region"]
            if not trip.vibe_badges and trip_data.get("vibe_badges"):
                trip.vibe_badges = trip_data["vibe_badges"]
            if trip.latitude is None and trip_data.get("latitude") is not None:
                trip.latitude = trip_data["latitude"]
                trip.longitude = trip_data["longitude"]
            if trip.trail_condition is None and trip_data.get("trail_condition"):
                trip.trail_condition = trip_data["trail_condition"]
                trip.trail_status_note = trip_data.get("trail_status_note")
            has_figures = any(
                isinstance(day, dict) and day.get("altitude_ft") is not None
                for day in trip.itinerary or []
            )
            if trip_data.get("show_elevation_profile") and not has_figures:
                # Backfill sample elevation figures once; later admin edits are kept.
                trip.itinerary = trip_data["itinerary"]
                trip.show_elevation_profile = True

        for batch_data in batches_data:
            batch_res = await session.execute(
                select(Batch).where(
                    Batch.trip_id == trip.id,
                    Batch.batch_code == batch_data["batch_code"],
                )
            )
            if batch_res.scalar_one_or_none() is None:
                session.add(Batch(trip_id=trip.id, is_published=True, **batch_data))

    await session.commit()


async def main() -> None:
    async with AsyncSessionLocal() as session:
        await seed_database(session)


if __name__ == "__main__":
    asyncio.run(main())

