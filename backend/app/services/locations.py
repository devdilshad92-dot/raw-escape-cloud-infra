"""Service layer for the reusable location library."""

import json
import math
import uuid
from datetime import UTC, datetime
from typing import Literal

from sqlalchemy import String, case, cast, delete, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import AppError, ConflictError, NotFoundError
from app.core.search import like_pattern
from app.models import (
    AdminRoleSlug,
    AdminUser,
    AuditLog,
    Location,
    LocationLink,
    LocationStatus,
    LocationType,
    Trip,
)
from app.schemas.location import (
    LocationChildItem,
    LocationDetailResponse,
    LocationDuplicate,
    LocationFacetsResponse,
    LocationListResponse,
    LocationRelatedItem,
    LocationSummaryResponse,
    LocationUsageResponse,
    LocationUsageTripItem,
    LocationWriteRequest,
)

_PARENT_CHAIN_LOCK_ID = 8_412_903_117
_EARTH_RADIUS_M = 6_371_000.0
_DUPLICATE_RADIUS_M = 200.0
_DUPLICATE_LIMIT = 10
_MAX_IDS_FILTER = 50
_NOT_FOUND_MESSAGE = "Place was not found."

_ADMIN_AREA_TYPES: frozenset[str] = frozenset(
    {
        LocationType.COUNTRY.value,
        LocationType.STATE.value,
        LocationType.DISTRICT.value,
        LocationType.REGION.value,
    }
)

_FACTUAL_FIELDS: frozenset[str] = frozenset(
    {
        "name",
        "alt_names",
        "types",
        "parent_id",
        "country",
        "country_code",
        "state",
        "districts",
        "region",
        "town",
        "latitude",
        "longitude",
        "elevation_m",
        "source",
    }
)

_DUPLICATE_CHECK_FIELDS: tuple[str, ...] = (
    "name",
    "state",
    "districts",
    "latitude",
    "longitude",
)


def _as_utc(value: datetime | None) -> datetime | None:
    if value is None:
        return None
    if value.tzinfo is None:
        return value.replace(tzinfo=UTC)
    return value.astimezone(UTC)


def _norm_text(value: str) -> str:
    return " ".join(value.split()).casefold()


def _can_see_all(admin: AdminUser) -> bool:
    return admin.role.slug in {
        AdminRoleSlug.SUPER_ADMIN.value,
        AdminRoleSlug.OPERATIONS_MANAGER.value,
    }


def _visibility_clause(admin: AdminUser):  # noqa: ANN202 - SQLAlchemy boolean clause or None
    if _can_see_all(admin):
        return None
    return (
        Location.is_public.is_(True)
        & (Location.status == LocationStatus.VERIFIED.value)
        & Location.archived_at.is_(None)
    )


def _build_search_text(
    *,
    name: str,
    alt_names: list[str],
    country: str | None,
    country_code: str | None,
    state: str | None,
    districts: list[str],
    region: str | None,
    town: str | None,
) -> str:
    parts = [name, *alt_names, country, country_code, state, *districts, region, town]
    return " ".join(" ".join(p.split()) for p in parts if p).lower()


def _json_contains(column, value: str):  # noqa: ANN001, ANN202
    """Match an exact JSON-encoded string element in a JSON array on PostgreSQL and SQLite."""
    return cast(column, String).like(like_pattern(json.dumps(value)), escape="\\")


def _missing_labels(location: Location) -> list[str]:
    missing: list[str] = []
    types_set = set(location.types or [])
    pure_admin_area = bool(types_set) and types_set.issubset(_ADMIN_AREA_TYPES)
    if not pure_admin_area:
        if location.latitude is None or location.longitude is None:
            missing.append("coordinates")
        if location.elevation_m is None:
            missing.append("elevation")
    if LocationType.COUNTRY.value not in types_set and not location.state:
        missing.append("state")
    if not location.source:
        missing.append("source")
    return missing


def _map_url(latitude: float | None, longitude: float | None) -> str | None:
    if latitude is None or longitude is None:
        return None
    return f"https://www.google.com/maps/search/?api=1&query={latitude},{longitude}"


