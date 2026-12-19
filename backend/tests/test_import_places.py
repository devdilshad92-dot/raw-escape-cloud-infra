"""GeoNames import into the location library. All places here are made up."""

import pytest
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import AuditLog, Location
from scripts.import_places import import_places, read_places

STATES = {"IN.99": "Sample State"}
DISTRICTS = {"IN.99.001": "Sample District"}


def _line(
    ref: int,
    name: str,
    code: str,
    *,
    lat: float = 10.0,
    lng: float = 76.0,
    population: int = 0,
    elevation: str = "",
    terrain: str = "500",
    country: str = "IN",
    alternates: str = "",
) -> str:
    plain = name.replace("ā", "a")
    cols = [ref, name, plain, alternates, lat, lng, "X", code, country, "", "99", "001", "", ""]
    cols += [population, elevation, terrain, "Asia/Kolkata", "2026-01-01"]
    return "\t".join(str(c) for c in cols) + "\n"


def _read(*lines: str, treks: list[tuple[float, float]] | None = None) -> list[dict]:
    return list(read_places(lines, states=STATES, districts=DISTRICTS, treks=treks or []))


def test_only_useful_places_are_read_and_villages_must_be_known_or_near_a_trek() -> None:
    lines = (
        _line(1, "Samplā Peak", "PK", elevation="2000", terrain="1950", alternates="SP"),
        _line(2, "Sample Hotel", "HTL"),
        _line(3, "Near Village", "PPL", lat=10.1),
        _line(4, "Far Village", "PPL", lat=20.0),
        _line(5, "Known Town", "PPL", lat=20.0, population=5000),
        _line(6, "Big City", "PPL", lat=20.0, population=200000),
        _line(7, "Abroad Peak", "PK", country="NP"),
        "broken line\n",
    )
    rows = {r["name"]: r for r in _read(*lines, treks=[(10.0, 76.0)])}
    assert {n: r["types"] for n, r in rows.items()} == {
        "Sampla Peak": ["PEAK"],
        "Near Village": ["VILLAGE"],
        "Known Town": ["VILLAGE"],
        "Big City": ["CITY"],
    }
    peak = rows["Sampla Peak"]
    assert (peak["state"], peak["districts"]) == ("Sample State", ["Sample District"])
    assert (peak["elevation_m"], peak["alt_names"]) == (2000, ["Samplā Peak", "SP"])
    assert peak["source_reference"] == "https://www.geonames.org/1"
    assert "samplā peak" in peak["search_text"]


def test_states_and_districts_use_the_short_name_other_places_use() -> None:
    rows = _read(_line(1, "State of Sample State", "ADM1"), _line(2, "Sample Dist.", "ADM2"))
    assert [(r["name"], r["state"]) for r in rows] == [
        ("Sample State", "Sample State"),
        ("Sample District", "Sample State"),
    ]
    assert rows[0]["alt_names"] == ["State of Sample State"]


def test_height_is_left_blank_when_missing_or_unlikely() -> None:
    rows = _read(_line(1, "A", "PK"), _line(2, "B", "PK", elevation="900", terrain="500"))
    assert [r["elevation_m"] for r in rows] == [None, None]


@pytest.mark.asyncio
async def test_import_needs_review_and_never_changes_existing_places(
    db_session: AsyncSession,
) -> None:
    db_session.add(
        Location(
            name="Own Pass",
            alt_names=[],
            types=["PASS"],
            districts=[],
            latitude=10.001,
            longitude=76.0,
            search_text="own pass",
        )
    )
    await db_session.commit()
    rows = _read(_line(1, "Own Pass", "PASS"), _line(2, "New Lake", "LK"))
    # Same name and spot but another kind of place is not a repeat.
    town = _read(_line(3, "Own Pass", "PPL", population=10))
    assert (await import_places(db_session, town, apply=False))[1] == 0

    async def total() -> int:
        return await db_session.scalar(select(func.count(Location.id))) or 0

    counts, skipped = await import_places(db_session, rows, apply=False)
    assert (dict(counts), skipped, await total()) == ({"LAKE": 1}, 1, 1)

    await import_places(db_session, rows, apply=True)
    lake = await db_session.scalar(select(Location).where(Location.name == "New Lake"))
    assert lake is not None
    assert (lake.status, lake.is_public, lake.verified_at) == ("REVIEW", False, None)

    # A place renamed by staff is neither changed nor added again.
    lake.name = "Renamed Lake"
    await db_session.commit()
    counts, skipped = await import_places(db_session, rows, apply=True)
    assert (counts.total(), skipped, await total()) == (0, 2, 2)
    await db_session.refresh(lake)
    assert lake.name == "Renamed Lake"
    logged = await db_session.scalar(
        select(func.count(AuditLog.id)).where(AuditLog.action == "location.imported")
    )
    assert logged == 1
