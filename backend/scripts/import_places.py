"""Import useful Indian places from GeoNames (free, CC BY 4.0) into the location library.

Download and unzip https://download.geonames.org/export/dump/IN.zip, plus
admin1CodesASCII.txt and admin2Codes.txt from the same page, into one folder. Then, from `/backend`:

    .venv/bin/python -m scripts.import_places --folder /path/to/folder          # counts only
    .venv/bin/python -m scripts.import_places --folder /path/to/folder --apply

Every place is saved as "needs review" and not public. Running it again adds only new places and
never changes one already in the library, so staff edits are safe.
"""

import argparse
import asyncio
import math
import uuid
from collections import Counter
from collections.abc import Iterable, Iterator
from pathlib import Path
from typing import Any

from sqlalchemy import insert, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import AsyncSessionLocal
from app.models import AuditLog, Location, LocationStatus, LocationType, Trip
from app.services.locations import _build_search_text, _haversine_m

SOURCE = "GeoNames (CC BY 4.0)"
REFERENCE = "https://www.geonames.org/{}"

_TYPES = {
    "ADM1": LocationType.STATE,
    "ADM2": LocationType.DISTRICT,
    "PK": LocationType.PEAK,
    "MT": LocationType.PEAK,
    "PASS": LocationType.PASS,
    "LK": LocationType.LAKE,
    "BCH": LocationType.BEACH,
    "FLLS": LocationType.WATERFALL,
    "RSTN": LocationType.RAILWAY_STATION,
    "AIRP": LocationType.AIRPORT,
    "PPLC": LocationType.CITY,
    "PPLA": LocationType.CITY,
    "PPLA2": LocationType.CITY,
    "PPLA3": LocationType.CITY,
    "PPLA4": LocationType.CITY,
}
_CITY_POPULATION = 100_000
_NEAR_TREK_M = 30_000.0
# GeoNames heights are sometimes wrong; keep one only when its terrain model roughly agrees.
_ELEVATION_TOLERANCE_M = 100
_SAME_PLACE_M = 1_000.0
_CHUNK = 1_000


def _read_codes(path: Path) -> dict[str, str]:
    with path.open(encoding="utf-8") as handle:
        rows = (line.rstrip("\n").split("\t") for line in handle)
        return {r[0]: r[2] or r[1] for r in rows if len(r) >= 3 and r[0].startswith("IN.")}


def _whole_number(value: str) -> int | None:
    try:
        return int(value)
    except ValueError:
        return None


def _place_type(
    code: str, population: int, lat: float, lng: float, treks: list[tuple[float, float]]
) -> LocationType | None:
    if code in _TYPES:
        return _TYPES[code]
    if code != "PPL":
        return None
    if population >= _CITY_POPULATION:
        return LocationType.CITY
    # India has over half a million villages here. Keep known towns and those near our treks.
    if population > 0 or any(_haversine_m(lat, lng, *t) <= _NEAR_TREK_M for t in treks):
        return LocationType.VILLAGE
    return None


