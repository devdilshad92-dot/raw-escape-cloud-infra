"""Weather location and daily altitude that every published trek must carry."""

from typing import Any

WEATHER_LOCATION: dict[str, Any] = {"latitude": 13.07, "longitude": 75.35}
TRAIL_DETAILS: dict[str, Any] = {
    **WEATHER_LOCATION,
    "itinerary": [
        {"day": 1, "title": "Summit", "description": "Climb and return.", "altitudeFt": 4990}
    ],
}
