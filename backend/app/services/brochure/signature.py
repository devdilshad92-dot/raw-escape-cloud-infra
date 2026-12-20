"""Page plan for the Raw Escape Signature brochure.

Decides which photo goes where, how dense the itinerary is, which route stops to draw and what the
closing page asks for. It works on the prepared template context only, so the layout can be tested
without fonts or PDFs. Photos are never repeated, and a section without content is left out.
"""

import math
import re
from dataclasses import dataclass
from typing import Any

from app.services.brochure.design import cover_title_lines, cover_title_size
from app.services.brochure.photos import PhotoSrc

MAX_MOMENTS = 6
MAX_ROUTE_STOPS = 14
ROUTE_STOPS_PER_ROW = 7
MAX_EDITORIAL_DAYS = 8
# A day longer than this may continue on the next page instead of leaving a gap.
KEEP_TOGETHER_CHARS = 700
_ROUTE_SEPARATOR = re.compile(r"\s*(?:→|➔|->|–>|>|•)\s*")


@dataclass(frozen=True)
class Placement:
    """One printed photo and its size on paper."""

    name: str
    src: str
    width_mm: float
    height_mm: float


def route_stops(itinerary: list[dict[str, Any]], route_label: str | None) -> list[str]:
    """Places in travel order from the saved itinerary, or from the route label."""

    def in_order(days_of_places: list[list[str]]) -> list[str]:
        found: list[str] = []
        for name in (name for places in days_of_places for name in places):
            if not found or found[-1].casefold() != name.casefold():
                found.append(name)
        return found

    per_day = [day.get("places", []) for day in itinerary]
    stops = in_order(per_day)
    if len(stops) > MAX_ROUTE_STOPS:
        # Too many for a readable line: keep where each day starts and ends.
        stops = in_order([[p[0], p[-1]] for p in per_day if p])
    if len(stops) > MAX_ROUTE_STOPS:
        stops = in_order([[p[-1]] for p in per_day if p])
    if len({s.casefold() for s in stops}) < 2:
        stops = [s.strip() for s in _ROUTE_SEPARATOR.split(route_label or "") if s.strip()]
    if len({s.casefold() for s in stops}) < 2 or len(stops) > MAX_ROUTE_STOPS:
        return []
    return stops


def route_rows(stops: list[str]) -> list[dict[str, Any]]:
    """Stops split into even rows, each with a drawn line. Positions are evenly spaced, not to
    scale."""
    if not stops:
        return []
    row_count = math.ceil(len(stops) / ROUTE_STOPS_PER_ROW)
    per_row = math.ceil(len(stops) / row_count)
    rows = []
    for start in range(0, len(stops), per_row):
        names = stops[start : start + per_row]
        step = 170 / len(names)
        points = [(round(step * (i + 0.5), 2), 11 if i % 2 else 5) for i in range(len(names))]
        path = f"M{points[0][0]} {points[0][1]}"
        for (x1, y1), (x2, y2) in zip(points, points[1:], strict=False):
            middle = round((x1 + x2) / 2, 2)
            path += f" C{middle} {y1} {middle} {y2} {x2} {y2}"
        rows.append(
            {
                "path": path,
                "stops": [
                    {
                        "name": name,
                        "x": x,
                        "y": y,
                        "edge": start + i in (0, len(stops) - 1),
                    }
                    for i, (name, (x, y)) in enumerate(zip(names, points, strict=True))
                ],
                "width_percent": round(100 / len(names), 3),
            }
        )
    return rows


def _moment_rows(photos: list[PhotoSrc]) -> list[list[dict[str, Any]]]:
    """Lay out one to six captioned photos, alternating a wide photo with a pair."""

    def wide(photo: PhotoSrc) -> list[dict[str, Any]]:
        return [{"src": photo, "width_mm": 170, "height_mm": 88}]

    def pair(left: PhotoSrc, right: PhotoSrc, *, flip: bool) -> list[dict[str, Any]]:
        widths = (66, 98) if flip else (98, 66)
        return [
            {"src": photo, "width_mm": width, "height_mm": 72}
            for photo, width in zip((left, right), widths, strict=True)
        ]

    rows: list[list[dict[str, Any]]] = []
    rest = list(photos)
    if len(rest) % 2:
        rows.append(wide(rest.pop(0)))
    while rest:
        rows.append(pair(rest.pop(0), rest.pop(0), flip=bool(len(rows) % 2)))
    return rows


