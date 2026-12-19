"""What each trek page still lacks. It reports gaps and never fills them in."""

from collections.abc import Iterable

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Trip
from app.schemas.insights import ContentGap, TripQuality
from app.services.trail_details import missing_trail_details

_CHECKS = 15


def trip_gaps(trip: Trip, others: Iterable[Trip] = ()) -> list[ContentGap]:
    gaps: list[ContentGap] = []

    def need(ok: object, field: str, level: str, message: str) -> None:
        if not ok:
            gaps.append(ContentGap(field=field, level=level, message=message))  # type: ignore[arg-type]

    for missing in missing_trail_details(
        itinerary=trip.itinerary, latitude=trip.latitude, longitude=trip.longitude
    ):
        field = "weather" if missing.startswith("weather") else "itinerary"
        need(False, field, "REQUIRED", f"Add the {missing}.")
    need((trip.cover_image_url or "").strip(), "cover", "REQUIRED", "Add a cover image.")
    need(trip.base_price_inr > 0 or trip.packages, "price", "REQUIRED", "Set a price above zero.")

    heights = [d["altitude_ft"] for d in trip.itinerary or [] if d.get("altitude_ft") is not None]
    if trip.max_altitude_m is None:
        need(False, "max_altitude", "RECOMMENDED", "Add the highest altitude.")
    elif heights:
        top_ft = round(trip.max_altitude_m * 3.280839895)
        # 100 ft allows for rounding between feet and metres.
        need(
            abs(max(heights) - top_ft) <= 100,
            "max_altitude",
            "RECOMMENDED",
            f"The highest altitude ({top_ft:,} ft) and the highest day ({max(heights):,} ft) "
            "do not agree.",
        )
    for other in others:
        if other.id == trip.id:
            continue
        near = (
            None not in (trip.latitude, trip.longitude, other.latitude, other.longitude)
            and abs(trip.latitude - other.latitude) < 0.1  # type: ignore[operator]
            and abs(trip.longitude - other.longitude) < 0.1  # type: ignore[operator]
        )
        if near and (trip.region or "").casefold() != (other.region or "").casefold():
            need(
                False,
                "weather",
                "RECOMMENDED",
                f"The weather place is next to {other.title}, which is in another region. "
                "Check that it was not copied.",
            )
    need(trip.pickup_points, "pickup", "RECOMMENDED", "Add pickup points.")
    need(trip.inclusions, "inclusions", "RECOMMENDED", "List what is included.")
    need(trip.exclusions, "exclusions", "RECOMMENDED", "List what is not included.")
    need(trip.packing_list, "packing", "RECOMMENDED", "Add a packing list.")
    need(len(trip.gallery_images or []) >= 3, "gallery", "RECOMMENDED", "Add at least 3 photos.")
    need((trip.description or "").strip(), "description", "RECOMMENDED", "Write a description.")
    need((trip.seo_title or "").strip(), "seo", "OPTIONAL", "Add a search title.")
    need((trip.seo_description or "").strip(), "seo", "OPTIONAL", "Add a search description.")
    need(trip.best_seasons, "season", "OPTIONAL", "Choose the best seasons.")
    need(trip.how_to_reach, "travel", "OPTIONAL", "Explain how to reach the start.")
    return gaps


async def data_quality(db: AsyncSession) -> list[TripQuality]:
    trips = list(await db.scalars(select(Trip).order_by(Trip.title)))
    result = []
    for trip in trips:
        gaps = trip_gaps(trip, trips)
        open_fields = {(g.field, g.level) for g in gaps}
        result.append(
            TripQuality(
                trip_id=trip.id,
                title=trip.title,
                slug=trip.slug,
                is_published=trip.is_published,
                percent=max(0, 100 - round(len(open_fields) * 100 / _CHECKS)),
                gaps=gaps,
            )
        )
    result.sort(
        key=lambda t: (
            not (t.is_published and any(g.level == "REQUIRED" for g in t.gaps)),
            t.percent,
            t.title,
        )
    )
    return result
