"""Weather and elevation details every published trek page must have."""

from typing import Any

from app.core.exceptions import ConflictError
from app.models import Trip

# Saving any of these on a published trip re-checks the rule. Other edits (season, badges,
# brochure) stay possible on older trips that still lack the details.
TRAIL_DETAIL_FIELDS = frozenset({"itinerary", "latitude", "longitude"})


def missing_trail_details(
    *,
    itinerary: list[dict[str, Any]] | None,
    latitude: float | None,
    longitude: float | None,
) -> list[str]:
    """Plain-language list of what is missing; empty when the page can show both sections."""
    missing: list[str] = []
    if latitude is None or longitude is None:
        missing.append("weather location (latitude and longitude)")
    days = itinerary or []
    if not days:
        missing.append("itinerary days with their altitude")
    else:
        # 0 ft is a real altitude (a beach day), so only an absent figure counts as missing.
        without = [
            str(day.get("day", index))
            for index, day in enumerate(days, start=1)
            if day.get("altitude_ft") is None
        ]
        if without:
            label = "day" if len(without) == 1 else "days"
            missing.append(f"altitude for {label} {', '.join(without)}")
    return missing


def ensure_trail_details(
    *,
    itinerary: list[dict[str, Any]] | None,
    latitude: float | None,
    longitude: float | None,
) -> None:
    """Refuse to publish a trek without its weather location and daily altitudes."""
    missing = missing_trail_details(itinerary=itinerary, latitude=latitude, longitude=longitude)
    if missing:
        raise ConflictError(
            "Weather and elevation are required on published treks. Add: "
            + "; ".join(missing)
            + ". You can save it as a draft until then."
        )


def trail_fields_to_keep(trip: Trip, snapshot: dict[str, Any]) -> frozenset[str]:
    """Trail fields a version restore must leave as they are today.

    A version saved before these details were required would strip them from a published
    trek, and the save would be refused. Keeping today's values lets the rest be restored.
    """
    if not trip.is_published:
        return frozenset()
    keep: set[str] = set()
    if snapshot.get("latitude") is None or snapshot.get("longitude") is None:
        keep |= {"latitude", "longitude"}
    days = snapshot.get("itinerary") or []
    if not days or any(day.get("altitude_ft") is None for day in days):
        keep.add("itinerary")
    merged = {
        field: getattr(trip, field) if field in keep else snapshot.get(field)
        for field in TRAIL_DETAIL_FIELDS
    }
    # Still incomplete today: leave all of them alone instead of blocking the restore.
    return TRAIL_DETAIL_FIELDS if missing_trail_details(**merged) else frozenset(keep)
