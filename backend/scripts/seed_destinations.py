"""Idempotent seed script to populate rich, complete Indian trekking destinations.

Does not modify existing trips or overwrite admin edits. Leaves `scripts.seed` untouched
so existing seed unit tests remain valid.

Usage (from `/backend`):
    .venv/bin/python -m scripts.seed_destinations
"""

import asyncio
from datetime import date, timedelta
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import AsyncSessionLocal
from app.models import Batch, Category, Trip

_UNSPLASH = "https://images.unsplash.com/{id}?auto=format&fit=crop&w=1200&q=80"

_STANDARD_CANCELLATION = (
    "• 30+ days before departure: 90% refund or 100% travel credit.\n"
    "• 15–29 days before departure: 50% refund or 75% travel credit.\n"
    "• 7–14 days before departure: 25% refund or 50% travel credit.\n"
    "• Under 7 days or no-show: Non-refundable (seat transfer allowed up to 48 hrs before start)."
)

_HIGH_ALT_PACKING: list[dict[str, Any]] = [
    {
        "category": "Clothing",
        "items": [
            "2 pairs thermal inner wear (merino or synthetic)",
            "2 fleece or woollen mid-layers",
            "Windproof insulated down/padded jacket (-5°C rated)",
            "2 quick-dry trekking pants (avoid denim)",
            "3–4 moisture-wicking full-sleeve T-shirts",
            "Rain poncho or waterproof shell jacket",
        ],
    },
    {
        "category": "Footwear",
        "items": [
            "High-ankle waterproof trekking boots with firm grip",
            "Lightweight camp sandals or floaters",
            "4 pairs woollen or merino trekking socks",
            "2 pairs quick-dry cotton liner socks",
        ],
    },
    {
        "category": "Accessories & Gear",
        "items": [
            "50–60 L rucksack with fitted rain cover",
            "20 L foldable daypack for summit push",
            "Headlamp with extra batteries",
            "Trekking poles (pair)",
            "UV-400 sunglasses, SPF 50 sunscreen & lip balm",
            "Woollen cap, waterproof gloves & neck gaiter",
            "Two 1 L reusable water bottles / insulated flask",
            "Personal first-aid kit, ORS & blister tape",
        ],
    },
    {
        "category": "Documents",
        "items": [
            "Original government photo ID + 2 photocopies",
            "2 passport-size photographs",
            "Signed medical fitness certificate (valid within 30 days)",
            "Emergency contact card",
        ],
    },
]

_WESTERN_GHATS_PACKING: list[dict[str, Any]] = [
    {
        "category": "Clothing",
        "items": [
            "2 quick-dry T-shirts",
            "Flexible trek pants or track pants",
            "Light fleece or windcheater for windy ridges",
            "Extra set of dry clothes for the return journey",
        ],
    },
    {
        "category": "Footwear",
        "items": [
            "Well-broken-in trekking shoes with deep lugs",
            "Floaters or slippers for base camp",
            "2 pairs quick-dry socks",
            "Leech socks (recommended June–November)",
        ],
    },
    {
        "category": "Accessories & Gear",
        "items": [
            "25–30 L backpack with rain cover",
            "Compact rain poncho or raincoat",
            "2 L water capacity + electrolytes",
            "Torch or headlamp with spare cells",
            "Quick-dry microfiber towel & personal toiletries",
            "Dry bag or zip-locks for phone & electronics",
        ],
    },
    {
        "category": "Documents",
        "items": [
            "Original government photo ID (Aadhaar / Driving Licence / Passport)",
            "Forest permit confirmation (shared by Raw Escape)",
        ],
    },
]

_COASTAL_PACKING: list[dict[str, Any]] = [
    {
        "category": "Clothing",
        "items": [
            "3 breathable cotton or quick-dry T-shirts",
            "2 pairs shorts or light trek pants",
            "Swimwear and a light cover-up",
            "Wide-brim hat or cap",
        ],
    },
    {
        "category": "Footwear",
        "items": [
            "Sport sandals or trail runners for rocky headlands",
            "Flip-flops for the beach camp",
        ],
    },
    {
        "category": "Accessories & Gear",
        "items": [
            "25–35 L backpack",
            "Reef-safe SPF 50 sunscreen & sunglasses",
            "2 L reusable water bottle",
            "Power bank, headlamp & waterproof phone pouch",
            "Quick-dry towel & insect repellent",
        ],
    },
    {
        "category": "Documents",
        "items": ["Original government photo ID"],
    },
]


def _next_seasonal(today: date, month: int, day: int) -> date:
    """Return the next occurrence of month/day at least 10 days from today."""
    candidate = date(today.year, month, day)
    if candidate < today + timedelta(days=10):
        candidate = date(today.year + 1, month, day)
    return candidate