def _assign_day_photos(day_count: int, photos: list[str], density: str) -> dict[int, str]:
    """Spread photos evenly between the days (index of the day each one follows)."""
    every = 2 if density == "editorial" else 4
    wanted = min(len(photos), max(day_count // every, 1 if day_count > 1 else 0))
    return {
        min(round((i + 1) * day_count / (wanted + 1)), day_count - 1): photos[i]
        for i in range(wanted)
    }


def _closing(context: dict[str, Any]) -> dict[str, Any]:
    """What the last page asks the reader to do, from the same rules as the other templates."""
    contact = context["contact"]
    if context["booking_url"]:
        action = "Book now" if context["booking_open"] else "View trip"
        return {"mode": "booking", "label": action, "url": context["booking_url"]}
    if context["enquiry_url"]:
        return {"mode": "enquiry", "label": "Enquire on WhatsApp", "url": context["enquiry_url"]}
    if contact["phones"] or contact["email"]:
        return {"mode": "contact", "label": None, "url": None}
    return {"mode": "brand", "label": None, "url": None}


def build_signature_plan(context: dict[str, Any], images: Any) -> dict[str, Any]:
    trip = context["trip"]
    show = context["show"]
    days = trip["itinerary"] if show["itinerary"] else []

    density = context["itinerary_density"]
    if density == "auto":
        density = "editorial" if len(days) <= MAX_EDITORIAL_DAYS else "compact"

    # The cover keeps its own photo; the others are handed out once each.
    pool = [p for p in images.gallery if p != images.cover]
    moments = [p for p in pool if getattr(p, "caption", "")][:MAX_MOMENTS]
    general = [p for p in pool if p not in moments]
    # A trip without a cover photo still opens on one of its own photos.
    cover = images.cover or (general or moments or [None]).pop(0)
    opening = general.pop(0) if general else None
    closing_photo = general.pop() if general else None
    day_photos = _assign_day_photos(len(days), general, density) if days else {}

    if not cover:
        variant = "plain"
    elif context["cover_layout"] == "FULL_BLEED":
        variant = "cinematic"
    else:
        variant = "editorial"
    title = trip["title"]
    title_size = cover_title_size(title, line_width_mm=174)
    title_lines = cover_title_lines(title, title_size, line_width_mm=174)
    title_height_mm = title_lines * title_size * 1.04 * 25.4 / 72
    # The editorial cover gives the photo whatever height the title leaves free.
    cover_photo_height = round(min(184.0, max(96.0, 214.0 - title_height_mm)), 1)

    rows = _moment_rows(moments)
    stays = []
    if show["hotels"]:
        photos = images.stays or [None] * len(trip["hotels"])
        stays = [
            {**hotel, "photo": photo} for hotel, photo in zip(trip["hotels"], photos, strict=False)
        ]

    placements: list[Placement] = []
    if variant == "editorial":
        placements.append(Placement("Cover", cover, 178, cover_photo_height))
    elif variant == "cinematic":
        placements.append(Placement("Cover", cover, 210, 297))
    if opening:
        placements.append(Placement("Opening photo", opening, 210, 96))
    for row in rows:
        placements += [Placement("Moments", m["src"], m["width_mm"], m["height_mm"]) for m in row]
    plate_height = 78 if density == "editorial" else 58
    placements += [Placement("Itinerary", src, 170, plate_height) for src in day_photos.values()]
    placements += [Placement("Stay", s["photo"], 58, 42) for s in stays if s["photo"]]
    if closing_photo:
        placements.append(Placement("Closing page", closing_photo, 210, 297))

    return {
        "cover": variant,
        "cover_photo": cover,
        "title_size": title_size,
        "cover_photo_height": cover_photo_height,
        "density": density,
        "opening_photo": opening,
        "moment_rows": rows,
        "route_rows": route_rows(route_stops(trip["itinerary"], trip["route_label"])),
        "day_photos": day_photos,
        "keep_together_chars": KEEP_TOGETHER_CHARS,
        "stays": stays,
        "closing_photo": closing_photo,
        "closing": _closing(context),
        "placements": placements,
    }