def _haversine_m(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    phi1 = math.radians(lat1)
    phi2 = math.radians(lat2)
    dphi = math.radians(lat2 - lat1)
    dlambda = math.radians(lng2 - lng1)
    a = (
        math.sin(dphi / 2.0) ** 2
        + math.cos(phi1) * math.cos(phi2) * math.sin(dlambda / 2.0) ** 2
    )
    a = min(1.0, max(0.0, a))
    return 2.0 * _EARTH_RADIUS_M * math.asin(math.sqrt(a))


def _record_audit(
    db: AsyncSession,
    *,
    admin: AdminUser,
    action: str,
    location_id: uuid.UUID,
    details: dict | None = None,
) -> None:
    db.add(
        AuditLog(
            actor_admin_id=admin.id,
            action=action,
            resource_type="location",
            resource_id=str(location_id),
            details=details or {},
        )
    )


def _to_summary(
    location: Location,
    *,
    parent_name: str | None,
    trip_count: int,
) -> LocationSummaryResponse:
    return LocationSummaryResponse(
        id=location.id,
        name=location.name,
        alt_names=list(location.alt_names or []),
        types=list(location.types or []),
        parent_id=location.parent_id,
        parent_name=parent_name,
        country=location.country,
        country_code=location.country_code,
        state=location.state,
        districts=list(location.districts or []),
        region=location.region,
        town=location.town,
        latitude=location.latitude,
        longitude=location.longitude,
        elevation_m=location.elevation_m,
        timezone=location.timezone,
        status=location.status,
        is_public=location.is_public,
        is_archived=location.archived_at is not None,
        map_url=_map_url(location.latitude, location.longitude),
        missing=_missing_labels(location),
        trip_count=trip_count,
        updated_at=_as_utc(location.updated_at) or datetime.now(UTC),
    )


async def _bulk_parent_names(
    db: AsyncSession, locations: list[Location], *, admin: AdminUser
) -> dict[uuid.UUID, str]:
    parent_ids = sorted({loc.parent_id for loc in locations if loc.parent_id is not None})
    if not parent_ids:
        return {}
    stmt = select(Location.id, Location.name).where(Location.id.in_(parent_ids))
    vis = _visibility_clause(admin)
    if vis is not None:
        stmt = stmt.where(vis)
    rows = (await db.execute(stmt)).all()
    return {pid: name for pid, name in rows}


async def _bulk_trip_counts(
    db: AsyncSession, location_ids: list[uuid.UUID]
) -> dict[uuid.UUID, int]:
    if not location_ids:
        return {}
    rows = (
        await db.execute(
            select(Trip.location_id, func.count(Trip.id))
            .where(Trip.location_id.in_(location_ids))
            .group_by(Trip.location_id)
        )
    ).all()
    return {lid: int(count) for lid, count in rows if lid is not None}


async def list_locations(
    db: AsyncSession,
    *,
    admin: AdminUser,
    search: str | None = None,
    country: str | None = None,
    state: str | None = None,
    district: str | None = None,
    types: list[LocationType] | None = None,
    status: LocationStatus | None = None,
    archived: Literal["active", "archived", "all"] = "active",
    related_to: uuid.UUID | None = None,
    ids: list[uuid.UUID] | None = None,
    page: int = 1,
    page_size: int = 25,
) -> LocationListResponse:
    if ids is not None and len(ids) > _MAX_IDS_FILTER:
        raise AppError(f"At most {_MAX_IDS_FILTER} ids may be requested.", status_code=422)
    if page < 1:
        raise AppError("page must be at least 1.", status_code=422)
    if page_size < 1 or page_size > 100:
        raise AppError("pageSize must be between 1 and 100.", status_code=422)

    if ids is not None and len(ids) == 0:
        return LocationListResponse(items=[], total=0, page=page, page_size=page_size)

    stmt = select(Location)
    vis = _visibility_clause(admin)
    if vis is not None:
        stmt = stmt.where(vis)

    if archived == "active":
        stmt = stmt.where(Location.archived_at.is_(None))
    elif archived == "archived":
        stmt = stmt.where(Location.archived_at.is_not(None))

    if status is not None:
        stmt = stmt.where(Location.status == status.value)
    if country and country.strip():
        stmt = stmt.where(func.lower(Location.country) == country.strip().lower())
    if state and state.strip():
        stmt = stmt.where(func.lower(Location.state) == state.strip().lower())
    if district and district.strip():
        stmt = stmt.where(_json_contains(Location.districts, district.strip()))
    if types:
        stmt = stmt.where(or_(*[_json_contains(Location.types, t.value) for t in types]))
    if ids is not None:
        stmt = stmt.where(Location.id.in_(ids))
    if related_to is not None:
        out_ids = select(LocationLink.related_id).where(LocationLink.location_id == related_to)
        in_ids = select(LocationLink.location_id).where(LocationLink.related_id == related_to)
        stmt = stmt.where(
            or_(
                Location.parent_id == related_to,
                Location.id.in_(out_ids),
                Location.id.in_(in_ids),
            )
        )

    cleaned_search = search.strip() if search else ""
    if cleaned_search:
        for word in cleaned_search.split():
            stmt = stmt.where(Location.search_text.ilike(like_pattern(word.lower()), escape="\\"))

    total = int(
        await db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    )

    order_clauses = []
    if cleaned_search:
        prefix = like_pattern(cleaned_search.lower())[1:]
        order_clauses.append(case((Location.name.ilike(prefix, escape="\\"), 0), else_=1))
    order_clauses.extend([func.lower(Location.name).asc(), Location.id.asc()])

    rows = list(
        (
            await db.execute(
                stmt.order_by(*order_clauses)
                .offset((page - 1) * page_size)
                .limit(page_size)
            )
        ).scalars()
    )

    row_ids = [loc.id for loc in rows]
    parent_names = await _bulk_parent_names(db, rows, admin=admin)
    trip_counts = await _bulk_trip_counts(db, row_ids)

    items = [
        _to_summary(
            loc,
            parent_name=parent_names.get(loc.parent_id) if loc.parent_id is not None else None,
            trip_count=trip_counts.get(loc.id, 0),
        )
        for loc in rows
    ]
    return LocationListResponse(items=items, total=total, page=page, page_size=page_size)


async def location_facets(
    db: AsyncSession,
    *,
    admin: AdminUser,
    country: str | None = None,
    state: str | None = None,
) -> LocationFacetsResponse:
    stmt = select(Location.country, Location.state, Location.districts).where(
        Location.archived_at.is_(None)
    )
    vis = _visibility_clause(admin)
    if vis is not None:
        stmt = stmt.where(vis)
    rows = (await db.execute(stmt)).all()

    country_filter = country.strip().casefold() if country and country.strip() else None
    state_filter = state.strip().casefold() if state and state.strip() else None

    countries: set[str] = set()
    states: set[str] = set()
    districts: set[str] = set()

    for row_country, row_state, row_districts in rows:
        if row_country:
            countries.add(row_country)
        matches_country = country_filter is None or (
            row_country is not None and row_country.casefold() == country_filter
        )
        if matches_country and row_state:
            states.add(row_state)
        matches_state = state_filter is None or (
            row_state is not None and row_state.casefold() == state_filter
        )
        if matches_country and matches_state:
            for item in row_districts or []:
                if item:
                    districts.add(item)

    return LocationFacetsResponse(
        countries=sorted(countries, key=str.casefold),
        states=sorted(states, key=str.casefold),
        districts=sorted(districts, key=str.casefold),
    )


async def _load_visible_location(
    db: AsyncSession, location_id: uuid.UUID, *, admin: AdminUser
) -> Location:
    stmt = select(Location).where(Location.id == location_id)
    vis = _visibility_clause(admin)
    if vis is not None:
        stmt = stmt.where(vis)
    location = (await db.execute(stmt)).scalar_one_or_none()
    if location is None:
        raise NotFoundError(_NOT_FOUND_MESSAGE)
    return location


async def _build_detail(
    db: AsyncSession, location: Location, *, admin: AdminUser
) -> LocationDetailResponse:
    parent_names = await _bulk_parent_names(db, [location], admin=admin)
    trip_counts = await _bulk_trip_counts(db, [location.id])

    verified_by_name: str | None = None
    if location.verified_by_admin_id is not None:
        verified_by_name = await db.scalar(
            select(AdminUser.full_name).where(AdminUser.id == location.verified_by_admin_id)
        )

    vis = _visibility_clause(admin)

    out_stmt = (
        select(LocationLink.relation, Location)
        .join(Location, Location.id == LocationLink.related_id)
        .where(LocationLink.location_id == location.id)
    )
    in_stmt = (
        select(LocationLink.relation, Location)
        .join(Location, Location.id == LocationLink.location_id)
        .where(LocationLink.related_id == location.id)
    )
    children_stmt = select(Location).where(Location.parent_id == location.id)
    if vis is not None:
        out_stmt = out_stmt.where(vis)
        in_stmt = in_stmt.where(vis)
        children_stmt = children_stmt.where(vis)

    out_rows = (
        await db.execute(out_stmt.order_by(LocationLink.relation.asc(), func.lower(Location.name)))
    ).all()
    in_rows = (
        await db.execute(in_stmt.order_by(LocationLink.relation.asc(), func.lower(Location.name)))
    ).all()
    children_rows = list(
        (
            await db.execute(children_stmt.order_by(func.lower(Location.name).asc(), Location.id))
        ).scalars()
    )

    related_items = [
        LocationRelatedItem(
            id=target.id,
            name=target.name,
            types=list(target.types or []),
            relation=rel,
            direction="out",
            is_archived=target.archived_at is not None,
        )
        for rel, target in out_rows
    ] + [
        LocationRelatedItem(
            id=source.id,
            name=source.name,
            types=list(source.types or []),
            relation=rel,
            direction="in",
            is_archived=source.archived_at is not None,
        )
        for rel, source in in_rows
    ]
    child_items = [
        LocationChildItem(
            id=child.id,
            name=child.name,
            types=list(child.types or []),
            is_archived=child.archived_at is not None,
        )
        for child in children_rows
    ]

    summary = _to_summary(
        location,
        parent_name=(
            parent_names.get(location.parent_id) if location.parent_id is not None else None
        ),
        trip_count=trip_counts.get(location.id, 0),
    )
    return LocationDetailResponse(
        **summary.model_dump(),
        description=location.description,
        source=location.source,
        source_reference=location.source_reference,
        verified_at=_as_utc(location.verified_at),
        verified_by_name=verified_by_name,
        created_at=_as_utc(location.created_at) or datetime.now(UTC),
        related=related_items,
        children=child_items,
    )


async def get_location(
    db: AsyncSession, location_id: uuid.UUID, *, admin: AdminUser
) -> LocationDetailResponse:
    location = await _load_visible_location(db, location_id, admin=admin)
    return await _build_detail(db, location, admin=admin)


async def location_usage(
    db: AsyncSession, location_id: uuid.UUID, *, admin: AdminUser
) -> LocationUsageResponse:
    await _load_visible_location(db, location_id, admin=admin)
    rows = (
        await db.execute(
            select(Trip.id, Trip.title, Trip.slug, Trip.is_published)
            .where(Trip.location_id == location_id)
            .order_by(func.lower(Trip.title).asc(), Trip.id.asc())
        )
    ).all()
    return LocationUsageResponse(
        trips=[
            LocationUsageTripItem(id=tid, title=title, slug=slug, is_published=is_published)
            for tid, title, slug, is_published in rows
        ]
    )


async def find_duplicates(
    db: AsyncSession,
    *,
    admin: AdminUser,  # noqa: ARG001 - super/ops only, enforced by route and caller
    name: str | None = None,
    alt_names: list[str] | None = None,
    state: str | None = None,
    districts: list[str] | None = None,
    latitude: float | None = None,
    longitude: float | None = None,
    types: list[str] | None = None,
    exclude_id: uuid.UUID | None = None,
) -> list[LocationDuplicate]:
    if (latitude is None) != (longitude is None):
        raise AppError("Set both latitude and longitude, or leave both empty.", status_code=422)
    if latitude is not None and (not math.isfinite(latitude) or not -90 <= latitude <= 90):
        raise AppError("latitude must be between -90 and 90.", status_code=422)
    if longitude is not None and (not math.isfinite(longitude) or not -180 <= longitude <= 180):
        raise AppError("longitude must be between -180 and 180.", status_code=422)

    candidate_names = {
        _norm_text(n) for n in [name, *(alt_names or [])] if n and _norm_text(n)
    }
    norm_state = _norm_text(state) if state and _norm_text(state) else None
    norm_districts = {_norm_text(d) for d in (districts or []) if d and _norm_text(d)}
    type_set = set(types) if types is not None else None

    clauses = []
    if candidate_names:
        clauses.append(
            or_(
                *[
                    Location.search_text.ilike(like_pattern(n), escape="\\")
                    for n in candidate_names
                ]
            )
        )

    has_coords = latitude is not None and longitude is not None
    if has_coords:
        assert latitude is not None and longitude is not None
        margin_deg = 250.0 / 111_000.0
        min_lat = max(-90.0, latitude - margin_deg)
        max_lat = min(90.0, latitude + margin_deg)
        coord_clause = (
            Location.latitude.is_not(None)
            & Location.longitude.is_not(None)
            & (Location.latitude >= min_lat)
            & (Location.latitude <= max_lat)
        )
        cos_lat = math.cos(math.radians(latitude))
        if abs(latitude) + margin_deg < 89.9 and cos_lat >= 1e-4:
            dlng = margin_deg / cos_lat
            min_lng = longitude - dlng
            max_lng = longitude + dlng
            if min_lng >= -180.0 and max_lng <= 180.0:
                coord_clause = coord_clause & (
                    (Location.longitude >= min_lng) & (Location.longitude <= max_lng)
                )
        clauses.append(coord_clause)

    if not clauses:
        return []

    stmt = select(Location).where(or_(*clauses))
    if exclude_id is not None:
        stmt = stmt.where(Location.id != exclude_id)
    candidates = list((await db.execute(stmt)).scalars())

    matches: list[tuple[int, int, str, LocationDuplicate]] = []
    for row in candidates:
        row_names = {_norm_text(n) for n in [row.name, *(row.alt_names or [])] if n}
        name_hit = False
        if candidate_names and candidate_names.intersection(row_names):
            name_hit = True
            row_state = _norm_text(row.state) if row.state and _norm_text(row.state) else None
            if norm_state and row_state and norm_state != row_state:
                name_hit = False
            row_districts = {
                _norm_text(d) for d in (row.districts or []) if d and _norm_text(d)
            }
            if name_hit and norm_districts and row_districts and norm_districts.isdisjoint(
                row_districts
            ):
                name_hit = False

        distance_m: int | None = None
        nearby_hit = False
        if has_coords and row.latitude is not None and row.longitude is not None:
            assert latitude is not None and longitude is not None
            dist = _haversine_m(latitude, longitude, row.latitude, row.longitude)
            distance_m = round(dist)
            nearby_hit = dist <= _DUPLICATE_RADIUS_M and (
                type_set is None or bool(type_set.intersection(row.types or []))
            )

        if name_hit or nearby_hit:
            reason: Literal["same_name", "nearby"] = "same_name" if name_hit else "nearby"
            matches.append(
                (
                    0 if name_hit else 1,
                    distance_m if distance_m is not None else 10**9,
                    row.name.casefold(),
                    LocationDuplicate(
                        id=row.id,
                        name=row.name,
                        state=row.state,
                        districts=list(row.districts or []),
                        distance_m=distance_m,
                        reason=reason,
                        is_archived=row.archived_at is not None,
                    ),
                )
            )

    matches.sort(key=lambda item: (item[0], item[1], item[2]))
    return [item[3] for item in matches[:_DUPLICATE_LIMIT]]


async def _validate_parent(
    db: AsyncSession,
    *,
    parent_id: uuid.UUID | None,
    self_id: uuid.UUID | None,
    existing_parent_id: uuid.UUID | None,
) -> None:
    if parent_id is None:
        return
    if self_id is not None and parent_id == self_id:
        raise ConflictError("That would make a place its own parent.")

    bind = db.get_bind()
    if bind is not None and bind.dialect.name == "postgresql":
        await db.execute(select(func.pg_advisory_xact_lock(_PARENT_CHAIN_LOCK_ID)))

    parent = await db.get(Location, parent_id)
    if parent is None:
        raise NotFoundError("Parent place was not found.")
    if parent.archived_at is not None and parent_id != existing_parent_id:
        raise ConflictError("Choose an active parent place.")

    visited: set[uuid.UUID] = set()
    if self_id is not None:
        visited.add(self_id)
    current_id: uuid.UUID | None = parent.id
    while current_id is not None:
        if current_id in visited:
            raise ConflictError("That would make a place its own parent.")
        visited.add(current_id)
        current_id = await db.scalar(
            select(Location.parent_id).where(Location.id == current_id)
        )


async def _validate_related(
    db: AsyncSession,
    *,
    related: list,
    self_id: uuid.UUID | None,
) -> None:
    if not related:
        return
    related_ids = {item.location_id for item in related}
    if self_id is not None and self_id in related_ids:
        raise ConflictError("A place cannot be linked to itself.")
    existing = set(
        (await db.execute(select(Location.id).where(Location.id.in_(related_ids)))).scalars()
    )
    if existing != related_ids:
        raise NotFoundError("A linked place was not found.")


async def create_location(
    db: AsyncSession, payload: LocationWriteRequest, *, admin: AdminUser
) -> LocationDetailResponse:
    type_values = [t.value for t in payload.types]
    if not payload.confirm_duplicate:
        dupes = await find_duplicates(
            db,
            admin=admin,
            name=payload.name,
            alt_names=payload.alt_names,
            state=payload.state,
            districts=payload.districts,
            latitude=payload.latitude,
            longitude=payload.longitude,
            types=type_values,
        )
        if dupes:
            raise AppError(
                "A similar place already exists. Check it before saving.",
                status_code=409,
                code="possible_duplicate",
            )

    await _validate_parent(
        db, parent_id=payload.parent_id, self_id=None, existing_parent_id=None
    )
    await _validate_related(db, related=payload.related, self_id=None)

    location = Location(
        name=payload.name,
        alt_names=payload.alt_names,
        types=type_values,
        parent_id=payload.parent_id,
        country=payload.country,
        country_code=payload.country_code,
        state=payload.state,
        districts=payload.districts,
        region=payload.region,
        town=payload.town,
        latitude=payload.latitude,
        longitude=payload.longitude,
        elevation_m=payload.elevation_m,
        timezone=payload.timezone,
        description=payload.description,
        source=payload.source,
        source_reference=payload.source_reference,
        status=LocationStatus.REVIEW.value,
        is_public=payload.is_public,
        search_text=_build_search_text(
            name=payload.name,
            alt_names=payload.alt_names,
            country=payload.country,
            country_code=payload.country_code,
            state=payload.state,
            districts=payload.districts,
            region=payload.region,
            town=payload.town,
        ),
        created_by_admin_id=admin.id,
    )
    db.add(location)
    await db.flush()

    for item in payload.related:
        db.add(
            LocationLink(
                location_id=location.id,
                related_id=item.location_id,
                relation=item.relation.value,
            )
        )

    _record_audit(
        db,
        admin=admin,
        action="location.created",
        location_id=location.id,
        details={"types": type_values},
    )
    await db.commit()
    await db.refresh(location)
    return await _build_detail(db, location, admin=admin)


async def update_location(
    db: AsyncSession,
    location_id: uuid.UUID,
    payload: LocationWriteRequest,
    *,
    admin: AdminUser,
) -> LocationDetailResponse:
    # FOR NO KEY UPDATE: a plain FOR UPDATE would deadlock with the foreign key check of another
    # place being given this one as its parent at the same time.
    location = (
        await db.execute(
            select(Location).where(Location.id == location_id).with_for_update(key_share=True)
        )
    ).scalar_one_or_none()
    if location is None:
        raise NotFoundError(_NOT_FOUND_MESSAGE)
    if location.archived_at is not None:
        raise ConflictError("Restore this place before editing it.")

    type_values = [t.value for t in payload.types]
    new_values = {
        "name": payload.name,
        "alt_names": payload.alt_names,
        "types": type_values,
        "parent_id": payload.parent_id,
        "country": payload.country,
        "country_code": payload.country_code,
        "state": payload.state,
        "districts": payload.districts,
        "region": payload.region,
        "town": payload.town,
        "latitude": payload.latitude,
        "longitude": payload.longitude,
        "elevation_m": payload.elevation_m,
        "timezone": payload.timezone,
        "description": payload.description,
        "source": payload.source,
        "source_reference": payload.source_reference,
        "is_public": payload.is_public,
    }
    changed_fields = [
        field for field, value in new_values.items() if getattr(location, field) != value
    ]

    existing_links = {
        (row.related_id, row.relation)
        for row in (
            await db.execute(
                select(LocationLink).where(LocationLink.location_id == location.id)
            )
        ).scalars()
    }
    new_links = {(item.location_id, item.relation.value) for item in payload.related}
    if new_links != existing_links:
        changed_fields.append("related")

    if (
        any(field in changed_fields for field in _DUPLICATE_CHECK_FIELDS)
        and not payload.confirm_duplicate
    ):
        dupes = await find_duplicates(
            db,
            admin=admin,
            name=payload.name,
            alt_names=payload.alt_names,
            state=payload.state,
            districts=payload.districts,
            latitude=payload.latitude,
            longitude=payload.longitude,
            types=type_values,
            exclude_id=location.id,
        )
        if dupes:
            raise AppError(
                "A similar place already exists. Check it before saving.",
                status_code=409,
                code="possible_duplicate",
            )

    if "parent_id" in changed_fields:
        await _validate_parent(
            db,
            parent_id=payload.parent_id,
            self_id=location.id,
            existing_parent_id=location.parent_id,
        )
    if "related" in changed_fields:
        await _validate_related(db, related=payload.related, self_id=location.id)

    for field, value in new_values.items():
        setattr(location, field, value)

    location.search_text = _build_search_text(
        name=payload.name,
        alt_names=payload.alt_names,
        country=payload.country,
        country_code=payload.country_code,
        state=payload.state,
        districts=payload.districts,
        region=payload.region,
        town=payload.town,
    )

    if (
        location.status == LocationStatus.VERIFIED.value
        and _FACTUAL_FIELDS.intersection(changed_fields)
    ):
        location.status = LocationStatus.REVIEW.value
        location.verified_at = None
        location.verified_by_admin_id = None

    if "related" in changed_fields:
        await db.execute(delete(LocationLink).where(LocationLink.location_id == location.id))
        for item in payload.related:
            db.add(
                LocationLink(
                    location_id=location.id,
                    related_id=item.location_id,
                    relation=item.relation.value,
                )
            )

    if changed_fields:
        _record_audit(
            db,
            admin=admin,
            action="location.updated",
            location_id=location.id,
            details={"fields": sorted(changed_fields)},
        )
    await db.commit()
    await db.refresh(location)
    return await _build_detail(db, location, admin=admin)


async def verify_location(
    db: AsyncSession, location_id: uuid.UUID, *, admin: AdminUser
) -> LocationDetailResponse:
    location = (
        await db.execute(
            select(Location).where(Location.id == location_id).with_for_update(key_share=True)
        )
    ).scalar_one_or_none()
    if location is None:
        raise NotFoundError(_NOT_FOUND_MESSAGE)
    if location.archived_at is not None:
        raise ConflictError("Restore this place before verifying it.")
    if not location.source or not location.source.strip():
        raise ConflictError("Add the source before verifying this place.")

    if location.status != LocationStatus.VERIFIED.value:
        location.status = LocationStatus.VERIFIED.value
        location.verified_at = datetime.now(UTC)
        location.verified_by_admin_id = admin.id
        _record_audit(
            db,
            admin=admin,
            action="location.verified",
            location_id=location.id,
        )
        await db.commit()
        await db.refresh(location)

    return await _build_detail(db, location, admin=admin)


async def archive_location(
    db: AsyncSession, location_id: uuid.UUID, *, admin: AdminUser
) -> LocationDetailResponse:
    location = (
        await db.execute(
            select(Location).where(Location.id == location_id).with_for_update(key_share=True)
        )
    ).scalar_one_or_none()
    if location is None:
        raise NotFoundError(_NOT_FOUND_MESSAGE)

    if location.archived_at is None:
        location.archived_at = datetime.now(UTC)
        _record_audit(
            db,
            admin=admin,
            action="location.archived",
            location_id=location.id,
        )
        await db.commit()
        await db.refresh(location)

    return await _build_detail(db, location, admin=admin)


async def restore_location(
    db: AsyncSession, location_id: uuid.UUID, *, admin: AdminUser
) -> LocationDetailResponse:
    location = (
        await db.execute(
            select(Location).where(Location.id == location_id).with_for_update(key_share=True)
        )
    ).scalar_one_or_none()
    if location is None:
        raise NotFoundError(_NOT_FOUND_MESSAGE)

    if location.archived_at is not None:
        location.archived_at = None
        _record_audit(
            db,
            admin=admin,
            action="location.restored",
            location_id=location.id,
        )
        await db.commit()
        await db.refresh(location)

    return await _build_detail(db, location, admin=admin)


async def ensure_location_for_trip(
    db: AsyncSession,
    location_id: uuid.UUID | None,
    *,
    admin: AdminUser,
    current_id: uuid.UUID | None = None,
) -> None:
    if location_id is None or location_id == current_id:
        return
    stmt = select(Location.id).where(
        Location.id == location_id,
        Location.archived_at.is_(None),
    )
    vis = _visibility_clause(admin)
    if vis is not None:
        stmt = stmt.where(vis)
    found = await db.scalar(stmt)
    if found is None:
        raise ConflictError("Choose an active place from the library.")


def _collect_itinerary_location_ids(itinerary: list[dict] | None) -> set[uuid.UUID]:
    ids: set[uuid.UUID] = set()
    for day in itinerary or []:
        if not isinstance(day, dict):
            continue
        places: list[object] = [
            day.get("start"),
            day.get("end"),
            day.get("highest_point"),
            day.get("highestPoint"),
        ]
        waypoints = day.get("waypoints")
        if isinstance(waypoints, list):
            places.extend(waypoints)
        for place in places:
            if not isinstance(place, dict):
                continue
            raw_id = place.get("location_id") or place.get("locationId")
            if raw_id is None:
                continue
            try:
                ids.add(raw_id if isinstance(raw_id, uuid.UUID) else uuid.UUID(str(raw_id)))
            except ValueError:
                continue
    return ids


async def ensure_itinerary_locations_for_trip(
    db: AsyncSession,
    itinerary: list[dict] | None,
    *,
    admin: AdminUser,
    current_itinerary: list[dict] | None = None,
) -> None:
    """Validate newly linked day-place location IDs in one bulk query."""
    requested = _collect_itinerary_location_ids(itinerary)
    if not requested:
        return
    existing = _collect_itinerary_location_ids(current_itinerary)
    to_check = requested - existing
    if not to_check:
        return
    stmt = select(Location.id).where(Location.id.in_(to_check))
    vis = _visibility_clause(admin)
    if vis is not None:
        stmt = stmt.where(vis)
    found = set((await db.execute(stmt)).scalars())
    if found != to_check:
        raise NotFoundError("A linked place was not found.")