def _two_batches(
    today: date,
    first_start: date,
    days_len: int,
    price: int,
    original_price: int | None,
    advance: int | None,
    code_prefix: str,
    total_seats: int = 18,
    second_gap_days: int = 14,
) -> list[dict[str, Any]]:
    second_start = first_start + timedelta(days=second_gap_days)
    if second_start <= today:
        second_start = today + timedelta(days=21)
    first: dict[str, Any] = {
        "batch_code": f"{code_prefix} #01",
        "start_date": first_start,
        "end_date": first_start + timedelta(days=days_len - 1),
        "price_inr": price,
        "original_price_inr": original_price,
        "advance_amount_inr": advance,
        "total_seats": total_seats,
        "booked_seats": max(3, total_seats // 3),
        "reserved_seats": 1,
        "status": "OPEN",
    }
    second: dict[str, Any] = {
        "batch_code": f"{code_prefix} #02",
        "start_date": second_start,
        "end_date": second_start + timedelta(days=days_len - 1),
        "price_inr": price,
        "original_price_inr": original_price,
        "advance_amount_inr": advance,
        "total_seats": total_seats,
        "booked_seats": max(1, total_seats // 6),
        "reserved_seats": 0,
        "status": "OPEN",
    }
    return [first, second]


def build_destination_seeds(today: date) -> list[dict[str, Any]]:
    """Build 17 rich Indian trekking destination records with full metadata."""
    brahmatal_start = _next_seasonal(today, 1, 18)
    vof_start = _next_seasonal(today, 7, 20)
    roopkund_start = _next_seasonal(today, 5, 22)
    kuari_start = _next_seasonal(today, 1, 12)
    bhrigu_start = _next_seasonal(today, 6, 8)
    kgl_start = _next_seasonal(today, 7, 15)
    tarsar_start = _next_seasonal(today, 8, 5)
    markha_start = _next_seasonal(today, 7, 10)
    sandakphu_start = _next_seasonal(today, 11, 8)

    return [
        # ------------------------------------------------------------------
        # 1. Brahmatal Winter Trek (Uttarakhand)
        # ------------------------------------------------------------------
        {
            "slug": "brahmatal",
            "title": "Brahmatal Winter Trek",
            "location_summary": "Lohajung, Chamoli, Uttarakhand",
            "region": "Himalayas",
            "vibe_badges": ["Snow Trek", "Frozen Lakes", "Panoramic Peaks"],
            "best_seasons": ["Dec", "Jan", "Feb", "Mar"],
            "diet_options": ["Vegetarian", "Egg", "Jain (on request)"],
            "duration_label": "6D/5N",
            "difficulty": "Easy to Moderate",
            "max_altitude_m": 3734,
            "latitude": 30.18,
            "longitude": 79.64,
            "trail_condition": "SNOW_COVERED",
            "trail_status_note": "Snowfields from Bekaltal onwards; microspikes issued at base.",
            "show_elevation_profile": True,
            "requires_permit": True,
            "short_description": (
                "Walk beside frozen alpine lakes with front-row views of Mt. Trishul and "
                "Nanda Ghunti on Uttarakhand's classic winter ridge trail."
            ),
            "description": (
                "Brahmatal is one of the finest winter snow treks in the Indian Himalayas. "
                "Starting from the quiet mountain village of Lohajung, the trail winds through "
                "dense oak and rhododendron forests to the tranquil frozen basins of Bekaltal "
                "and Brahmatal before rising along a dramatic ridge directly facing the towering "
                "massifs of Mt. Trishul (7,120 m) and Nanda Ghunti (6,309 m)."
            ),
            "base_price_inr": 6999,
            "original_price_inr": 8499,
            "advance_amount_inr": 1500,
            "group_discount_label": "Group Discount for 4+",
            "reporting_time_label": "6:30 AM at Dehradun Railway Station",
            "cover_image_url": _UNSPLASH.format(id="photo-1519681393784-d120267933ba"),
            "cover_image_alt": "Snow-clad Himalayan peaks towering under a crisp starry sky",
            "gallery_images": [
                {
                    "url": _UNSPLASH.format(id="photo-1483728642387-6c3bdd6c93e5"),
                    "alt": "Frozen alpine lake encircled by snowy ridges",
                    "caption": "Brahmatal ridge at sunrise",
                },
                {
                    "url": _UNSPLASH.format(id="photo-1454496522488-7a8e488e8606"),
                    "alt": "High Himalayan peaks piercing morning clouds",
                    "caption": "Mt. Trishul & Nanda Ghunti amphitheatre",
                },
            ],
            "route_label": "Dehradun → Lohajung → Bekaltal → Brahmatal → Dehradun",
            "brochure_tagline": "Frozen lakes beneath the shadow of Mt. Trishul",
            "brochure_theme": "ALPINE_SNOW",
            "brochure_cover_layout": "EDITORIAL_COLLAGE",
            "trip_highlights": [
                {"icon": "mountain", "label": "Max Altitude", "value": "12,250 ft"},
                {"icon": "route", "label": "Total Distance", "value": "24 km"},
                {"icon": "snowflake", "label": "Season", "value": "Dec – Mar"},
                {"icon": "tent", "label": "Stay", "value": "Guesthouse + Tents"},
            ],
            "itinerary": [
                {
                    "day": 1,
                    "title": "Dehradun to Lohajung",
                    "description": (
                        "Scenic mountain drive along the Alaknanda and Pindar rivers to "
                        "Lohajung base camp. Briefing and gear check in the evening."
                    ),
                    "altitude_ft": 7662,
                    "distance_km": 0,
                    "stay": "Guesthouse",
                    "meals": ["Dinner"],
                },
                {
                    "day": 2,
                    "title": "Lohajung to Bekaltal",
                    "description": (
                        "Gradual forest climb through Mandoli village and rhododendron groves "
                        "leading to the frozen lake campsite of Bekaltal."
                    ),
                    "altitude_ft": 9885,
                    "distance_km": 6,
                    "stay": "Alpine Tents",
                    "meals": ["Breakfast", "Lunch", "Snacks", "Dinner"],
                },
                {
                    "day": 3,
                    "title": "Bekaltal to Brahmatal",
                    "description": (
                        "Ascend past Telandi meadows into wide snowfields opening to dramatic "
                        "views of Trishul and Nanda Ghunti."
                    ),
                    "altitude_ft": 10440,
                    "distance_km": 7,
                    "stay": "Alpine Tents",
                    "meals": ["Breakfast", "Lunch", "Snacks", "Dinner"],
                },
                {
                    "day": 4,
                    "title": "Brahmatal Summit Push & Return to Lake Camp",
                    "description": (
                        "Early summit climb to 12,250 ft ridge for 360° Himalayan views; "
                        "descend back to camp for a warm meal."
                    ),
                    "altitude_ft": 12250,
                    "distance_km": 8,
                    "stay": "Alpine Tents",
                    "meals": ["Breakfast", "Lunch", "Snacks", "Dinner"],
                },
                {
                    "day": 5,
                    "title": "Brahmatal to Lohajung",
                    "description": "Steady descent through pine trails back to Lohajung village.",
                    "altitude_ft": 7662,
                    "distance_km": 7,
                    "stay": "Guesthouse",
                    "meals": ["Breakfast", "Lunch", "Dinner"],
                },
                {
                    "day": 6,
                    "title": "Lohajung to Dehradun",
                    "description": (
                        "Depart early after breakfast; reach Dehradun by approximately 7:30 PM."
                    ),
                    "altitude_ft": 2100,
                    "distance_km": 0,
                    "stay": "Departure",
                    "meals": ["Breakfast"],
                },
            ],
            "inclusions": [
                "Dehradun–Lohajung–Dehradun shared transport",
                "All meals from Day 1 dinner to Day 6 breakfast",
                "Guesthouse at Lohajung & triple-sharing alpine tents",
                "Microspikes, gaiters, sleeping bags & foam mats",
                "Forest permits, oxygen cylinder & certified trek leader",
            ],
            "exclusions": [
                "Personal trekking shoes, jacket & thermals",
                "Meals during highway transit",
                "Personal backpack offloading charges",
                "Travel insurance & emergency evacuation",
            ],
            "pickup_points": [
                {
                    "name": "Dehradun Railway Station",
                    "time": "06:30",
                    "location": "Dehradun, Uttarakhand",
                },
            ],
            "packing_list": _HIGH_ALT_PACKING,
            "how_to_reach": {
                "train": (
                    "Overnight trains from Delhi (Nanda Devi AC / Shatabdi) reach Dehradun "
                    "early morning."
                ),
                "air": "Fly into Jolly Grant Airport (DED), 45 min taxi from Dehradun station.",
                "bus": "Regular Volvo buses run from Delhi ISBT Kashmere Gate to Dehradun.",
                "road": "Approx. 210 km scenic drive from Dehradun to Lohajung (9–10 hrs).",
            },
            "cancellation_policy": _STANDARD_CANCELLATION,
            "seo_title": "Brahmatal Winter Trek | Frozen Lakes & Mt. Trishul",
            "seo_description": (
                "6D/5N Brahmatal snow trek from Dehradun with frozen lakes, "
                "alpine camps, and panoramic views of Mt. Trishul."
            ),
            "is_featured": True,
            "categories": ["himalayan", "camping"],
            "batches": _two_batches(
                today, brahmatal_start, 6, 6999, 8499, 1500, "BRM", total_seats=18
            ),
        },
        # ------------------------------------------------------------------
        # 2. Valley of Flowers & Hemkund Sahib (Uttarakhand)
        # ------------------------------------------------------------------
        {
            "slug": "valley-of-flowers",
            "title": "Valley of Flowers & Hemkund Sahib",
            "location_summary": "Govindghat, Chamoli, Uttarakhand",
            "region": "Himalayas",
            "vibe_badges": ["UNESCO Heritage", "Alpine Blooms", "Monsoon Classic"],
            "best_seasons": ["Jul", "Aug", "Sep"],
            "diet_options": ["Vegetarian", "Jain (on request)"],
            "duration_label": "6D/5N",
            "difficulty": "Moderate",
            "max_altitude_m": 4329,
            "latitude": 30.73,
            "longitude": 79.60,
            "trail_condition": "MONSOON_LUSH",
            "trail_status_note": "Peak wildflowers mid-July to late August. Rain gear essential.",
            "show_elevation_profile": True,
            "requires_permit": True,
            "short_description": (
                "Walk through a UNESCO World Heritage meadow bursting with 500+ Himalayan "
                "wildflowers, plus a climb to the sacred glacial lake of Hemkund Sahib."
            ),
            "description": (
                "Hidden in the upper reaches of the Garhwal Himalayas, the Valley of Flowers "
                "transforms into a riot of blue poppies, brahmakamal, and cobra lilies every "
                "monsoon. Base out of Ghangaria village with hot meals and cosy guesthouses "
                "as you explore both the floral valley and the 14,200 ft glacial tarn at Hemkund."
            ),
            "base_price_inr": 8999,
            "original_price_inr": 10999,
            "advance_amount_inr": 2000,
            "group_discount_label": "Group Discount for 4+",
            "reporting_time_label": "6:30 AM at Rishikesh / Dehradun",
            "cover_image_url": _UNSPLASH.format(id="photo-1506744038136-46273834b3fb"),
            "cover_image_alt": "Vibrant alpine valley surrounded by misty Himalayan walls",
            "gallery_images": [
                {
                    "url": _UNSPLASH.format(id="photo-1464822759023-fed622ff2c3b"),
                    "alt": "Snow-dusted ridges framing a green high-altitude valley",
                    "caption": "Pushpawati Valley morning mist",
                },
            ],
            "route_label": "Rishikesh → Govindghat → Ghangaria → Valley of Flowers → Hemkund",
            "brochure_tagline": "Five hundred wildflower species in a glacial amphitheatre",
            "brochure_theme": "MISTY_HIGHLANDS",
            "brochure_cover_layout": "EDITORIAL_COLLAGE",
            "trip_highlights": [
                {"icon": "mountain", "label": "Max Altitude", "value": "14,200 ft"},
                {"icon": "route", "label": "Total Distance", "value": "38 km"},
                {"icon": "sun", "label": "Best Window", "value": "Jul – Sep"},
                {"icon": "bed", "label": "Stay", "value": "Guesthouses"},
            ],
            "itinerary": [
                {
                    "day": 1,
                    "title": "Rishikesh / Dehradun to Govindghat",
                    "description": (
                        "Drive along Devprayag and Rudraprayag confluences to Govindghat "
                        "or Joshimath."
                    ),
                    "altitude_ft": 6000,
                    "distance_km": 0,
                    "stay": "Hotel / Guesthouse",
                    "meals": ["Dinner"],
                },
                {
                    "day": 2,
                    "title": "Govindghat to Ghangaria",
                    "description": (
                        "Short transfer to Poolna, then a steady stone-paved ascent beside "
                        "the roaring Lakshman Ganga river to Ghangaria."
                    ),
                    "altitude_ft": 10000,
                    "distance_km": 10,
                    "stay": "Guesthouse",
                    "meals": ["Breakfast", "Lunch", "Dinner"],
                },
                {
                    "day": 3,
                    "title": "Valley of Flowers Exploration",
                    "description": (
                        "Enter the national park early to stroll across endless alpine "
                        "meadows carpeted in seasonal blooms; return to Ghangaria by afternoon."
                    ),
                    "altitude_ft": 11500,
                    "distance_km": 10,
                    "stay": "Guesthouse",
                    "meals": ["Breakfast", "Packed Lunch", "Dinner"],
                },
                {
                    "day": 4,
                    "title": "Hemkund Sahib Glacial Lake",
                    "description": (
                        "Steep, rewarding climb to the high-altitude lake surrounded by seven "
                        "snow-capped peaks; return to Ghangaria."
                    ),
                    "altitude_ft": 14200,
                    "distance_km": 12,
                    "stay": "Guesthouse",
                    "meals": ["Breakfast", "Packed Lunch", "Dinner"],
                },
                {
                    "day": 5,
                    "title": "Ghangaria to Govindghat",
                    "description": "Descend comfortably to Poolna and transfer to Joshimath.",
                    "altitude_ft": 6000,
                    "distance_km": 10,
                    "stay": "Hotel / Guesthouse",
                    "meals": ["Breakfast", "Dinner"],
                },
                {
                    "day": 6,
                    "title": "Return Drive to Rishikesh / Dehradun",
                    "description": "Morning departure; reach Rishikesh/Dehradun by late evening.",
                    "altitude_ft": 1200,
                    "distance_km": 0,
                    "stay": "Departure",
                    "meals": ["Breakfast"],
                },
            ],
            "inclusions": [
                "Shared surface transfers Rishikesh–Govindghat–Rishikesh",
                "5 nights guesthouse accommodation (triple/quad)",
                "All vegetarian meals as per itinerary",
                "Valley of Flowers national park entry permits",
                "Experienced trek leader & first-aid support",
            ],
            "exclusions": [
                "Mule / porter / helicopter tickets",
                "Meals during transit days",
                "Personal rain gear & travel insurance",
            ],
            "pickup_points": [
                {"name": "Rishikesh ISBT", "time": "06:30", "location": "Rishikesh, Uttarakhand"},
            ],
            "packing_list": _HIGH_ALT_PACKING,
            "how_to_reach": {
                "train": "Haridwar Junction is the nearest major railhead (45 min from Rishikesh).",
                "air": "Jolly Grant Airport, Dehradun (35 min from Rishikesh).",
                "bus": "Frequent AC Volvo buses from Delhi to Rishikesh.",
                "road": "Approx. 275 km mountain drive from Rishikesh to Govindghat.",
            },
            "cancellation_policy": _STANDARD_CANCELLATION,
            "seo_title": "Valley of Flowers & Hemkund Sahib Trek | 6D/5N",
            "seo_description": (
                "Guided 6-day monsoon trek to UNESCO Valley of Flowers and Hemkund Sahib "
                "with Ghangaria stay, permits, and meals."
            ),
            "is_featured": True,
            "categories": ["himalayan"],
            "batches": _two_batches(today, vof_start, 6, 8999, 10999, 2000, "VOF", total_seats=20),
        },
        # ------------------------------------------------------------------
        # 3. Roopkund Mystery Lake Trek (Uttarakhand)
        # ------------------------------------------------------------------
        {
            "slug": "roopkund",
            "title": "Roopkund & Ali Bedni Bugyal Trek",
            "location_summary": "Lohajung, Uttarakhand",
            "region": "Himalayas",
            "vibe_badges": ["High Altitude", "Alpine Meadows", "Bucket List"],
            "best_seasons": ["May", "Jun", "Sep", "Oct"],
            "diet_options": ["Vegetarian", "Egg"],
            "duration_label": "8D/7N",
            "difficulty": "Difficult",
            "max_altitude_m": 4785,
            "latitude": 30.26,
            "longitude": 79.73,
            "trail_condition": "PERMIT_LIMITED",
            "trail_status_note": "Strictly limited forest permits; book at least 30 days ahead.",
            "show_elevation_profile": True,
            "requires_permit": True,
            "short_description": (
                "Traverse Asia's grandest high-altitude meadows—Ali and Bedni Bugyal—towards "
                "the storied glacial rim above 15,000 ft."
            ),
            "description": (
                "Starting from Lohajung, this classic endurance expedition climbs through "
                "moss-draped forests onto the endless green carpets of Ali and Bedni Bugyal, "
                "camps beneath towering snow walls at Bhagwabasa, and pushes to the high "
                "glacial ridge of Junargali & Roopkund rim with jaw-dropping views of Trishul."
            ),
            "base_price_inr": 10999,
            "original_price_inr": 12999,
            "advance_amount_inr": 2500,
            "reporting_time_label": "6:30 AM at Kathgodam Railway Station",
            "cover_image_url": _UNSPLASH.format(id="photo-1486911278844-a81c5267e227"),
            "cover_image_alt": "Dramatic snow ridge leading toward a high-altitude glacial pass",
            "gallery_images": [],
            "route_label": "Kathgodam → Lohajung → Didna → Ali Bugyal → Bhagwabasa → Roopkund",
            "brochure_tagline": "Emerald bugyals and stark glacial heights above 15,000 ft",
            "brochure_theme": "MIDNIGHT_EXPEDITION",
            "brochure_cover_layout": "FULL_BLEED",
            "trip_highlights": [
                {"icon": "mountain", "label": "Max Altitude", "value": "15,700 ft"},
                {"icon": "route", "label": "Total Distance", "value": "53 km"},
                {"icon": "clock", "label": "Duration", "value": "8D / 7N"},
                {"icon": "tent", "label": "Stay", "value": "Alpine Camps"},
            ],
            "itinerary": [
                {
                    "day": 1,
                    "title": "Kathgodam to Lohajung",
                    "description": "Long, scenic Kumaon-to-Garhwal hill drive to Lohajung.",
                    "altitude_ft": 7662,
                    "distance_km": 0,
                    "stay": "Guesthouse",
                    "meals": ["Dinner"],
                },
                {
                    "day": 2,
                    "title": "Lohajung to Didna Village",
                    "description": "Descend to Neel Ganga bridge and climb to Didna hamlet.",
                    "altitude_ft": 8045,
                    "distance_km": 6.5,
                    "stay": "Homestay",
                    "meals": ["Breakfast", "Lunch", "Dinner"],
                },
                {
                    "day": 3,
                    "title": "Didna to Ali Bugyal",
                    "description": "Steep climb through oak forest onto sweeping alpine meadows.",
                    "altitude_ft": 11320,
                    "distance_km": 10.5,
                    "stay": "Alpine Tents",
                    "meals": ["Breakfast", "Lunch", "Dinner"],
                },
                {
                    "day": 4,
                    "title": "Ali Bugyal to Ghora Lotani via Bedni",
                    "description": "Panoramic ridge walk over Bedni Bugyal with Trishul views.",
                    "altitude_ft": 12460,
                    "distance_km": 7,
                    "stay": "Alpine Tents",
                    "meals": ["Breakfast", "Lunch", "Dinner"],
                },
                {
                    "day": 5,
                    "title": "Ghora Lotani to Bhagwabasa",
                    "description": "Enter high rocky alpine terrain past Kalu Vinayak temple.",
                    "altitude_ft": 14117,
                    "distance_km": 6,
                    "stay": "Alpine Tents",
                    "meals": ["Breakfast", "Lunch", "Dinner"],
                },
                {
                    "day": 6,
                    "title": "Summit Push: Roopkund Rim & Back to Bedni",
                    "description": "Pre-dawn climb over snow and scree to 15,700 ft, long descent.",
                    "altitude_ft": 15700,
                    "distance_km": 12,
                    "stay": "Alpine Tents",
                    "meals": ["Breakfast", "Packed Lunch", "Dinner"],
                },
                {
                    "day": 7,
                    "title": "Bedni Bugyal to Lohajung via Wan",
                    "description": "Descend to Wan roadhead and short drive to Lohajung.",
                    "altitude_ft": 7662,
                    "distance_km": 11,
                    "stay": "Guesthouse",
                    "meals": ["Breakfast", "Lunch", "Dinner"],
                },
                {
                    "day": 8,
                    "title": "Lohajung to Kathgodam",
                    "description": "Early drive back to Kathgodam station (arr. ~7:00 PM).",
                    "altitude_ft": 1820,
                    "distance_km": 0,
                    "stay": "Departure",
                    "meals": ["Breakfast"],
                },
            ],
            "inclusions": [
                "Kathgodam–Lohajung–Kathgodam transfers",
                "All camp meals & high-altitude nutrition",
                "Tents, sub-zero sleeping bags, gaiters & crampons",
                "Wilderness First Responder trek leader & oxygen supply",
            ],
            "exclusions": [
                "Travel to Kathgodam",
                "Personal mule/offloading & insurance",
            ],
            "pickup_points": [
                {
                    "name": "Kathgodam Railway Station",
                    "time": "06:30",
                    "location": "Kathgodam, Uttarakhand",
                },
            ],
            "packing_list": _HIGH_ALT_PACKING,
            "how_to_reach": {
                "train": "Ranikhet Express or Kathgodam Shatabdi from Old Delhi.",
                "air": "Pantnagar Airport is 35 km from Kathgodam.",
                "road": "210 km scenic mountain drive to Lohajung (9–10 hrs).",
            },
            "cancellation_policy": _STANDARD_CANCELLATION,
            "seo_title": "Roopkund & Ali Bedni Bugyal Trek | 8D/7N Expedition",
            "seo_description": (
                "High-altitude 8-day trek across Ali & Bedni Bugyal to the Roopkund rim "
                "at 15,700 ft with expert leaders and alpine camps."
            ),
            "is_featured": False,
            "categories": ["himalayan", "camping"],
            "batches": _two_batches(
                today, roopkund_start, 8, 10999, 12999, 2500, "RPK", total_seats=14
            ),
        },
        # ------------------------------------------------------------------
        # 4. Kuari Pass (Lord Curzon Trail)
        # ------------------------------------------------------------------
        {
            "slug": "kuari-pass",
            "title": "Kuari Pass (Lord Curzon Trail)",
            "location_summary": "Joshimath, Chamoli, Uttarakhand",
            "region": "Himalayas",
            "vibe_badges": ["Winter Classic", "Nanda Devi Views", "Beginner-Friendly"],
            "best_seasons": ["Dec", "Jan", "Feb", "Mar", "Apr"],
            "diet_options": ["Vegetarian", "Egg"],
            "duration_label": "6D/5N",
            "difficulty": "Easy to Moderate",
            "max_altitude_m": 3815,
            "latitude": 30.48,
            "longitude": 79.58,
            "trail_condition": "SNOW_COVERED",
            "trail_status_note": "Ideal first high-altitude winter trek with wide snow ridges.",
            "show_elevation_profile": True,
            "requires_permit": True,
            "short_description": (
                "Follow the historic ridge walked by Lord Curzon for uninterrupted vistas of "
                "Nanda Devi, Dronagiri, Kamet, and Chaukhamba."
            ),
            "description": (
                "Kuari Pass delivers some of the grandest big-mountain scenery accessible "
                "to first-time Himalayan trekkers. Ancient oak forests open into the snow "
                "meadows of Gorson Bugyal and Khullara before crowning at 12,516 ft."
            ),
            "base_price_inr": 6799,
            "original_price_inr": 7999,
            "advance_amount_inr": 1500,
            "reporting_time_label": "6:30 AM at Haridwar / Rishikesh",
            "cover_image_url": _UNSPLASH.format(id="photo-1464278533981-50106e6176b1"),
            "cover_image_alt": "Golden alpenglow across Nanda Devi and Garhwal peaks",
            "gallery_images": [],
            "route_label": "Rishikesh → Joshimath → Gulling → Khullara → Kuari Pass",
            "brochure_tagline": "An amphitheatre of 7,000 m Garhwal giants",
            "brochure_theme": "HIMALAYAN_SUNRISE",
            "brochure_cover_layout": "EDITORIAL_COLLAGE",
            "trip_highlights": [
                {"icon": "mountain", "label": "Max Altitude", "value": "12,516 ft"},
                {"icon": "route", "label": "Total Distance", "value": "33 km"},
                {"icon": "snowflake", "label": "Season", "value": "Dec – Apr"},
                {"icon": "camera", "label": "Highlight", "value": "Nanda Devi"},
            ],
            "itinerary": [
                {
                    "day": 1,
                    "title": "Rishikesh to Joshimath",
                    "description": "Drive past Devprayag and Karnaprayag to Joshimath town.",
                    "altitude_ft": 6150,
                    "distance_km": 0,
                    "stay": "Hotel",
                    "meals": ["Dinner"],
                },
                {
                    "day": 2,
                    "title": "Joshimath to Gulling Top",
                    "description": "Short drive to Dhak village, steady climb to Gulling meadows.",
                    "altitude_ft": 9600,
                    "distance_km": 6,
                    "stay": "Alpine Tents",
                    "meals": ["Breakfast", "Lunch", "Dinner"],
                },
                {
                    "day": 3,
                    "title": "Gulling to Khullara Camp",
                    "description": "Walk through silver birch and oak forests to Khullara.",
                    "altitude_ft": 11100,
                    "distance_km": 6,
                    "stay": "Alpine Tents",
                    "meals": ["Breakfast", "Lunch", "Dinner"],
                },
                {
                    "day": 4,
                    "title": "Kuari Pass Summit & Back to Khullara",
                    "description": "Summit push to 12,516 ft overlooking Nanda Devi & Dronagiri.",
                    "altitude_ft": 12516,
                    "distance_km": 10,
                    "stay": "Alpine Tents",
                    "meals": ["Breakfast", "Packed Lunch", "Dinner"],
                },
                {
                    "day": 5,
                    "title": "Khullara to Joshimath via Auli",
                    "description": (
                        "Traverse Gorson Bugyal down to Auli slopes and drive to Joshimath."
                    ),
                    "altitude_ft": 6150,
                    "distance_km": 11,
                    "stay": "Hotel",
                    "meals": ["Breakfast", "Lunch", "Dinner"],
                },
                {
                    "day": 6,
                    "title": "Joshimath to Rishikesh",
                    "description": "Return mountain drive arriving late evening.",
                    "altitude_ft": 1200,
                    "distance_km": 0,
                    "stay": "Departure",
                    "meals": ["Breakfast"],
                },
            ],
            "inclusions": [
                "Rishikesh–Joshimath–Rishikesh shared vehicle",
                "Hotel stays & alpine camp gear",
                "All meals on the trail & permits",
                "Microspikes, gaiters & safety equipment",
            ],
            "exclusions": ["Travel to Rishikesh", "Auli ropeway tickets & personal gear"],
            "pickup_points": [
                {"name": "Rishikesh ISBT", "time": "06:30", "location": "Rishikesh, Uttarakhand"},
            ],
            "packing_list": _HIGH_ALT_PACKING,
            "how_to_reach": {
                "train": "Haridwar Junction (1 hr from Rishikesh).",
                "air": "Jolly Grant Airport, Dehradun.",
                "road": "255 km scenic drive from Rishikesh to Joshimath.",
            },
            "cancellation_policy": _STANDARD_CANCELLATION,
            "seo_title": "Kuari Pass Trek | Winter Views of Nanda Devi",
            "seo_description": (
                "6D/5N Kuari Pass winter trek from Rishikesh via Joshimath and Auli "
                "with dramatic Nanda Devi summit views."
            ),
            "is_featured": False,
            "categories": ["himalayan", "camping"],
            "batches": _two_batches(today, kuari_start, 6, 6799, 7999, 1500, "KRP", total_seats=18),
        },
        # ------------------------------------------------------------------
        # 5. Nag Tibba Weekend Trek (Uttarakhand)
        # ------------------------------------------------------------------
        {
            "slug": "nag-tibba",
            "title": "Nag Tibba Weekend Summit",
            "location_summary": "Pantwari, Tehri Garhwal, Uttarakhand",
            "region": "Himalayas",
            "vibe_badges": ["Weekend Escape", "Beginner-Friendly", "Ridge Camping"],
            "best_seasons": ["Oct", "Nov", "Dec", "Jan", "Feb", "Mar", "Apr"],
            "diet_options": ["Vegetarian", "Egg"],
            "duration_label": "2D/1N",
            "difficulty": "Easy",
            "max_altitude_m": 3022,
            "latitude": 30.59,
            "longitude": 78.15,
            "trail_condition": "CLEAR",
            "trail_status_note": "Light snow patches possible in January and February.",
            "show_elevation_profile": True,
            "requires_permit": False,
            "short_description": (
                "The highest peak in the lesser Himalayas near Mussoorie—a quick 2-day "
                "forest climb rewarding you with Bandarpoonch and Swargarohini views."
            ),
            "description": (
                "Short on leave days? Nag Tibba (9,915 ft) is the perfect first Himalayan "
                "summit. Depart Dehradun Saturday morning, camp beneath oak stars at Kathiyan, "
                "catch sunrise over Gangotri and Kedarnath ranges, and return Sunday night."
            ),
            "base_price_inr": 2499,
            "original_price_inr": 2999,
            "advance_amount_inr": 800,
            "reporting_time_label": "6:30 AM at Dehradun Railway Station",
            "cover_image_url": _UNSPLASH.format(id="photo-1470071459604-3b5ec3a7fe05"),
            "cover_image_alt": "Misty sunrise over layered Garhwal mountain ridges",
            "gallery_images": [],
            "route_label": "Dehradun → Pantwari → Kathiyan Camp → Nag Tibba Top",
            "brochure_tagline": "Your first Himalayan summit in a single weekend",
            "brochure_theme": "EMERALD_EXPEDITION",
            "brochure_cover_layout": "EDITORIAL_COLLAGE",
            "trip_highlights": [
                {"icon": "mountain", "label": "Max Altitude", "value": "9,915 ft"},
                {"icon": "route", "label": "Total Distance", "value": "16 km"},
                {"icon": "clock", "label": "Duration", "value": "2D / 1N"},
                {"icon": "tent", "label": "Stay", "value": "Base Camp Tents"},
            ],
            "itinerary": [
                {
                    "day": 1,
                    "title": "Dehradun to Pantwari & Trek to Base Camp",
                    "description": (
                        "3-hour drive to Pantwari; 5 km forest ascent to Kathiyan campsite "
                        "with evening tea and bonfire dinner."
                    ),
                    "altitude_ft": 8200,
                    "distance_km": 5,
                    "stay": "Alpine Tents",
                    "meals": ["Lunch", "Snacks", "Dinner"],
                },
                {
                    "day": 2,
                    "title": "Nag Tibba Summit & Return to Dehradun",
                    "description": (
                        "Early climb through deodar forest to the 9,915 ft summit ridge; "
                        "descend via Devalsari trail and drive back to Dehradun."
                    ),
                    "altitude_ft": 9915,
                    "distance_km": 11,
                    "stay": "Departure",
                    "meals": ["Breakfast", "Lunch"],
                },
            ],
            "inclusions": [
                "Dehradun–Pantwari–Dehradun transfers",
                "Dome tents, sleeping bags & mattresses",
                "All meals from Day 1 lunch to Day 2 lunch",
                "Certified trek leader",
            ],
            "exclusions": ["Travel to Dehradun", "Personal woollens & snacks"],
            "pickup_points": [
                {
                    "name": "Dehradun Railway Station",
                    "time": "06:30",
                    "location": "Dehradun, Uttarakhand",
                },
            ],
            "packing_list": _HIGH_ALT_PACKING,
            "how_to_reach": {
                "train": "Overnight train from Delhi arrives Dehradun around 5:30 AM.",
                "air": "Jolly Grant Airport, Dehradun.",
                "road": "90 km drive from Dehradun via Mussoorie & Kempty Falls.",
            },
            "cancellation_policy": _STANDARD_CANCELLATION,
            "seo_title": "Nag Tibba Weekend Trek from Dehradun | 2D/1N",
            "seo_description": (
                "Climb the 9,915 ft Nag Tibba peak in a single weekend from Dehradun. "
                "Ideal beginner Himalayan trek with camping and meals."
            ),
            "is_featured": False,
            "categories": ["weekend", "himalayan", "camping"],
            "batches": _two_batches(
                today, today + timedelta(days=11), 2, 2499, 2999, 800, "NTB", total_seats=20
            ),
        },
        # ------------------------------------------------------------------
        # 6. Kheerganga Hot Springs Trek (Himachal Pradesh)
        # ------------------------------------------------------------------
        {
            "slug": "kheerganga",
            "title": "Kheerganga Hot Springs Trek",
            "location_summary": "Barshaini, Parvati Valley, Himachal",
            "region": "Himalayas",
            "vibe_badges": ["Hot Springs", "Beginner-Friendly", "Pine Forests"],
            "best_seasons": ["Mar", "Apr", "May", "Jun", "Sep", "Oct", "Nov"],
            "diet_options": ["Vegetarian", "Egg"],
            "duration_label": "2D/1N",
            "difficulty": "Easy",
            "max_altitude_m": 2960,
            "latitude": 31.99,
            "longitude": 77.51,
            "trail_condition": "CLEAR",
            "trail_status_note": "Natural thermal pool open at the top meadow.",
            "show_elevation_profile": True,
            "requires_permit": False,
            "short_description": (
                "Follow roaring Parvati Valley waterfalls through cedar forests to a "
                "meadow campsite featuring steaming natural sulphur hot springs."
            ),
            "description": (
                "Kheerganga is the quintessential Parvati Valley adventure. Starting from "
                "Barshaini, hike past Rudranag waterfalls and dense pine groves up to an "
                "open alpine bowl where you can soak in natural hot water surrounded by "
                "snow-dusted peaks."
            ),
            "base_price_inr": 1999,
            "original_price_inr": 2499,
            "advance_amount_inr": 600,
            "reporting_time_label": "9:00 AM at Kasol / Barshaini Bridge",
            "cover_image_url": _UNSPLASH.format(id="photo-1501785888041-af3ef285b470"),
            "cover_image_alt": "Golden light across steep forested Himalayan valley slopes",
            "gallery_images": [],
            "route_label": "Kasol → Barshaini → Rudranag → Kheerganga → Barshaini",
            "brochure_tagline": "Waterfall trails and steaming pools above Parvati Valley",
            "brochure_theme": "NOMAD_JOURNAL",
            "brochure_cover_layout": "EDITORIAL_COLLAGE",
            "trip_highlights": [
                {"icon": "mountain", "label": "Max Altitude", "value": "9,700 ft"},
                {"icon": "route", "label": "Total Distance", "value": "24 km"},
                {"icon": "tent", "label": "Stay", "value": "Swiss/Dome Tents"},
                {"icon": "sun", "label": "Highlight", "value": "Hot Springs"},
            ],
            "itinerary": [
                {
                    "day": 1,
                    "title": "Barshaini to Kheerganga",
                    "description": (
                        "Scenic forest trail past Nakthan village and Rudranag waterfall. "
                        "Evening dip in the natural hot springs and campfire dinner."
                    ),
                    "altitude_ft": 9700,
                    "distance_km": 12,
                    "stay": "Camp Tents",
                    "meals": ["Evening Snacks", "Dinner"],
                },
                {
                    "day": 2,
                    "title": "Sunrise & Descent to Barshaini",
                    "description": (
                        "Wake up to misty valley peaks, enjoy breakfast, and descend back "
                        "to Barshaini by afternoon."
                    ),
                    "altitude_ft": 7200,
                    "distance_km": 12,
                    "stay": "Departure",
                    "meals": ["Breakfast"],
                },
            ],
            "inclusions": [
                "Overnight camp accommodation with sleeping bags",
                "Evening snacks, dinner & breakfast",
                "Local guide & trek coordinator",
            ],
            "exclusions": ["Transfer to Barshaini", "Lunch on Day 1 & personal snacks"],
            "pickup_points": [
                {"name": "Barshaini Bridge", "time": "09:30", "location": "Parvati Valley, HP"},
            ],
            "packing_list": _HIGH_ALT_PACKING,
            "how_to_reach": {
                "bus": (
                    "Overnight Volvo from Delhi ISBT to Bhuntar, then local bus/cab to "
                    "Kasol/Barshaini."
                ),
                "air": "Bhuntar Airport (Kullu–Manali) is 50 km away.",
                "road": "16 km mountain road from Kasol to Barshaini.",
            },
            "cancellation_policy": _STANDARD_CANCELLATION,
            "seo_title": "Kheerganga Trek from Kasol | Hot Springs & Camp",
            "seo_description": (
                "2D/1N Kheerganga trek in Parvati Valley with waterfall hikes, "
                "natural hot springs, and overnight meadow camping."
            ),
            "is_featured": False,
            "categories": ["weekend", "himalayan", "camping"],
            "batches": _two_batches(
                today, today + timedelta(days=14), 2, 1999, 2499, 600, "KHG", total_seats=22
            ),
        },
        # ------------------------------------------------------------------
        # 7. Bhrigu Lake Alpine Trek (Himachal Pradesh)
        # ------------------------------------------------------------------
        {
            "slug": "bhrigu-lake",
            "title": "Bhrigu Lake Alpine Trek",
            "location_summary": "Gulaba, Manali, Himachal Pradesh",
            "region": "Himalayas",
            "vibe_badges": ["Alpine Lake", "High Altitude", "Short Expedition"],
            "best_seasons": ["May", "Jun", "Jul", "Aug", "Sep"],
            "diet_options": ["Vegetarian", "Egg"],
            "duration_label": "4D/3N",
            "difficulty": "Moderate",
            "max_altitude_m": 4298,
            "latitude": 32.29,
            "longitude": 77.24,
            "trail_condition": "CLEAR",
            "trail_status_note": "Snow bridges near the lake bowl in May–June.",
            "show_elevation_profile": True,
            "requires_permit": False,
            "short_description": (
                "Reach a shimmering 14,100 ft glacial lake in just four days—famous for "
                "high grasslands reminiscent of Switzerland above Manali."
            ),
            "description": (
                "Unlike most Himalayan treks that stay below the treeline for days, Bhrigu "
                "Lake puts you straight onto soaring alpine pastures on Day 1. Gaze down at "
                "Solang Valley and across to Hanuman Tibba, Friendship Peak, and Seven Sisters."
            ),
            "base_price_inr": 5299,
            "original_price_inr": 6499,
            "advance_amount_inr": 1200,
            "reporting_time_label": "8:00 AM at Manali Mall Road",
            "cover_image_url": _UNSPLASH.format(id="photo-1454496522488-7a8e488e8606"),
            "cover_image_alt": "Crisp blue mountain lake beneath towering snow-dusted peaks",
            "gallery_images": [],
            "route_label": "Manali → Gulaba → Rola Kholi → Bhrigu Lake → Manali",
            "brochure_tagline": "High alpine meadows and a sacred sky-high tarn above Manali",
            "brochure_theme": "ALPINE_MINIMAL",
            "brochure_cover_layout": "FULL_BLEED",
            "trip_highlights": [
                {"icon": "mountain", "label": "Max Altitude", "value": "14,100 ft"},
                {"icon": "route", "label": "Total Distance", "value": "26 km"},
                {"icon": "clock", "label": "Duration", "value": "4D / 3N"},
                {"icon": "tent", "label": "Stay", "value": "Alpine Camps"},
            ],
            "itinerary": [
                {
                    "day": 1,
                    "title": "Manali to Gulaba & Hike to Jonker Thach",
                    "description": "Drive to Gulaba checkpoint; gradual meadow climb to camp.",
                    "altitude_ft": 10370,
                    "distance_km": 4,
                    "stay": "Alpine Tents",
                    "meals": ["Lunch", "Dinner"],
                },
                {
                    "day": 2,
                    "title": "Jonker Thach to Rola Kholi",
                    "description": "Ascend along open ridge meadows with sweeping valley views.",
                    "altitude_ft": 12566,
                    "distance_km": 5,
                    "stay": "Alpine Tents",
                    "meals": ["Breakfast", "Lunch", "Dinner"],
                },
                {
                    "day": 3,
                    "title": "Bhrigu Lake Summit & Back to Rola Kholi",
                    "description": (
                        "Steep climb to the sacred colour-changing lake at 14,100 ft; "
                        "return to Rola Kholi camp."
                    ),
                    "altitude_ft": 14100,
                    "distance_km": 10,
                    "stay": "Alpine Tents",
                    "meals": ["Breakfast", "Packed Lunch", "Dinner"],
                },
                {
                    "day": 4,
                    "title": "Rola Kholi to Gulaba & Drive to Manali",
                    "description": "Descend to Gulaba and transfer to Manali by late afternoon.",
                    "altitude_ft": 6725,
                    "distance_km": 7,
                    "stay": "Departure",
                    "meals": ["Breakfast"],
                },
            ],
            "inclusions": [
                "Manali–Gulaba–Manali transfers",
                "Alpine tents, warm sleeping bags & mats",
                "All camp meals & certified leader",
            ],
            "exclusions": ["Travel to Manali", "Personal winter gear"],
            "pickup_points": [
                {"name": "Manali Mall Road", "time": "08:00", "location": "Manali, HP"},
            ],
            "packing_list": _HIGH_ALT_PACKING,
            "how_to_reach": {
                "bus": "Overnight AC Volvo from Delhi or Chandigarh straight to Manali.",
                "air": "Bhuntar Airport (50 km from Manali).",
                "road": "22 km drive from Manali to Gulaba trailhead.",
            },
            "cancellation_policy": _STANDARD_CANCELLATION,
            "seo_title": "Bhrigu Lake Trek Manali | 4D/3N Alpine Lake Expedition",
            "seo_description": (
                "Climb to the 14,100 ft Bhrigu Lake above Manali in 4 days across "
                "high alpine pastures with camping and meals."
            ),
            "is_featured": False,
            "categories": ["himalayan", "camping"],
            "batches": _two_batches(
                today, bhrigu_start, 4, 5299, 6499, 1200, "BHR", total_seats=18
            ),
        },
        # ------------------------------------------------------------------
        # 8. Kashmir Great Lakes Trek
        # ------------------------------------------------------------------
        {
            "slug": "kashmir-great-lakes",
            "title": "Kashmir Great Lakes Trek",
            "location_summary": "Sonamarg to Naranag, Jammu & Kashmir",
            "region": "Himalayas",
            "vibe_badges": ["7 Alpine Lakes", "Iconic Crossover", "Bucket List"],
            "best_seasons": ["Jul", "Aug", "Sep"],
            "diet_options": ["Vegetarian", "Egg", "Non-Veg (select camps)"],
            "duration_label": "7D/6N",
            "difficulty": "Moderate to Difficult",
            "max_altitude_m": 4191,
            "latitude": 34.30,
            "longitude": 75.29,
            "trail_condition": "PERMIT_LIMITED",
            "trail_status_note": "Valid photo ID mandatory at military checkpoints along route.",
            "show_elevation_profile": True,
            "requires_permit": True,
            "short_description": (
                "India's most photogenic high-altitude trek—crossing three mountain passes "
                "and seven shimmering turquoise lakes from Sonamarg to Naranag."
            ),
            "description": (
                "The Kashmir Great Lakes traverse is pure postcard perfection. Every single "
                "day reveals a new emerald basin framed by snow streaks and golden meadows: "
                "Vishansar, Kishansar, Gadsar, Satsar, Gangbal, and Nundkol beneath the "
                "mighty shadow of Mt. Harmukh."
            ),
            "base_price_inr": 15999,
            "original_price_inr": 18999,
            "advance_amount_inr": 3500,
            "group_discount_label": "Group Discount for 4+",
            "reporting_time_label": "1:00 PM at Srinagar TRC / Dal Lake Gate 1",
            "cover_image_url": _UNSPLASH.format(id="photo-1506905925346-21bda4d32df4"),
            "cover_image_alt": "Turquoise alpine lakes mirrored between sweeping Himalayan ridges",
            "gallery_images": [
                {
                    "url": _UNSPLASH.format(id="photo-1483728642387-6c3bdd6c93e5"),
                    "alt": "High glacial pass opening over twin mountain lakes",
                    "caption": "Gadsar Pass view",
                },
            ],
            "route_label": "Srinagar → Sonamarg → Vishansar → Gadsar → Satsar → Gangbal → Naranag",
            "brochure_tagline": "Seven turquoise lakes across Kashmir's grandest ridge",
            "brochure_theme": "ALPINE_SNOW",
            "brochure_cover_layout": "EDITORIAL_COLLAGE",
            "trip_highlights": [
                {"icon": "mountain", "label": "Max Altitude", "value": "13,750 ft"},
                {"icon": "route", "label": "Total Distance", "value": "72 km"},
                {"icon": "camera", "label": "Lakes", "value": "7 Alpine Tarns"},
                {"icon": "tent", "label": "Stay", "value": "Alpine Camps"},
            ],
            "itinerary": [
                {
                    "day": 1,
                    "title": "Srinagar to Sonamarg (Sitkari Base)",
                    "description": "Drive along the Sindh river to Sonamarg meadow camp.",
                    "altitude_ft": 9186,
                    "distance_km": 0,
                    "stay": "Alpine Tents",
                    "meals": ["Dinner"],
                },
                {
                    "day": 2,
                    "title": "Sonamarg to Nichnai",
                    "description": "Climb past Shekdur meadows into the wide valley of Nichnai.",
                    "altitude_ft": 11500,
                    "distance_km": 11,
                    "stay": "Alpine Tents",
                    "meals": ["Breakfast", "Lunch", "Dinner"],
                },
                {
                    "day": 3,
                    "title": "Nichnai to Vishansar Lake",
                    "description": "Cross Nichnai Pass (13,100 ft) and descend to Vishansar.",
                    "altitude_ft": 12000,
                    "distance_km": 12,
                    "stay": "Alpine Tents",
                    "meals": ["Breakfast", "Lunch", "Dinner"],
                },
                {
                    "day": 4,
                    "title": "Vishansar to Gadsar via Gadsar Pass",
                    "description": "Pass Kishansar and cross the trek's highest point (13,750 ft).",
                    "altitude_ft": 13750,
                    "distance_km": 14,
                    "stay": "Alpine Tents",
                    "meals": ["Breakfast", "Packed Lunch", "Dinner"],
                },
                {
                    "day": 5,
                    "title": "Gadsar to Satsar",
                    "description": (
                        "Walk across vast open highlands dotted with seven linked lakes."
                    ),
                    "altitude_ft": 12000,
                    "distance_km": 12,
                    "stay": "Alpine Tents",
                    "meals": ["Breakfast", "Lunch", "Dinner"],
                },
                {
                    "day": 6,
                    "title": "Satsar to Gangbal Twin Lakes",
                    "description": "Cross Zaj Pass (13,400 ft) to camp beneath Mt. Harmukh.",
                    "altitude_ft": 13400,
                    "distance_km": 11,
                    "stay": "Alpine Tents",
                    "meals": ["Breakfast", "Lunch", "Dinner"],
                },
                {
                    "day": 7,
                    "title": "Gangbal to Naranag & Drive to Srinagar",
                    "description": (
                        "Descend past Trunkol pines to Naranag ruins; return to Srinagar."
                    ),
                    "altitude_ft": 7450,
                    "distance_km": 12,
                    "stay": "Departure",
                    "meals": ["Breakfast"],
                },
            ],
            "inclusions": [
                "Srinagar–Sonamarg & Naranag–Srinagar surface transfers",
                "All camp gear, sleeping bags & dining tent",
                "All freshly cooked meals on the trail",
                "Forest permits, oxygen & experienced mountain guides",
            ],
            "exclusions": [
                "Flights to Srinagar",
                "Mandatory mule offloading (if opted)",
                "Personal insurance & Day 1 lunch",
            ],
            "pickup_points": [
                {"name": "Srinagar TRC / Dal Lake Gate 1", "time": "13:00", "location": "Srinagar"},
            ],
            "packing_list": _HIGH_ALT_PACKING,
            "how_to_reach": {
                "air": "Sheikh ul-Alam International Airport, Srinagar (SXR).",
                "road": "Srinagar to Sonamarg is 85 km (approx. 3 hrs).",
            },
            "cancellation_policy": _STANDARD_CANCELLATION,
            "seo_title": "Kashmir Great Lakes Trek | 7D/6N Guided Expedition",
            "seo_description": (
                "Trek 72 km across 7 turquoise alpine lakes from Sonamarg to Naranag "
                "with full camping logistics and local Kashmiri guides."
            ),
            "is_featured": True,
            "categories": ["himalayan", "camping"],
            "batches": _two_batches(
                today, kgl_start, 7, 15999, 18999, 3500, "KGL", total_seats=16
            ),
        },
        # ------------------------------------------------------------------
        # 9. Tarsar Marsar Twin Lakes Trek (Kashmir)
        # ------------------------------------------------------------------
        {
            "slug": "tarsar-marsar",
            "title": "Tarsar Marsar Twin Lakes Trek",
            "location_summary": "Aru Valley, Pahalgam, Kashmir",
            "region": "Himalayas",
            "vibe_badges": ["Emerald Lakes", "Meadow Camps", "Scenic"],
            "best_seasons": ["Jul", "Aug", "Sep"],
            "diet_options": ["Vegetarian", "Egg"],
            "duration_label": "7D/6N",
            "difficulty": "Moderate",
            "max_altitude_m": 4000,
            "latitude": 34.14,
            "longitude": 75.17,
            "trail_condition": "CLEAR",
            "trail_status_note": "Gentle elevation profile—great first Kashmir trek.",
            "show_elevation_profile": True,
            "requires_permit": True,
            "short_description": (
                "Camp right beside the almond-shaped emerald waters of Tarsar Lake, with "
                "wildflower valleys and Kolahoi glacier vistas out of Aru Valley."
            ),
            "description": (
                "Gentler than Kashmir Great Lakes yet just as breathtaking, Tarsar Marsar "
                "takes you through the lush pine meadows of Lidderwat and Shekwas to camp "
                "at the water's edge of Tarsar Lake and peek over the ridge at misty Marsar."
            ),
            "base_price_inr": 14499,
            "original_price_inr": 16999,
            "advance_amount_inr": 3000,
            "reporting_time_label": "1:00 PM at Srinagar TRC",
            "cover_image_url": _UNSPLASH.format(id="photo-1500534314209-a25ddb2bd429"),
            "cover_image_alt": "Alpine valley streams winding toward grassy mountain walls",
            "gallery_images": [],
            "route_label": "Srinagar → Aru → Lidderwat → Shekwas → Tarsar → Sundersar → Aru",
            "brochure_tagline": "Almond-shaped emerald waters in the heart of Aru Valley",
            "brochure_theme": "MISTY_HIGHLANDS",
            "brochure_cover_layout": "EDITORIAL_COLLAGE",
            "trip_highlights": [
                {"icon": "mountain", "label": "Max Altitude", "value": "13,120 ft"},
                {"icon": "route", "label": "Total Distance", "value": "48 km"},
                {"icon": "tent", "label": "Camp Highlight", "value": "Lakeside Stay"},
                {"icon": "sun", "label": "Season", "value": "Jul – Sep"},
            ],
            "itinerary": [
                {
                    "day": 1,
                    "title": "Srinagar to Aru Valley",
                    "description": "Drive past Pampore saffron fields and Pahalgam to Aru.",
                    "altitude_ft": 7900,
                    "distance_km": 0,
                    "stay": "Guesthouse / Camp",
                    "meals": ["Dinner"],
                },
                {
                    "day": 2,
                    "title": "Aru to Lidderwat",
                    "description": "Easy walk beside the Lidder river through pine forest.",
                    "altitude_ft": 9130,
                    "distance_km": 10,
                    "stay": "Alpine Tents",
                    "meals": ["Breakfast", "Lunch", "Dinner"],
                },
                {
                    "day": 3,
                    "title": "Lidderwat to Shekwas",
                    "description": "Meadow climb with shepherd huts and mountain streams.",
                    "altitude_ft": 11020,
                    "distance_km": 6,
                    "stay": "Alpine Tents",
                    "meals": ["Breakfast", "Lunch", "Dinner"],
                },
                {
                    "day": 4,
                    "title": "Shekwas to Tarsar Lake",
                    "description": "Gentle ascent to the iconic turquoise Tarsar campsite.",
                    "altitude_ft": 12450,
                    "distance_km": 5,
                    "stay": "Alpine Tents",
                    "meals": ["Breakfast", "Lunch", "Dinner"],
                },
                {
                    "day": 5,
                    "title": "Tarsar to Sundersar via Tarsar Pass",
                    "description": "Cross Tarsar Pass (13,120 ft) and hike down to Sundersar.",
                    "altitude_ft": 13120,
                    "distance_km": 9,
                    "stay": "Alpine Tents",
                    "meals": ["Breakfast", "Packed Lunch", "Dinner"],
                },
                {
                    "day": 6,
                    "title": "Marsar Ridge View & Descend to Homwas",
                    "description": "Morning viewpoint visit to Marsar Lake; descend via valley.",
                    "altitude_ft": 11400,
                    "distance_km": 10,
                    "stay": "Alpine Tents",
                    "meals": ["Breakfast", "Lunch", "Dinner"],
                },
                {
                    "day": 7,
                    "title": "Homwas to Aru & Drive to Srinagar",
                    "description": "Final descent to Aru and evening transfer to Srinagar.",
                    "altitude_ft": 5200,
                    "distance_km": 8,
                    "stay": "Departure",
                    "meals": ["Breakfast"],
                },
            ],
            "inclusions": [
                "Srinagar–Aru–Srinagar transfers",
                "All camp meals, tents & sleeping bags",
                "Permits, first-aid, oxygen & guide crew",
            ],
            "exclusions": ["Flights to Srinagar", "Offloading & personal gear"],
            "pickup_points": [
                {"name": "Srinagar TRC", "time": "13:00", "location": "Srinagar, J&K"},
            ],
            "packing_list": _HIGH_ALT_PACKING,
            "how_to_reach": {
                "air": "Srinagar Airport (SXR) is 105 km from Aru Valley.",
                "road": "3.5 hr drive via Anantnag and Pahalgam.",
            },
            "cancellation_policy": _STANDARD_CANCELLATION,
            "seo_title": "Tarsar Marsar Trek Kashmir | 7D/6N Twin Lakes",
            "seo_description": (
                "Camp beside the emerald waters of Tarsar Lake in Aru Valley on this "
                "moderate 7-day guided Kashmir trek."
            ),
            "is_featured": False,
            "categories": ["himalayan", "camping"],
            "batches": _two_batches(
                today, tarsar_start, 7, 14499, 16999, 3000, "TMT", total_seats=16
            ),
        },
        # ------------------------------------------------------------------
        # 10. Markha Valley Trek (Ladakh)
        # ------------------------------------------------------------------
        {
            "slug": "markha-valley",
            "title": "Markha Valley Expedition, Ladakh",
            "location_summary": "Leh & Hemis National Park, Ladakh",
            "region": "Ladakh",
            "vibe_badges": ["High Altitude", "Buddhist Villages", "Ladakh Classic"],
            "best_seasons": ["Jun", "Jul", "Aug", "Sep"],
            "diet_options": ["Vegetarian", "Egg"],
            "duration_label": "8D/7N",
            "difficulty": "Difficult",
            "max_altitude_m": 5200,
            "latitude": 33.89,
            "longitude": 77.38,
            "trail_condition": "CLEAR",
            "trail_status_note": "2 days acclimatization in Leh strongly recommended before Day 1.",
            "show_elevation_profile": True,
            "requires_permit": True,
            "short_description": (
                "Cross the dramatic 17,060 ft Kongmaru La through Hemis National Park, "
                "ancient whitewashed gompas, and warm Ladakhi village homestays."
            ),
            "description": (
                "Markha Valley is Ladakh's flagship desert-alpine trek—a surreal landscape "
                "of stark ochre canyons, sudden green oasis villages, fluttering prayer flags, "
                "bharal blue sheep, and views of the 6,400 m Kang Yatse massif."
            ),
            "base_price_inr": 19999,
            "original_price_inr": 23499,
            "advance_amount_inr": 4500,
            "reporting_time_label": "7:00 AM at Leh Main Market",
            "cover_image_url": _UNSPLASH.format(id="photo-1581793745862-99fde7fa73d2"),
            "cover_image_alt": "Dramatic barren canyons and snow peaks in Ladakh",
            "gallery_images": [],
            "route_label": "Leh → Chilling → Skiu → Markha → Nimaling → Kongmaru La → Leh",
            "brochure_tagline": "Ochre canyons, ancient gompas, and a 17,060 ft pass",
            "brochure_theme": "DESERT_ROYAL",
            "brochure_cover_layout": "FULL_BLEED",
            "trip_highlights": [
                {"icon": "mountain", "label": "Max Altitude", "value": "17,060 ft"},
                {"icon": "route", "label": "Total Distance", "value": "68 km"},
                {"icon": "bed", "label": "Stay", "value": "Homestays + Camp"},
                {"icon": "compass", "label": "Park", "value": "Hemis National Park"},
            ],
            "itinerary": [
                {
                    "day": 1,
                    "title": "Leh to Chilling & Trek to Skiu",
                    "description": "Drive along the Zanskar confluence; easy walk into Skiu.",
                    "altitude_ft": 11150,
                    "distance_km": 9,
                    "stay": "Ladakhi Homestay",
                    "meals": ["Lunch", "Dinner"],
                },
                {
                    "day": 2,
                    "title": "Skiu to Markha Village",
                    "description": "Follow the Markha river past stone chortens and cliffs.",
                    "altitude_ft": 12200,
                    "distance_km": 19,
                    "stay": "Ladakhi Homestay",
                    "meals": ["Breakfast", "Packed Lunch", "Dinner"],
                },
                {
                    "day": 3,
                    "title": "Markha to Hankar",
                    "description": "Spot blue sheep and walk beneath dramatic monastery ruins.",
                    "altitude_ft": 13100,
                    "distance_km": 11,
                    "stay": "Ladakhi Homestay",
                    "meals": ["Breakfast", "Lunch", "Dinner"],
                },
                {
                    "day": 4,
                    "title": "Hankar to Nimaling",
                    "description": "Ascend to the high yak pasture facing Kang Yatse.",
                    "altitude_ft": 15500,
                    "distance_km": 10,
                    "stay": "Alpine Tents",
                    "meals": ["Breakfast", "Lunch", "Dinner"],
                },
                {
                    "day": 5,
                    "title": "Nimaling Acclimatization Hike",
                    "description": "Short ridge climb toward Kang Yatse base camp views.",
                    "altitude_ft": 16200,
                    "distance_km": 5,
                    "stay": "Alpine Tents",
                    "meals": ["Breakfast", "Lunch", "Dinner"],
                },
                {
                    "day": 6,
                    "title": "Cross Kongmaru La to Chokdo & Drive to Leh",
                    "description": "Summit the 17,060 ft pass; long descent to Chokdo roadhead.",
                    "altitude_ft": 17060,
                    "distance_km": 14,
                    "stay": "Hotel in Leh (excluded)",
                    "meals": ["Breakfast", "Packed Lunch"],
                },
                {
                    "day": 7,
                    "title": "Buffer / Monastery Exploration Day",
                    "description": "Weather buffer day or optional Thiksey & Hemis visit.",
                    "altitude_ft": 11500,
                    "distance_km": 0,
                    "stay": "Hotel (self)",
                    "meals": [],
                },
                {
                    "day": 8,
                    "title": "Expedition Wrap-Up in Leh",
                    "description": "Trip concludes after morning debrief in Leh.",
                    "altitude_ft": 11500,
                    "distance_km": 0,
                    "stay": "Departure",
                    "meals": [],
                },
            ],
            "inclusions": [
                "Leh–Chilling & Chokdo–Leh jeep transfers",
                "Traditional Ladakhi homestays & Nimaling camp",
                "All meals on the trekking days (Days 1–6)",
                "Hemis National Park entry & Ladakh wildlife fees",
                "Oxygen cylinder, oximeter & certified high-altitude leader",
            ],
            "exclusions": [
                "Flights to Leh & hotel stay in Leh",
                "Personal trekking gear & emergency evacuation",
            ],
            "pickup_points": [
                {"name": "Leh Main Market", "time": "07:00", "location": "Leh, Ladakh"},
            ],
            "packing_list": _HIGH_ALT_PACKING,
            "how_to_reach": {
                "air": (
                    "Kushok Bakula Rimpochee Airport, Leh (IXL). Arrive 2 days early to "
                    "acclimatize."
                ),
                "road": "Accessible via Manali–Leh or Srinagar–Leh highways (June–Sept).",
            },
            "cancellation_policy": _STANDARD_CANCELLATION,
            "seo_title": "Markha Valley Trek Ladakh | 8D/7N Kongmaru La",
            "seo_description": (
                "Expedition through Hemis National Park, Ladakhi homestays, and the "
                "17,060 ft Kongmaru La pass."
            ),
            "is_featured": False,
            "categories": ["himalayan", "camping"],
            "batches": _two_batches(
                today, markha_start, 8, 19999, 23499, 4500, "MRK", total_seats=12
            ),
        },
        # ------------------------------------------------------------------
        # 11. Sandakphu–Phalut Ridge Trek (West Bengal / Sikkim)
        # ------------------------------------------------------------------
        {
            "slug": "sandakphu-phalut",
            "title": "Sandakphu–Phalut Sleeping Buddha Trek",
            "location_summary": "Singalila Ridge, Darjeeling / Sikkim",
            "region": "Eastern Himalayas",
            "vibe_badges": ["Kanchenjunga Views", "Everest Vista", "Tea Houses"],
            "best_seasons": ["Oct", "Nov", "Dec", "Mar", "Apr", "May"],
            "diet_options": ["Vegetarian", "Egg"],
            "duration_label": "6D/5N",
            "difficulty": "Moderate",
            "max_altitude_m": 3636,
            "latitude": 27.10,
            "longitude": 88.00,
            "trail_condition": "CLEAR",
            "trail_status_note": "Crispest views of Everest, Lhotse, Makalu & Kanchenjunga in Nov.",
            "show_elevation_profile": True,
            "requires_permit": True,
            "short_description": (
                "Walk the Indo-Nepal border ridge to witness four of the world's five "
                "highest peaks—including the legendary 'Sleeping Buddha' of Kanchenjunga."
            ),
            "description": (
                "Sandakphu–Phalut is the only trek in India where Mt. Everest, Lhotse, Makalu, "
                "and Kanchenjunga line up along a single horizon. Stay in cosy mountain tea "
                "houses, hike through rhododendron forests, and cross between India and Nepal."
            ),
            "base_price_inr": 10499,
            "original_price_inr": 12499,
            "advance_amount_inr": 2500,
            "reporting_time_label": "7:30 AM at New Jalpaiguri (NJP) / Bagdogra",
            "cover_image_url": _UNSPLASH.format(id="photo-1483728642387-6c3bdd6c93e5"),
            "cover_image_alt": "Panoramic snow range glowing orange at sunrise over clouds",
            "gallery_images": [],
            "route_label": "NJP → Sepi → Samanden → Gurdum → Sandakphu → Phalut → NJP",
            "brochure_tagline": "Four of the world's five highest peaks on one horizon",
            "brochure_theme": "HIMALAYAN_SUNRISE",
            "brochure_cover_layout": "EDITORIAL_COLLAGE",
            "trip_highlights": [
                {"icon": "mountain", "label": "Max Altitude", "value": "11,930 ft"},
                {"icon": "route", "label": "Total Distance", "value": "46 km"},
                {"icon": "bed", "label": "Stay", "value": "Mountain Teahouses"},
                {"icon": "camera", "label": "Peaks", "value": "Everest + Kanchenjunga"},
            ],
            "itinerary": [
                {
                    "day": 1,
                    "title": "NJP / Bagdogra to Sepi",
                    "description": "Mountain drive through Darjeeling tea hills to Sepi.",
                    "altitude_ft": 6200,
                    "distance_km": 0,
                    "stay": "Homestay",
                    "meals": ["Dinner"],
                },
                {
                    "day": 2,
                    "title": "Sepi to Samanden",
                    "description": "Follow the Srikhola valley to the idyllic hamlet of Samanden.",
                    "altitude_ft": 7750,
                    "distance_km": 11,
                    "stay": "Teahouse",
                    "meals": ["Breakfast", "Lunch", "Dinner"],
                },
                {
                    "day": 3,
                    "title": "Samanden to Sandakphu via Gurdum",
                    "description": "Steady ridge climb into Nepal borderlands above the clouds.",
                    "altitude_ft": 11930,
                    "distance_km": 14,
                    "stay": "Teahouse",
                    "meals": ["Breakfast", "Lunch", "Dinner"],
                },
                {
                    "day": 4,
                    "title": "Sandakphu to Phalut",
                    "description": "High-ridge walk with uninterrupted Kanchenjunga vistas.",
                    "altitude_ft": 11800,
                    "distance_km": 12,
                    "stay": "Teahouse / Lodge",
                    "meals": ["Breakfast", "Lunch", "Dinner"],
                },
                {
                    "day": 5,
                    "title": "Phalut to Gorkhey & Srikhola",
                    "description": "Descend through dense bamboo and pine forest to Srikhola.",
                    "altitude_ft": 6200,
                    "distance_km": 9,
                    "stay": "Homestay",
                    "meals": ["Breakfast", "Lunch", "Dinner"],
                },
                {
                    "day": 6,
                    "title": "Srikhola to NJP / Bagdogra",
                    "description": "Drive back to NJP station / airport arriving by evening.",
                    "altitude_ft": 400,
                    "distance_km": 0,
                    "stay": "Departure",
                    "meals": ["Breakfast"],
                },
            ],
            "inclusions": [
                "NJP/Bagdogra round-trip transfers",
                "Teahouse/homestay accommodation throughout",
                "All meals on the trail & Singalila park permits",
                "Certified trek leader & local guide",
            ],
            "exclusions": ["Flights/trains to NJP", "Camera fees inside Singalila Park"],
            "pickup_points": [
                {"name": "NJP Railway Station", "time": "07:30", "location": "Siliguri, WB"},
            ],
            "packing_list": _HIGH_ALT_PACKING,
            "how_to_reach": {
                "air": "Bagdogra Airport (IXB), 15 km from Siliguri.",
                "train": "New Jalpaiguri (NJP) is well connected across India.",
                "road": "Approx. 120 km hill drive to Sepi base.",
            },
            "cancellation_policy": _STANDARD_CANCELLATION,
            "seo_title": "Sandakphu Phalut Trek | Everest & Kanchenjunga Views",
            "seo_description": (
                "6D/5N Singalila ridge trek with mountain teahouses and sunrise views of "
                "Everest and the Sleeping Buddha."
            ),
            "is_featured": False,
            "categories": ["himalayan"],
            "batches": _two_batches(
                today, sandakphu_start, 6, 10499, 12499, 2500, "SDP", total_seats=16
            ),
        },
        # ------------------------------------------------------------------
        # 12. Kudremukh Peak Trek (Karnataka)
        # ------------------------------------------------------------------
        {
            "slug": "kudremukh-peak",
            "title": "Kudremukh Peak Trek",
            "location_summary": "Chikkamagaluru, Karnataka",
            "region": "Western Ghats",
            "vibe_badges": ["Western Ghats Classic", "Shola Forests", "Forest Permit"],
            "best_seasons": ["Sep", "Oct", "Nov", "Dec", "Jan", "Feb"],
            "diet_options": ["Vegetarian", "Non-Veg (Kerala style)"],
            "duration_label": "2D/1N",
            "difficulty": "Moderate",
            "max_altitude_m": 1894,
            "latitude": 13.13,
            "longitude": 75.27,
            "trail_condition": "MONSOON_LUSH",
            "trail_status_note": "Strict daily forest cap—book early to secure permit slots.",
            "show_elevation_profile": True,
            "requires_permit": True,
            "short_description": (
                "Trek across rolling shola valleys and silver streams to Karnataka's iconic "
                "horse-face summit (6,214 ft) inside Kudremukh National Park."
            ),
            "description": (
                "Widely considered the crown jewel of Western Ghats day hikes, Kudremukh takes "
                "you across 18 km of undulating emerald hills, bamboo thickets, and crystal "
                "mountain streams with homestay hospitality in Mullodi village."
            ),
            "malayalam_summary": (
                "കുദ്രേമുഖ് പീക്ക് ട്രെക്ക് — 2 പകൽ / 1 രാത്രി (1,894 മീറ്റർ).\n"
                "മംഗലാപുരം / ബെംഗളൂരു പിക്കപ്പ് → മുള്ളോടി ഹോംസ്റ്റേ → കുദ്രേമുഖ് പീക്ക്.\n"
                "ഫോറസ്റ്റ് പെർമിറ്റ്, ഓഫ്-റോഡ് ജീപ്പ്, മലയാളി ട്രെക്ക് ലീഡർ, ഭക്ഷണം എന്നിവ ഉൾപ്പെടുന്നു."
            ),
            "base_price_inr": 3199,
            "original_price_inr": 3999,
            "advance_amount_inr": 1000,
            "group_discount_label": "Group Discount Available",
            "reporting_time_label": "10:00 PM Friday at Mangalore / Bengaluru",
            "cover_image_url": _UNSPLASH.format(id="photo-1551632811-561732d1e306"),
            "cover_image_alt": "Rolling emerald shola grasslands in the Western Ghats",
            "gallery_images": [],
            "route_label": "Mangalore → Kalasa → Mullodi → Kudremukh Peak → Mangalore",
            "brochure_tagline": "Rolling emerald waves deep in Kudremukh National Park",
            "brochure_theme": "EMERALD_EXPEDITION",
            "brochure_cover_layout": "EDITORIAL_COLLAGE",
            "trip_highlights": [
                {"icon": "mountain", "label": "Max Altitude", "value": "6,214 ft"},
                {"icon": "route", "label": "Total Distance", "value": "18 km"},
                {"icon": "clock", "label": "Duration", "value": "2D / 1N"},
                {"icon": "utensils", "label": "Meals", "value": "Home-style Malnad"},
            ],
            "itinerary": [
                {
                    "day": 1,
                    "title": "Overnight Journey, Mullodi Check-in & Summit Climb",
                    "description": (
                        "Early morning jeep to Mullodi homestay, freshen up and hearty "
                        "breakfast. Guided 18 km round-trip climb to Kudremukh Peak."
                    ),
                    "altitude_ft": 6214,
                    "distance_km": 18,
                    "stay": "Mullodi Homestay",
                    "meals": ["Breakfast", "Packed Lunch", "Dinner"],
                },
                {
                    "day": 2,
                    "title": "Samse Tea Estate & Return",
                    "description": (
                        "Relaxed morning coffee at homestay, optional waterfall stop, and "
                        "return drive to Mangalore/Bengaluru."
                    ),
                    "altitude_ft": 2600,
                    "distance_km": 2,
                    "stay": "Departure",
                    "meals": ["Breakfast"],
                },
            ],
            "inclusions": [
                "Kudremukh National Park entry & forest permits",
                "Jeep transfers from Balegal to Mullodi base",
                "Homestay stay with Malnad meals",
                "Malayali trek leader & certified local guide",
            ],
            "exclusions": ["Personal snacks & rain gear", "Travel to pickup point"],
            "pickup_points": [
                {
                    "name": "Mangalore Central Station",
                    "time": "22:00",
                    "location": "Mangalore, Karnataka",
                },
                {
                    "name": "Majestic / Yeshwanthpur",
                    "time": "21:00",
                    "location": "Bengaluru, Karnataka",
                },
            ],
            "packing_list": _WESTERN_GHATS_PACKING,
            "how_to_reach": {
                "train": "Overnight trains from Kerala reach Mangalore Central by evening.",
                "bus": "Direct KSRTC & private sleepers from Bengaluru to Kalasa.",
                "road": "Approx. 105 km from Mangalore; 330 km from Bengaluru.",
            },
            "cancellation_policy": _STANDARD_CANCELLATION,
            "seo_title": "Kudremukh Peak Trek from Mangalore & Bengaluru",
            "seo_description": (
                "Weekend 2D/1N Kudremukh Peak trek with forest permit, jeep transfer, "
                "Mullodi homestay, and Malayali trek leaders."
            ),
            "is_featured": True,
            "categories": ["weekend", "camping"],
            "batches": _two_batches(
                today, today + timedelta(days=8), 2, 3199, 3999, 1000, "KDM", total_seats=18
            ),
        },
        # ------------------------------------------------------------------
        # 13. Kumara Parvatha (Pushpagiri) Trek (Karnataka)
        # ------------------------------------------------------------------
        {
            "slug": "kumara-parvatha",
            "title": "Kumara Parvatha (Pushpagiri) Trek",
            "location_summary": "Kukke Subramanya, Karnataka",
            "region": "Western Ghats",
            "vibe_badges": ["Endurance Challenge", "Cloud Forest", "Epic Summit"],
            "best_seasons": ["Oct", "Nov", "Dec", "Jan", "Feb"],
            "diet_options": ["Vegetarian", "Egg"],
            "duration_label": "2D/1N",
            "difficulty": "Difficult",
            "max_altitude_m": 1712,
            "latitude": 12.66,
            "longitude": 75.69,
            "trail_condition": "PERMIT_LIMITED",
            "trail_status_note": "High stamina required; carry minimum 3 L water per person.",
            "show_elevation_profile": True,
            "requires_permit": True,
            "short_description": (
                "Tackle South India's legendary 28 km endurance ascent from Kukke Subramanya "
                "through endless grasslands and steep rock faces to 5,617 ft."
            ),
            "description": (
                "If you want to truly test your legs in the Western Ghats, Kumara Parvatha "
                "is the undisputed benchmark. Climb past Bhatta Mane and the towering Shesha "
                "Parvatha rock wall to stand atop Karnataka's second-highest peak."
            ),
            "malayalam_summary": (
                "കുമാരപർവത (പുഷ്പഗിരി) ട്രെക്ക് — 2 പകൽ / 1 രാത്രി (1,712 മീറ്റർ).\n"
                "ദക്ഷിണേന്ത്യയിലെ ഏറ്റവും ആവേശകരമായ 28 കി.മീ. വെല്ലുവിളി നിറഞ്ഞ ട്രെക്ക്."
            ),
            "base_price_inr": 3499,
            "original_price_inr": 4299,
            "advance_amount_inr": 1000,
            "reporting_time_label": "9:30 PM Friday at Mangalore / Bengaluru",
            "cover_image_url": _UNSPLASH.format(id="photo-1441974231531-c6227db76b6e"),
            "cover_image_alt": "Sunlight streaming through misty green Western Ghats forest",
            "gallery_images": [],
            "route_label": "Kukke Subramanya → Bhatta Mane → Shesha Parvatha → Kumara Parvatha",
            "brochure_tagline": "South India's most rewarding endurance summit climb",
            "brochure_theme": "MIDNIGHT_EXPEDITION",
            "brochure_cover_layout": "FULL_BLEED",
            "trip_highlights": [
                {"icon": "mountain", "label": "Max Altitude", "value": "5,617 ft"},
                {"icon": "route", "label": "Total Distance", "value": "28 km"},
                {"icon": "clock", "label": "Duration", "value": "2D / 1N"},
                {"icon": "compass", "label": "Grade", "value": "Difficult"},
            ],
            "itinerary": [
                {
                    "day": 1,
                    "title": "Kukke to Bhatta Mane & Base Camp",
                    "description": (
                        "Steep 7 km forest climb to Bhatta Mane forest checkpost; "
                        "overnight homestay rest before summit morning."
                    ),
                    "altitude_ft": 3450,
                    "distance_km": 7,
                    "stay": "Homestay / Tents",
                    "meals": ["Breakfast", "Lunch", "Dinner"],
                },
                {
                    "day": 2,
                    "title": "Shesha & Kumara Parvatha Summit + Descent",
                    "description": (
                        "Pre-dawn push across Kallu Mantapa and Shesha Parvatha to the "
                        "5,617 ft summit; descend all the way back to Kukke."
                    ),
                    "altitude_ft": 5617,
                    "distance_km": 21,
                    "stay": "Departure",
                    "meals": ["Breakfast", "Packed Lunch"],
                },
            ],
            "inclusions": [
                "Pushpagiri Wildlife Sanctuary permits",
                "Local guide & experienced sweep leader",
                "Homestay accommodation & nutritious trek meals",
                "First-aid kit & ORS supplies",
            ],
            "exclusions": ["Personal travel to Kukke Subramanya", "Sleeping bag rental"],
            "pickup_points": [
                {
                    "name": "Kukke Subramanya Town",
                    "time": "06:30",
                    "location": "Dakshina Kannada, Karnataka",
                },
            ],
            "packing_list": _WESTERN_GHATS_PACKING,
            "how_to_reach": {
                "train": "Subrahmanya Road station is 12 km from Kukke town.",
                "bus": "Direct overnight KSRTC buses from Bengaluru and Mangalore.",
                "road": "105 km from Mangalore; 280 km from Bengaluru.",
            },
            "cancellation_policy": _STANDARD_CANCELLATION,
            "seo_title": "Kumara Parvatha Trek | 2D/1N Pushpagiri Summit",
            "seo_description": (
                "Conquer the 28 km Kumara Parvatha trek from Kukke Subramanya with "
                "permits, Bhatta Mane stay, and experienced leaders."
            ),
            "is_featured": False,
            "categories": ["weekend", "camping"],
            "batches": _two_batches(
                today, today + timedelta(days=17), 2, 3499, 4299, 1000, "KMP", total_seats=16
            ),
        },
        # ------------------------------------------------------------------
        # 14. Chembra Peak & Heart Lake Trek (Wayanad, Kerala)
        # ------------------------------------------------------------------
        {
            "slug": "chembra-peak",
            "title": "Chembra Peak & Heart Lake Trek",
            "location_summary": "Meppadi, Wayanad, Kerala",
            "region": "Kerala",
            "vibe_badges": ["Heart Lake", "Tea Estates", "Kerala Highest"],
            "best_seasons": ["Sep", "Oct", "Nov", "Dec", "Jan", "Feb", "Mar"],
            "diet_options": ["Vegetarian", "Non-Veg (Kerala style)"],
            "duration_label": "2D/1N",
            "difficulty": "Moderate",
            "max_altitude_m": 2100,
            "latitude": 11.51,
            "longitude": 76.09,
            "trail_condition": "PERMIT_LIMITED",
            "trail_status_note": "Forest department allows limited hikers per day; ID required.",
            "show_elevation_profile": True,
            "requires_permit": True,
            "short_description": (
                "Climb Wayanad's highest peak through emerald tea gardens to the famed "
                "heart-shaped Hridaya Saras lake floating above the clouds."
            ),
            "description": (
                "Combine the iconic Chembra forest trail with a cosy Wayanad hillside camp. "
                "Walk past misty estates, bamboo groves, and lookout ridges opening onto the "
                "ever-full heart-shaped lake at 1,800 m."
            ),
            "malayalam_summary": (
                "ചെമ്പ്ര പീക്ക് & ഹൃദയ സരസ്സ് ട്രെക്ക് — മേപ്പാടി, വയനാട്.\n"
                "തേയിലത്തോട്ടങ്ങൾക്കിടയിലൂടെ മേഘങ്ങൾക്ക് മുകളിലുള്ള ഹൃദയാകൃതിയിലുള്ള തടാകത്തിലേക്ക് ഒരു ക്യാമ്പിംഗ് യാത്ര."
            ),
            "base_price_inr": 2699,
            "original_price_inr": 3299,
            "advance_amount_inr": 800,
            "reporting_time_label": "8:00 AM at Kalpetta / Meppadi",
            "cover_image_url": _UNSPLASH.format(id="photo-1506744038136-46273834b3fb"),
            "cover_image_alt": "Misty green mountains surrounding Wayanad tea estates",
            "gallery_images": [],
            "route_label": "Kalpetta → Meppadi → Watchtower → Hridaya Saras → Base Camp",
            "brochure_tagline": "Above Wayanad's tea slopes to the lake shaped like a heart",
            "brochure_theme": "MISTY_HIGHLANDS",
            "brochure_cover_layout": "EDITORIAL_COLLAGE",
            "trip_highlights": [
                {"icon": "mountain", "label": "Peak Height", "value": "6,890 ft"},
                {"icon": "camera", "label": "Icon", "value": "Heart Lake"},
                {"icon": "tent", "label": "Stay", "value": "Estate Camp"},
                {"icon": "utensils", "label": "Meals", "value": "Kerala Home-Style"},
            ],
            "itinerary": [
                {
                    "day": 1,
                    "title": "Meppadi Base Camp, Waterfall Walk & Campfire",
                    "description": (
                        "Check into hillside estate camp, afternoon visit to Soochipara "
                        "viewpoint, sunset ridge walk, and campfire dinner."
                    ),
                    "altitude_ft": 3200,
                    "distance_km": 4,
                    "stay": "Estate Tents",
                    "meals": ["Lunch", "Snacks", "Dinner"],
                },
                {
                    "day": 2,
                    "title": "Chembra Peak Trail & Heart Lake",
                    "description": (
                        "Early morning forest entry through watchtower trail to Hridaya "
                        "Saras heart lake; return to Meppadi by 2:00 PM."
                    ),
                    "altitude_ft": 6890,
                    "distance_km": 9,
                    "stay": "Departure",
                    "meals": ["Breakfast"],
                },
            ],
            "inclusions": [
                "Chembra forest entry permits & local guide",
                "Hillside estate camp stay with campfire",
                "Kerala home-style dinner & breakfasts",
                "Malayalam-speaking trek coordinator",
            ],
            "exclusions": ["Intercity travel to Kalpetta/Meppadi", "Personal snacks"],
            "pickup_points": [
                {"name": "Meppadi Town", "time": "08:30", "location": "Wayanad, Kerala"},
            ],
            "packing_list": _WESTERN_GHATS_PACKING,
            "how_to_reach": {
                "train": "Kozhikode (Calicut) Railway Station is 78 km away.",
                "bus": "Frequent KSRTC buses from Kozhikode, Mysuru & Bengaluru to Kalpetta.",
                "road": "12 km scenic drive from Kalpetta to Meppadi.",
            },
            "cancellation_policy": _STANDARD_CANCELLATION,
            "seo_title": "Chembra Peak & Heart Lake Trek Wayanad | 2D/1N",
            "seo_description": (
                "Guided Wayanad weekend camp and Chembra Peak trek to the heart-shaped "
                "Hridaya Saras lake with permits and meals."
            ),
            "is_featured": False,
            "categories": ["weekend", "camping"],
            "batches": _two_batches(
                today, today + timedelta(days=10), 2, 2699, 3299, 800, "CHM", total_seats=20
            ),
        },
        # ------------------------------------------------------------------
        # 15. Meesapulimala Cloud Ridge Trek (Munnar, Kerala)
        # ------------------------------------------------------------------
        {
            "slug": "meesapulimala",
            "title": "Meesapulimala Cloud Ridge Trek",
            "location_summary": "Munnar, Idukki, Kerala",
            "region": "Kerala",
            "vibe_badges": ["Cloud Walk", "KFDC Permit", "Sunrise Summit"],
            "best_seasons": ["Sep", "Oct", "Nov", "Dec", "Jan", "Feb", "Mar"],
            "diet_options": ["Vegetarian", "Non-Veg (Kerala style)"],
            "duration_label": "2D/1N",
            "difficulty": "Moderate",
            "max_altitude_m": 2640,
            "latitude": 10.09,
            "longitude": 77.20,
            "trail_condition": "PERMIT_LIMITED",
            "trail_status_note": "KFDC base-camp booking required; no spot entries permitted.",
            "show_elevation_profile": True,
            "requires_permit": True,
            "short_description": (
                "Walk across eight misty mountain humps to the second-highest peak in the "
                "Western Ghats (8,661 ft) above Munnar's Kolukkumalai clouds."
            ),
            "description": (
                "Meesapulimala is Kerala's crown jewel high-range trek. Spend the night in "
                "pine-scented clouds at KFDC base camp before ascending rolling grasslands "
                "and rhododendron valleys along the Kerala–Tamil Nadu border."
            ),
            "malayalam_summary": (
                "മീശപ്പുലിമല ട്രെക്ക് — മൂന്നാർ (2,640 മീറ്റർ).\n"
                "മേഘങ്ങൾക്കുമുകളിലൂടെ എട്ട് കുന്നുകൾ കയറി പശ്ചിമഘട്ടത്തിലെ രണ്ടാമത്തെ ഉയരമുള്ള കൊടുമുടിയിലേക്ക്."
            ),
            "base_price_inr": 3999,
            "original_price_inr": 4799,
            "advance_amount_inr": 1500,
            "reporting_time_label": "1:00 PM at Munnar KFDC Office",
            "cover_image_url": _UNSPLASH.format(id="photo-1544735716-392fe2489ffa"),
            "cover_image_alt": "Dramatic cloud-filled valleys below high green ridges in Munnar",
            "gallery_images": [],
            "route_label": "Munnar → Silent Valley → Rhodo Valley → Meesapulimala Peak",
            "brochure_tagline": "Eight misty peaks above the clouds of Munnar",
            "brochure_theme": "EMERALD_EXPEDITION",
            "brochure_cover_layout": "FULL_BLEED",
            "trip_highlights": [
                {"icon": "mountain", "label": "Max Altitude", "value": "8,661 ft"},
                {"icon": "route", "label": "Total Distance", "value": "16 km"},
                {"icon": "sun", "label": "Highlight", "value": "Sunrise Above Clouds"},
                {"icon": "tent", "label": "Stay", "value": "KFDC Base Camp"},
            ],
            "itinerary": [
                {
                    "day": 1,
                    "title": "Munnar to KFDC Base Camp",
                    "description": (
                        "Scenic jeep transfer through Silent Valley tea estates to the "
                        "highland base camp; short sunset hike and warm dinner."
                    ),
                    "altitude_ft": 6200,
                    "distance_km": 2,
                    "stay": "KFDC Base Camp Tents",
                    "meals": ["Evening Tea", "Dinner"],
                },
                {
                    "day": 2,
                    "title": "Meesapulimala Summit via Rhodo Valley",
                    "description": (
                        "Early morning ascent across eight misty hills to 8,661 ft overlooking "
                        "Kolukkumalai; descend and return to Munnar by evening."
                    ),
                    "altitude_ft": 8661,
                    "distance_km": 14,
                    "stay": "Departure",
                    "meals": ["Breakfast", "Packed Lunch"],
                },
            ],
            "inclusions": [
                "Official KFDC forest permit & base camp slot",
                "Jeep transfer Munnar–Base Camp–Munnar",
                "Tented camp accommodation & meals",
                "KFDC forest guide & Raw Escape coordinator",
            ],
            "exclusions": ["Intercity travel to Munnar", "Personal woollen jacket"],
            "pickup_points": [
                {"name": "Munnar KFDC Office", "time": "13:00", "location": "Munnar, Kerala"},
            ],
            "packing_list": _WESTERN_GHATS_PACKING,
            "how_to_reach": {
                "train": "Aluva or Ernakulam Junction (approx. 125 km from Munnar).",
                "air": "Cochin International Airport (COK), 110 km away.",
                "bus": "Frequent KSRTC buses from Kochi, Coimbatore & Madurai to Munnar.",
            },
            "cancellation_policy": _STANDARD_CANCELLATION,
            "seo_title": "Meesapulimala Trek Munnar | KFDC Permit & Base Camp",
            "seo_description": (
                "Official KFDC-permitted 2D/1N Meesapulimala cloud ridge trek from Munnar "
                "with base camp stay, jeep, and guide."
            ),
            "is_featured": True,
            "categories": ["weekend", "camping"],
            "batches": _two_batches(
                today, today + timedelta(days=13), 2, 3999, 4799, 1500, "MSP", total_seats=16
            ),
        },
        # ------------------------------------------------------------------
        # 16. Kalsubai Peak & Bhandardara Camp (Maharashtra)
        # ------------------------------------------------------------------
        {
            "slug": "kalsubai-peak",
            "title": "Kalsubai Peak & Bhandardara Camp",
            "location_summary": "Bari Village, Ahmednagar, Maharashtra",
            "region": "Sahyadris",
            "vibe_badges": ["Highest in Maharashtra", "Night Trek", "Lakeside Camp"],
            "best_seasons": ["Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec", "Jan"],
            "diet_options": ["Vegetarian", "Jain (on request)"],
            "duration_label": "2D/1N",
            "difficulty": "Easy to Moderate",
            "max_altitude_m": 1646,
            "latitude": 19.60,
            "longitude": 73.71,
            "trail_condition": "CLEAR",
            "trail_status_note": "Metal ladders assist the steeper rock sections near the summit.",
            "show_elevation_profile": True,
            "requires_permit": False,
            "short_description": (
                "Climb the 'Everest of Maharashtra' (5,400 ft) for sunrise above the Sahyadri "
                "forts, paired with serene lakeside camping at Arthur Lake."
            ),
            "description": (
                "Stand on the highest rooftop in the Sahyadris overlooking Alang-Madan-Kulang, "
                "Harishchandragad, and Ratangad. Wind down with a peaceful campfire evening "
                "on the shores of Bhandardara's Arthur Lake."
            ),
            "base_price_inr": 2199,
            "original_price_inr": 2699,
            "advance_amount_inr": 600,
            "reporting_time_label": "10:00 PM at Kasara Railway Station",
            "cover_image_url": _UNSPLASH.format(id="photo-1464822759023-fed622ff2c3b"),
            "cover_image_alt": "Dramatic Sahyadri cliff ridges rising above low morning clouds",
            "gallery_images": [],
            "route_label": "Kasara → Bari Village → Kalsubai Summit → Bhandardara Lake",
            "brochure_tagline": "Sunrise atop the Everest of Maharashtra",
            "brochure_theme": "DESERT_ROYAL",
            "brochure_cover_layout": "FULL_BLEED",
            "trip_highlights": [
                {"icon": "mountain", "label": "Max Altitude", "value": "5,400 ft"},
                {"icon": "route", "label": "Total Distance", "value": "13 km"},
                {"icon": "tent", "label": "Camp", "value": "Arthur Lake"},
                {"icon": "clock", "label": "Duration", "value": "2D / 1N"},
            ],
            "itinerary": [
                {
                    "day": 1,
                    "title": "Bhandardara Lakeside Camp Arrival",
                    "description": (
                        "Check in at Arthur Lake campsite, sunset boating/walk, "
                        "live acoustic campfire & dinner under the stars."
                    ),
                    "altitude_ft": 2400,
                    "distance_km": 2,
                    "stay": "Lakeside Tents",
                    "meals": ["Evening Snacks", "Dinner"],
                },
                {
                    "day": 2,
                    "title": "Kalsubai Sunrise Trek & Return to Kasara",
                    "description": (
                        "Pre-dawn transfer to Bari village; guided sunrise climb to 5,400 ft "
                        "via iron ladders. Return to Kasara by afternoon."
                    ),
                    "altitude_ft": 5400,
                    "distance_km": 11,
                    "stay": "Departure",
                    "meals": ["Breakfast", "Lunch"],
                },
            ],
            "inclusions": [
                "Kasara–Bari–Bhandardara shared transfers",
                "Lakeside tent stay with sleeping mats & blankets",
                "Evening snacks, dinner, breakfast & lunch",
                "Trek leaders & first-aid support",
            ],
            "exclusions": ["Local train ticket to Kasara", "Boating charges"],
            "pickup_points": [
                {
                    "name": "Kasara Railway Station",
                    "time": "22:00",
                    "location": "Thane District, Maharashtra",
                },
            ],
            "packing_list": _WESTERN_GHATS_PACKING,
            "how_to_reach": {
                "train": "Take the Central Line local from Mumbai CSMT/Dadar to Kasara.",
                "road": "Approx. 165 km from Mumbai; 175 km from Pune.",
            },
            "cancellation_policy": _STANDARD_CANCELLATION,
            "seo_title": "Kalsubai Peak Trek & Bhandardara Lakeside Camp",
            "seo_description": (
                "Weekend sunrise trek to Maharashtra's highest peak (5,400 ft) paired "
                "with Arthur Lake camping from Mumbai/Kasara."
            ),
            "is_featured": False,
            "categories": ["weekend", "camping"],
            "batches": _two_batches(
                today, today + timedelta(days=16), 2, 2199, 2699, 600, "KLB", total_seats=22
            ),
        },
        # ------------------------------------------------------------------
        # 17. Gokarna Five-Beach Coastal Trek (Karnataka)
        # ------------------------------------------------------------------
        {
            "slug": "gokarna-beach-trek",
            "title": "Gokarna Five-Beach Coastal Trek",
            "location_summary": "Gokarna, Uttara Kannada, Karnataka",
            "region": "Coastal",
            "vibe_badges": ["Beach Camping", "Cliffside Trail", "Sunset Views"],
            "best_seasons": ["Oct", "Nov", "Dec", "Jan", "Feb", "Mar"],
            "diet_options": ["Vegetarian", "Egg", "Non-Veg"],
            "duration_label": "2D/1N",
            "difficulty": "Easy",
            "max_altitude_m": 85,
            "latitude": 14.55,
            "longitude": 74.31,
            "trail_condition": "CLEAR",
            "trail_status_note": "Stay hydrated on exposed laterite headland sections.",
            "show_elevation_profile": False,
            "requires_permit": False,
            "short_description": (
                "Hop across five golden coves—Belekan, Paradise, Half Moon, Om, and Kudle—"
                "linked by breezy Arabian Sea cliff trails and beachside camping."
            ),
            "description": (
                "Trade mountain boots for coastal breezes on Karnataka's most iconic seaside "
                "trail. Hike over forested headlands between secluded coves, catch sunset over "
                "Om Beach, sleep to the sound of waves, and finish with a morning dip."
            ),
            "malayalam_summary": (
                "ഗോകർണ ബീച്ച് ട്രെക്ക് — 2 പകൽ / 1 രാത്രി.\n"
                "അറബിക്കടലിന് കുറുകെയുള്ള അഞ്ച് മനോഹര ബീച്ചുകളിലൂടെയുള്ള ക്ലിഫ് ട്രെയിലുകളും ബീച്ച് ക്യാമ്പിംഗും."
            ),
            "base_price_inr": 2899,
            "original_price_inr": 3599,
            "advance_amount_inr": 800,
            "reporting_time_label": "7:00 AM at Gokarna Road Station",
            "cover_image_url": _UNSPLASH.format(id="photo-1507525428034-b723cf961d3e"),
            "cover_image_alt": "Golden Arabian Sea cove framed by forested cliffs at sunset",
            "gallery_images": [],
            "route_label": "Belekan → Paradise → Half Moon → Om Beach → Kudle Beach",
            "brochure_tagline": "Five golden beaches linked by ocean-cliff trails",
            "brochure_theme": "COASTAL_MONSOON",
            "brochure_cover_layout": "EDITORIAL_COLLAGE",
            "trip_highlights": [
                {"icon": "sun", "label": "Beaches", "value": "5 Iconic Coves"},
                {"icon": "route", "label": "Trail Distance", "value": "11 km"},
                {"icon": "tent", "label": "Stay", "value": "Beachside Camp"},
                {"icon": "camera", "label": "Sunset", "value": "Om & Kudle"},
            ],
            "itinerary": [
                {
                    "day": 1,
                    "title": "Belekan to Om Beach Cliff Traverse & Camp",
                    "description": (
                        "Walk across rocky headlands linking Paradise, Half Moon, and Om "
                        "Beach. Evening sunset watching, acoustic jam & beachside dinner."
                    ),
                    "altitude_ft": 280,
                    "distance_km": 9,
                    "stay": "Beach Camp Tents",
                    "meals": ["Breakfast", "Dinner"],
                },
                {
                    "day": 2,
                    "title": "Morning Swim, Mirjan Fort & Departure",
                    "description": (
                        "Calm morning dip at Kudle Beach, quick visit to mossy Mirjan Fort, "
                        "and drop-off at Gokarna Road station."
                    ),
                    "altitude_ft": 150,
                    "distance_km": 2,
                    "stay": "Departure",
                    "meals": ["Breakfast"],
                },
            ],
            "inclusions": [
                "Beachside tented stay (twin/triple sharing)",
                "Guided coastal cliff trek & local transfers",
                "2 breakfasts & beachside camp dinner",
                "Trek coordinator & basic first-aid",
            ],
            "exclusions": ["Train/bus tickets to Gokarna", "Watersports & Day 1 lunch"],
            "pickup_points": [
                {
                    "name": "Gokarna Road Railway Station",
                    "time": "07:00",
                    "location": "Gokarna, Karnataka",
                },
            ],
            "packing_list": _COASTAL_PACKING,
            "how_to_reach": {
                "train": "Direct Konkan Railway trains from Kerala, Mangalore, Goa & Mumbai.",
                "bus": "Overnight AC sleepers from Bengaluru and Hyderabad to Gokarna.",
            },
            "cancellation_policy": _STANDARD_CANCELLATION,
            "seo_title": "Gokarna Beach Trek & Camping | 2D/1N Coastal Trail",
            "seo_description": (
                "Trek five secluded Gokarna beaches—Belekan to Kudle—with cliffside views, "
                "beach camping, and sunset vibes."
            ),
            "is_featured": False,
            "categories": ["weekend", "coastal", "camping"],
            "batches": _two_batches(
                today, today + timedelta(days=20), 2, 2899, 3599, 800, "GKB", total_seats=20
            ),
        },
    ]


async def seed_destinations(session: AsyncSession) -> tuple[int, int]:
    """Insert missing destinations and batches; never overwrite existing trips."""
    categories = {
        cat.slug: cat for cat in (await session.scalars(select(Category))).all()
    }
    if not categories:
        raise RuntimeError("No categories found. Run `python -m scripts.seed` first.")

    today = date.today()
    trips_added = 0
    batches_added = 0

    for item in build_destination_seeds(today):
        batches_data = item.pop("batches")
        category_slugs = item.pop("categories")

        trip = await session.scalar(select(Trip).where(Trip.slug == item["slug"]))
        if trip is None:
            trip = Trip(
                **item,
                is_published=True,
                categories=[categories[slug] for slug in category_slugs if slug in categories],
            )
            session.add(trip)
            await session.flush()
            trips_added += 1

        for batch_data in batches_data:
            existing = await session.scalar(
                select(Batch.id).where(
                    Batch.trip_id == trip.id,
                    Batch.batch_code == batch_data["batch_code"],
                )
            )
            if existing is None:
                session.add(Batch(trip_id=trip.id, is_published=True, **batch_data))
                batches_added += 1

    await session.commit()
    return trips_added, batches_added


async def main() -> None:
    async with AsyncSessionLocal() as session:
        trips_added, batches_added = await seed_destinations(session)
        print(f"Seed complete: {trips_added} destinations added, {batches_added} batches added.")


if __name__ == "__main__":
    asyncio.run(main())