def read_places(
    lines: Iterable[str],
    *,
    states: dict[str, str],
    districts: dict[str, str],
    treks: list[tuple[float, float]],
) -> Iterator[dict[str, Any]]:
    """Turn GeoNames lines into location rows, leaving out kinds we do not use."""
    for line in lines:
        cols = line.rstrip("\n").split("\t")
        if len(cols) < 18 or cols[8] != "IN":
            continue
        lat, lng = float(cols[4]), float(cols[5])
        kind = _place_type(cols[7], _whole_number(cols[14]) or 0, lat, lng, treks)
        state = states.get(f"IN.{cols[10]}")
        district = districts.get(f"IN.{cols[10]}.{cols[11]}")
        name = (cols[2] or cols[1]).strip()
        # The code lists hold the short names ("Kerala", not "State of Kerala").
        if kind is LocationType.STATE:
            name = state = state or name
        elif kind is LocationType.DISTRICT:
            name = district = district or name
        if kind is None or not name or len(name) > 150:
            continue
        alt_names: list[str] = []
        for raw in [cols[1], *cols[3].split(",")]:
            alt = raw.strip()
            known = {name.casefold(), *(a.casefold() for a in alt_names)}
            if alt and len(alt) <= 150 and alt.casefold() not in known:
                alt_names.append(alt)
            if len(alt_names) == 10:
                break
        elevation, terrain = _whole_number(cols[15]), _whole_number(cols[16])
        if (
            elevation is None
            or terrain is None
            or abs(elevation - terrain) > _ELEVATION_TOLERANCE_M
        ):
            elevation = None
        area = kind in {LocationType.STATE, LocationType.DISTRICT}
        row: dict[str, Any] = {
            "name": name,
            "alt_names": alt_names,
            "types": [kind.value],
            "country": "India",
            "country_code": "IN",
            "state": state,
            "districts": [district] if district and len(district) <= 80 else [],
            "region": None,
            "town": None,
            "latitude": lat,
            "longitude": lng,
            "elevation_m": None if area else elevation,
            "timezone": cols[17].strip() or None,
            "source": SOURCE,
            "source_reference": REFERENCE.format(cols[0]),
        }
        row["search_text"] = _build_search_text(
            **{
                key: row[key]
                for key in (
                    "name",
                    "alt_names",
                    "country",
                    "country_code",
                    "state",
                    "districts",
                    "region",
                    "town",
                )
            }
        )
        yield row


async def import_places(
    db: AsyncSession, rows: Iterable[dict[str, Any]], *, apply: bool
) -> tuple[Counter[str], int]:
    """Add places not in the library yet. Returns counts by type and how many were skipped."""
    existing = (
        await db.execute(
            select(
                Location.name,
                Location.types,
                Location.latitude,
                Location.longitude,
                Location.source_reference,
            )
        )
    ).all()
    references = {r.source_reference for r in existing if r.source_reference}
    # A district and its town share a name and a spot, so the type must match too.
    own: dict[tuple[str, str], list[tuple[float, float]]] = {}
    for r in existing:
        if r.latitude is not None and r.longitude is not None:
            for kind in r.types:
                own.setdefault((r.name.casefold(), kind), []).append((r.latitude, r.longitude))

    counts: Counter[str] = Counter()
    skipped = 0
    new: list[dict[str, Any]] = []
    for row in rows:
        here = (row["latitude"], row["longitude"])
        if row["source_reference"] in references or any(
            _haversine_m(*here, *there) <= _SAME_PLACE_M
            for there in own.get((row["name"].casefold(), row["types"][0]), [])
        ):
            skipped += 1
            continue
        references.add(row["source_reference"])
        counts[row["types"][0]] += 1
        new.append(
            {
                **row,
                "id": uuid.uuid4(),
                "status": LocationStatus.REVIEW.value,
                "is_public": False,
            }
        )
    if apply and new:
        for start in range(0, len(new), _CHUNK):
            await db.execute(insert(Location), new[start : start + _CHUNK])
        db.add(
            AuditLog(
                action="location.imported",
                resource_type="location",
                details={"source": SOURCE, "counts": dict(counts)},
            )
        )
        await db.commit()
    return counts, skipped


async def _main(folder: Path, apply: bool) -> None:
    states = _read_codes(folder / "admin1CodesASCII.txt")
    districts = _read_codes(folder / "admin2Codes.txt")
    async with AsyncSessionLocal() as db:
        treks = [
            (lat, lng)
            for lat, lng in (await db.execute(select(Trip.latitude, Trip.longitude))).all()
            if lat is not None and lng is not None and math.isfinite(lat) and math.isfinite(lng)
        ]
        with (folder / "IN.txt").open(encoding="utf-8") as handle:
            rows = read_places(handle, states=states, districts=districts, treks=treks)
            counts, skipped = await import_places(db, rows, apply=apply)
    for kind, count in counts.most_common():
        print(f"{kind:16} {count:>7}")
    print(f"{'Total':16} {counts.total():>7}   already in the library: {skipped}")
    print("Saved." if apply else "Nothing saved. Add --apply to import.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Import Indian places from GeoNames.")
    parser.add_argument("--folder", type=Path, required=True)
    parser.add_argument("--apply", action="store_true", help="save the places")
    args = parser.parse_args()
    asyncio.run(_main(args.folder, args.apply))
