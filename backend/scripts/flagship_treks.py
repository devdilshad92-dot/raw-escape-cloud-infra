"""Seed data for the five flagship Raw Escape treks.

Prices, advances, reporting times, tiers and gear rates come from Raw Escape's own trip
sheets; itineraries and packing lists are editable starting points for the CMS.
Used by `scripts.seed`; every value here is admin-editable after seeding.
"""

from datetime import date, timedelta
from typing import Any

_UNSPLASH = "https://images.unsplash.com/{id}?auto=format&fit=crop&w=1200&q=80"


def _next_on_or_after(today: date, month: int, day: int) -> date:
    """The next `month`/`day` that is at least a week away (seasonal departures)."""
    candidate = date(today.year, month, day)
    if candidate < today + timedelta(days=7):
        candidate = date(today.year + 1, month, day)
    return candidate


def _days(*days: tuple[str, str]) -> list[dict[str, Any]]:
    """Itinerary rows from (title, description) pairs, numbered from Day 1."""
    return [
        {"day": number, "title": title, "description": description}
        for number, (title, description) in enumerate(days, start=1)
    ]


_HIMALAYAN_PACKING: list[dict[str, Any]] = [
    {
        "category": "Clothing",
        "items": [
            "Thermal inner wear (top and bottom)",
            "2 fleece or woollen layers",
            "Padded jacket",
            "2 quick-dry trek pants",
            "3 quick-dry T-shirts",
        ],
    },
    {
        "category": "Footwear",
        "items": [
            "Trekking shoes with good grip",
            "Floaters or sandals for camp",
            "4 pairs of woollen socks",
        ],
    },
    {
        "category": "Accessories",
        "items": [
            "40–60 L backpack with rain cover",
            "Headlamp with spare batteries",
            "Woollen cap, gloves and scarf",
            "Sunglasses and SPF 50 sunscreen",
            "Two 1 L water bottles",
            "Personal medicines",
        ],
    },
    {
        "category": "Documents",
        "items": [
            "Original government photo ID",
            "Two passport-size photos",
            "Signed medical fitness certificate",
        ],
    },
]

_WESTERN_GHATS_PACKING: list[dict[str, Any]] = [
    {
        "category": "Clothing",
        "items": ["2 quick-dry T-shirts", "Trek pants", "Light jacket for the night drive"],
    },
    {
        "category": "Footwear",
        "items": ["Trekking shoes with good grip", "Slippers for the base camp"],
    },
    {
        "category": "Accessories",
        "items": [
            "20–30 L backpack",
            "Raincoat or poncho",
            "2 L water",
            "Torch",
            "Leech socks or salt (monsoon)",
        ],
    },
    {
        "category": "Documents",
        "items": ["Original government photo ID"],
    },
]


def build_flagship_trip_seeds(today: date) -> list[dict[str, Any]]:
    """Trip seeds (with their batches) for the five flagship treks."""
    sar_pass_start = _next_on_or_after(today, 4, 10)
    hampta_start = _next_on_or_after(today, 6, 15)
    return [
        {
            "slug": "netravathi-peak",
            "title": "Netravathi Peak Trek",
            "location_summary": "Kudremukh, Karnataka",
            "region": "Western Ghats",
            "vibe_badges": ["Sunrise Summit", "Beginner-Friendly"],
            "duration_label": "2D/1N",
            "difficulty": "Moderate",
            "short_description": (
                "Shola forests, misty grassland ridges and the Netravathi summit, "
                "from Mangalore with off-road jeep transfers."
            ),
            "description": (
                "Board our jeep at Mangalore Central Railway Station at 10:30 PM, ride to the "
                "Samse Village base camp, and climb the Netravathi Peak ridge with a "
                "Malayali trek leader and a local guide. Return to Mangalore the same evening."
            ),
            "base_price_inr": 2599,
            "original_price_inr": 3699,
            "advance_amount_inr": 1000,
            "reporting_time_label": "10:30 PM at Mangalore Central Railway Station",
            "malayalam_summary": (
                "നേത്രാവതി പീക്ക് ട്രെക്ക് — 2 പകൽ / 1 രാത്രി\n"
                "രാത്രി 10:30-ന് മംഗലാപുരം സെൻട്രൽ റെയിൽവേ സ്റ്റേഷനിൽ നിന്ന് പിക്കപ്പ്.\n"
                "സംസെ ഗ്രാമത്തിലെ ബേസ് ക്യാമ്പ് → നേത്രാവതി പീക്ക് → മംഗലാപുരം ഡ്രോപ്പ്.\n"
                "ഉൾപ്പെടുന്നവ: പോകാനും വരാനും ഓഫ്-റോഡ് ജീപ്പ്, ഫോറസ്റ്റ് പെർമിറ്റ്, "
                "മലയാളി ഗൈഡ് + ലോക്കൽ ഗൈഡ്.\n"
                "ഓഫർ വില ₹2,599 (MRP ₹3,699). ₹1,000 അഡ്വാൻസ് നൽകി സീറ്റ് ഉറപ്പിക്കാം; "
                "ബാക്കി ₹1,599 ക്യാമ്പിൽ നൽകിയാൽ മതി."
            ),
            "cover_image_url": _UNSPLASH.format(id="photo-1551632811-561732d1e306"),
            "cover_image_alt": "Trekkers ascending emerald mountain grasslands",
            "gallery_images": [
                {
                    "url": _UNSPLASH.format(id="photo-1551632811-561732d1e306"),
                    "alt": "Misty green ridge trail",
                    "caption": "Morning ridge ascent",
                }
            ],
            "itinerary": [
                {
                    "day": 1,
                    "title": "Mangalore Pickup & Samse Base Camp",
                    "description": (
                        "10:30 PM pickup at Mangalore Central Railway Station and an "
                        "overnight drive to the Samse Village base camp."
                    ),
                },
                {
                    "day": 2,
                    "title": "Netravathi Summit & Mangalore Drop",
                    "description": (
                        "Off-road jeep to the trail head, guided summit climb through shola "
                        "forest and grassland, then the drive back to Mangalore."
                    ),
                },
            ],
            "inclusions": [
                "Up & down off-road jeep",
                "Forest permit",
                "Malayali trek leader + local guide",
                "Mangalore pickup and drop",
            ],
            "exclusions": [
                "Personal trekking shoes and rain gear",
                "Food during the drive",
            ],
            "pickup_points": [
                {
                    "name": "Mangalore Central Railway Station",
                    "time": "22:30",
                    "location": "Mangalore",
                },
            ],
            "packing_list": _WESTERN_GHATS_PACKING,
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
            "title": "Kedarkantha Winter Trek",
            "location_summary": "Sankri, Uttarakhand",
            "region": "Himalayas",
            "vibe_badges": ["Snow Trek", "Himalayan Summit"],
            "show_elevation_profile": True,
            # Approximate Sankri base-camp coordinates for the weather card; edit in the CMS.
            "latitude": 31.08,
            "longitude": 78.18,
            "trail_condition": "SNOW_COVERED",
            "trail_status_note": "Microspikes recommended above Juda Ka Talab.",
            "duration_label": "4N/5D",
            "difficulty": "Easy to Moderate",
            "max_altitude_m": 3810,
            "short_description": (
                "12,500 ft winter summit through snow-laden pine forests, Nov–Apr, "
                "from Dehradun, Delhi or Kerala."
            ),
            "description": (
                "Summit Kedarkantha (12,500 ft) above Sankri village. Season: November to "
                "April. Choose a Dehradun, Delhi or Kerala departure; every tier includes "
                "the Sankri cloakroom, oxygen cylinder and pulse oximeter."
            ),
            "base_price_inr": 4999,
            "original_price_inr": 6499,
            "advance_amount_inr": 999,
            "group_discount_label": "Group Discount Available",
            "reporting_time_label": "6:30 AM at Prince Chowk, near Dehradun Railway Station",
            "malayalam_summary": (
                "കേദാർകാന്ത വിന്റർ ട്രെക്ക് — 12,500 അടി, ഈസി ടു മോഡറേറ്റ് (നവംബർ–ഏപ്രിൽ).\n"
                "പാക്കേജുകൾ: ഡെറാഡൂൺ–ഡെറാഡൂൺ 4N/5D ₹4,999 • ഡൽഹി–ഡൽഹി 5N/6D ₹6,499 • "
                "കേരള–കേരള 9N/10D ₹8,499.\n"
                "റിപ്പോർട്ടിംഗ്: രാവിലെ 6:30-ന് ഡെറാഡൂൺ റെയിൽവേ സ്റ്റേഷന് സമീപം പ്രിൻസ് ചൗക്ക്.\n"
                "ഉൾപ്പെടുന്നവ: സാങ്ക്രിയിൽ ക്ലോക്ക്റൂം, ഓക്സിജൻ, പൾസ് ഓക്സിമീറ്റർ.\n"
                "₹999 അഡ്വാൻസ് നൽകി സീറ്റ് ഉറപ്പിക്കാം. ഗ്രൂപ്പ് ഡിസ്കൗണ്ട് ലഭ്യമാണ്."
            ),
            "cover_image_url": _UNSPLASH.format(id="photo-1464822759023-fed622ff2c3b"),
            "cover_image_alt": "Snow-dusted Himalayan ridge at sunrise",
            "gallery_images": [],
            "itinerary": [
                {
                    "day": 1,
                    "title": "Dehradun to Sankri",
                    "description": "Report at Prince Chowk by 6:30 AM; drive up the Tons valley.",
                    "altitude_ft": 6400,
                },
                {
                    "day": 2,
                    "title": "Sankri to Juda Ka Talab",
                    "description": "Pine and oak forest climb to the alpine lake campsite.",
                    "altitude_ft": 9100,
                    "distance_km": 4,
                },
                {
                    "day": 3,
                    "title": "Kedarkantha Base Camp",
                    "description": "Short acclimatisation trek above the tree line.",
                    "altitude_ft": 11250,
                    "distance_km": 4,
                },
                {
                    "day": 4,
                    "title": "Summit Push & Return to Sankri",
                    "description": "Pre-dawn summit climb and descent through snow ridges.",
                    "altitude_ft": 12500,
                    "distance_km": 9,
                },
                {
                    "day": 5,
                    "title": "Sankri to Dehradun",
                    "description": "Drive back to Dehradun by evening.",
                    "altitude_ft": 2100,
                },
            ],
            "inclusions": [
                "Sankri cloakroom for extra luggage",
                "Oxygen cylinder & pulse oximeter",
                "All camp meals and trail snacks",
                "Tents, sleeping bags and microspikes",
                "Certified trek leader and local support crew",
            ],
            "exclusions": [
                "Travel to the reporting point (Dehradun tier)",
                "Personal winter layers (rent them below)",
            ],
            "pickup_points": [
                {
                    "name": "Prince Chowk, near Dehradun Railway Station",
                    "time": "06:30",
                    "location": "Dehradun",
                },
            ],
            "packages": [
                {
                    "id": "dehradun",
                    "name": "Dehradun to Dehradun • 4N/5D",
                    "pickup_location": "Prince Chowk, Dehradun",
                    "price_inr": 4999,
                    "original_price_inr": 6499,
                },
                {
                    "id": "delhi",
                    "name": "Delhi to Delhi • 5N/6D",
                    "pickup_location": "Delhi",
                    "price_inr": 6499,
                },
                {
                    "id": "kerala",
                    "name": "Kerala to Kerala • 9N/10D",
                    "pickup_location": "Kerala",
                    "price_inr": 8499,
                },
            ],
            "gear_items": [
                {"id": "jacket", "name": "Jacket", "rent_price_inr": 400},
                {"id": "shoes", "name": "Trekking Shoes", "rent_price_inr": 400},
                {"id": "pants", "name": "Trek Pants", "rent_price_inr": 250},
                {"id": "headlamp", "name": "Headlamp", "rent_price_inr": 150},
                {"id": "thermo-flask", "name": "Thermo Flask", "rent_price_inr": 300},
                {"id": "wooden-stick", "name": "Wooden Stick", "rent_price_inr": 50},
                {"id": "gloves", "name": "Gloves", "buy_price_inr": 150},
                {"id": "woolen-cap", "name": "Woolen Cap", "buy_price_inr": 150},
                {"id": "scarf", "name": "Scarf", "buy_price_inr": 150},
                {"id": "socks", "name": "Socks", "buy_price_inr": 150},
                {"id": "raincoat", "name": "Raincoat", "buy_price_inr": 150},
            ],
            "packing_list": _HIMALAYAN_PACKING,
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
            "slug": "sar-pass",
            "title": "Sar Pass Trek",
            "location_summary": "Kasol, Himachal Pradesh",
            "region": "Himalayas",
            "vibe_badges": ["Early Bird Offer", "Snow Pass"],
            "duration_label": "5D/4N",
            "difficulty": "Easy to Moderate",
            "max_altitude_m": 4206,
            "short_description": (
                "Kasol to Kasol across the 13,800 ft Sar Pass, with daily departures "
                "from April 10 to June 30."
            ),
            "description": (
                "Cross the 13,800 ft Sar Pass from Kasol through Grahan village and the "
                "Min Thach meadows. Daily departures run from April 10 to June 30; camping "
                "gear, crampons, gaiters, a trekking pole and a poncho are included."
            ),
            "base_price_inr": 4999,
            "original_price_inr": 5999,
            "advance_amount_inr": 1000,
            "group_discount_label": "Group Discount Available",
            "reporting_time_label": "Kasol, on the morning of Day 1",
            "cover_image_url": _UNSPLASH.format(id="photo-1486911278844-a81c5267e227"),
            "cover_image_alt": "Snowfield on a high Himalayan pass",
            "gallery_images": [],
            "itinerary": _days(
                ("Kasol to Grahan", "Forest trail along the Grahan nala."),
                ("Grahan to Min Thach", "Climb through rhododendron forest to open meadows."),
                ("Min Thach to Nagaru", "Steep climb to the snow camp below the pass."),
                (
                    "Nagaru to Sar Pass to Biskeri",
                    "Cross Sar Pass (13,800 ft) and slide down the snow slopes.",
                ),
                ("Biskeri to Barshaini to Kasol", "Descend to Barshaini and drive back to Kasol."),
            ),
            "inclusions": [
                "Camping gear (tents, sleeping bags, mats)",
                "Crampons, gaiters, trekking pole & poncho",
                "All meals on the trek",
                "Trek leader and support staff",
            ],
            "exclusions": ["Travel to and from Kasol"],
            "pickup_points": [
                {"name": "Kasol", "time": "09:00", "location": "Kasol, Himachal Pradesh"},
            ],
            "packing_list": _HIMALAYAN_PACKING,
            "is_featured": False,
            "categories": ["himalayan", "camping"],
            "batches": [
                {
                    "batch_code": "Early Bird #01",
                    "vibe_badges": ["Early Bird"],
                    "start_date": sar_pass_start,
                    "end_date": sar_pass_start + timedelta(days=4),
                    "price_inr": 4999,
                    "original_price_inr": 5999,
                    "total_seats": 20,
                    "booked_seats": 6,
                    "reserved_seats": 0,
                    "status": "OPEN",
                }
            ],
        },
        {
            "slug": "triund",
            "title": "Triund Trek",
            "location_summary": "McLeod Ganj, Dharamshala",
            "region": "Himalayas",
            "vibe_badges": ["Beginner-Friendly", "Ridge Camping"],
            "duration_label": "2D/1N",
            "difficulty": "Easy",
            "max_altitude_m": 2850,
            "short_description": (
                "A 16 km round trip to the 2,850 m Triund ridge above Dharamshala, "
                "with an overnight camp facing the Dhauladhar range."
            ),
            "description": (
                "Start at 10:30 AM from McLeod Ganj (Bhagsu Nag / Gallu Temple), camp "
                "overnight on the Triund ridge and finish by 12:00 PM on Day 2. Bonfire is "
                "banned in summer."
            ),
            "base_price_inr": 1799,
            "original_price_inr": 1999,
            "reporting_time_label": "10:30 AM at McLeod Ganj (Bhagsu Nag / Gallu Temple)",
            "cover_image_url": _UNSPLASH.format(id="photo-1506905925346-21bda4d32df4"),
            "cover_image_alt": "Mountain ridge camp under the Dhauladhar range",
            "gallery_images": [],
            "itinerary": [
                {
                    "day": 1,
                    "title": "McLeod Ganj to Triund",
                    "description": (
                        "10:30 AM start from Gallu Temple; 8 km climb to the ridge camp. "
                        "Evening snacks and dinner at camp. Bonfire is banned in summer."
                    ),
                    "altitude_ft": 9350,
                    "distance_km": 8,
                    "meals": ["Snacks", "Dinner"],
                },
                {
                    "day": 2,
                    "title": "Sunrise & Descent",
                    "description": "Sunrise over the Dhauladhar, breakfast, back by 12:00 PM.",
                    "distance_km": 8,
                    "meals": ["Breakfast"],
                },
            ],
            "inclusions": [
                "Camping tent and sleeping bag",
                "Triund meal plan: evening snacks, dinner and breakfast",
                "Trek leader",
            ],
            "exclusions": ["Travel to McLeod Ganj", "Bonfire (banned in summer)"],
            "pickup_points": [
                {
                    "name": "Bhagsu Nag – Gallu Temple",
                    "time": "10:30",
                    "location": "McLeod Ganj, Dharamshala",
                },
            ],
            "is_featured": False,
            "categories": ["weekend", "camping"],
            "batches": [
                {
                    "batch_code": "Batch #01",
                    "start_date": today + timedelta(days=15),
                    "end_date": today + timedelta(days=16),
                    "price_inr": 1799,
                    "original_price_inr": 1999,
                    "total_seats": 20,
                    "booked_seats": 4,
                    "reserved_seats": 0,
                    "status": "OPEN",
                }
            ],
        },
        {
            "slug": "hampta-pass-chandratal",
            "title": "Hampta Pass & Chandratal Lake Trek",
            "location_summary": "Manali, Himachal Pradesh",
            "region": "Himalayas",
            "vibe_badges": ["Daily Batches", "Kerala Group Departure"],
            "duration_label": "5D/4N",
            "difficulty": "Moderate",
            "max_altitude_m": 4267,
            "short_description": (
                "Manali to Manali over the 14,000 ft Hampta Pass into Spiti, ending at "
                "Chandratal Lake."
            ),
            "description": (
                "Cross from Kullu's green valleys into the stark Lahaul landscape over "
                "Hampta Pass (14,000 ft) and camp near Chandratal Lake. Daily batches, plus "
                "a special Kerala group departure."
            ),
            "base_price_inr": 5499,
            "original_price_inr": 5999,
            "reporting_time_label": "Manali, on the morning of Day 1",
            "cover_image_url": _UNSPLASH.format(id="photo-1454496522488-7a8e488e8606"),
            "cover_image_alt": "High mountain lake beneath snow peaks",
            "gallery_images": [],
            "itinerary": _days(
                ("Manali to Jobra to Chika", "Drive to Jobra and walk to the Chika campsite."),
                ("Chika to Balu Ka Ghera", "Gradual climb along the Rani nala."),
                (
                    "Balu Ka Ghera to Hampta Pass to Shea Goru",
                    "Cross Hampta Pass (14,000 ft) and descend into Lahaul.",
                ),
                (
                    "Shea Goru to Chatru & Chandratal",
                    "Walk to Chatru and drive to Chandratal Lake.",
                ),
                ("Chandratal to Manali", "Drive back to Manali via Rohtang or Atal Tunnel."),
            ),
            "inclusions": [
                "Camping gear and all meals on the trek",
                "Chandratal transfer",
                "Trek leader and support staff",
            ],
            "exclusions": ["Travel to and from Manali"],
            "pickup_points": [
                {"name": "Manali", "time": "08:00", "location": "Manali, Himachal Pradesh"},
            ],
            "packing_list": _HIMALAYAN_PACKING,
            "is_featured": True,
            "categories": ["himalayan", "camping"],
            "batches": [
                {
                    "batch_code": "Kerala Group #01",
                    "vibe_badges": ["Kerala Group Departure"],
                    "start_date": hampta_start,
                    "end_date": hampta_start + timedelta(days=4),
                    "price_inr": 5499,
                    "original_price_inr": 5999,
                    "total_seats": 20,
                    "booked_seats": 8,
                    "reserved_seats": 0,
                    "status": "OPEN",
                }
            ],
        },
    ]


# New-field values copied onto flagship trips seeded before these fields existed. Only
# empty fields are filled, so admin edits always win.
FLAGSHIP_BACKFILL_FIELDS: tuple[str, ...] = (
    "original_price_inr",
    "advance_amount_inr",
    "group_discount_label",
    "reporting_time_label",
    "malayalam_summary",
    "max_altitude_m",
    "packages",
    "gear_items",
    "packing_list",
)
