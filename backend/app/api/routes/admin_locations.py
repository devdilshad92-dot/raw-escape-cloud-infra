"""Admin endpoints for the reusable location library."""

import uuid
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps.auth import require_roles
from app.core.database import get_db
from app.models import AdminRoleSlug, AdminUser, LocationStatus, LocationType
from app.schemas.location import (
    LocationDetailResponse,
    LocationDuplicate,
    LocationFacetsResponse,
    LocationListResponse,
    LocationUsageResponse,
    LocationWriteRequest,
)
from app.services.locations import (
    archive_location,
    create_location,
    find_duplicates,
    get_location,
    list_locations,
    location_facets,
    location_usage,
    restore_location,
    update_location,
    verify_location,
)

admin_locations_router = APIRouter(prefix="/admin", tags=["admin-locations"])

_SUPER_ADMIN_GUARD = require_roles(AdminRoleSlug.SUPER_ADMIN)
_OPS_GUARD = require_roles(AdminRoleSlug.OPERATIONS_MANAGER)
_READ_GUARD = require_roles(AdminRoleSlug.OPERATIONS_MANAGER, AdminRoleSlug.CONTENT_MANAGER)

Db = Annotated[AsyncSession, Depends(get_db)]
SuperAdmin = Annotated[AdminUser, Depends(_SUPER_ADMIN_GUARD)]
OpsAdmin = Annotated[AdminUser, Depends(_OPS_GUARD)]
ReadAdmin = Annotated[AdminUser, Depends(_READ_GUARD)]


@admin_locations_router.get("/locations", response_model=LocationListResponse)
async def admin_list_locations(
    db: Db,
    admin: ReadAdmin,
    search: Annotated[str | None, Query(max_length=150)] = None,
    country: Annotated[str | None, Query(max_length=80)] = None,
    state: Annotated[str | None, Query(max_length=80)] = None,
    district: Annotated[str | None, Query(max_length=80)] = None,
    types: Annotated[list[LocationType] | None, Query(alias="type")] = None,
    location_status: Annotated[LocationStatus | None, Query(alias="status")] = None,
    archived: Literal["active", "archived", "all"] = "active",
    related_to: Annotated[uuid.UUID | None, Query(alias="relatedTo")] = None,
    ids: Annotated[list[uuid.UUID] | None, Query(max_length=50)] = None,
    page: Annotated[int, Query(ge=1)] = 1,
    page_size: Annotated[int, Query(alias="pageSize", ge=1, le=100)] = 25,
) -> LocationListResponse:
    return await list_locations(
        db,
        admin=admin,
        search=search,
        country=country,
        state=state,
        district=district,
        types=types,
        status=location_status,
        archived=archived,
        related_to=related_to,
        ids=ids,
        page=page,
        page_size=page_size,
    )


@admin_locations_router.get("/locations/facets", response_model=LocationFacetsResponse)
async def admin_location_facets(
    db: Db,
    admin: ReadAdmin,
    country: Annotated[str | None, Query(max_length=80)] = None,
    state: Annotated[str | None, Query(max_length=80)] = None,
) -> LocationFacetsResponse:
    return await location_facets(db, admin=admin, country=country, state=state)


@admin_locations_router.get("/locations/duplicates", response_model=list[LocationDuplicate])
async def admin_location_duplicates(
    db: Db,
    admin: OpsAdmin,
    name: Annotated[str | None, Query(max_length=150)] = None,
    state: Annotated[str | None, Query(max_length=80)] = None,
    districts: Annotated[list[str] | None, Query(alias="district")] = None,
    latitude: Annotated[float | None, Query(ge=-90, le=90)] = None,
    longitude: Annotated[float | None, Query(ge=-180, le=180)] = None,
    exclude_id: Annotated[uuid.UUID | None, Query(alias="excludeId")] = None,
) -> list[LocationDuplicate]:
    return await find_duplicates(
        db,
        admin=admin,
        name=name,
        state=state,
        districts=districts,
        latitude=latitude,
        longitude=longitude,
        exclude_id=exclude_id,
    )


@admin_locations_router.post(
    "/locations",
    response_model=LocationDetailResponse,
    status_code=status.HTTP_201_CREATED,
)
async def admin_create_location(
    payload: LocationWriteRequest, db: Db, admin: OpsAdmin
) -> LocationDetailResponse:
    return await create_location(db, payload, admin=admin)


@admin_locations_router.get("/locations/{location_id}", response_model=LocationDetailResponse)
async def admin_get_location(
    location_id: uuid.UUID, db: Db, admin: ReadAdmin
) -> LocationDetailResponse:
    return await get_location(db, location_id, admin=admin)


@admin_locations_router.put("/locations/{location_id}", response_model=LocationDetailResponse)
async def admin_update_location(
    location_id: uuid.UUID, payload: LocationWriteRequest, db: Db, admin: OpsAdmin
) -> LocationDetailResponse:
    return await update_location(db, location_id, payload, admin=admin)


@admin_locations_router.get("/locations/{location_id}/usage", response_model=LocationUsageResponse)
async def admin_location_usage(
    location_id: uuid.UUID, db: Db, admin: OpsAdmin
) -> LocationUsageResponse:
    return await location_usage(db, location_id, admin=admin)


@admin_locations_router.post(
    "/locations/{location_id}/verify", response_model=LocationDetailResponse
)
async def admin_verify_location(
    location_id: uuid.UUID, db: Db, admin: SuperAdmin
) -> LocationDetailResponse:
    return await verify_location(db, location_id, admin=admin)


@admin_locations_router.post(
    "/locations/{location_id}/archive", response_model=LocationDetailResponse
)
async def admin_archive_location(
    location_id: uuid.UUID, db: Db, admin: OpsAdmin
) -> LocationDetailResponse:
    return await archive_location(db, location_id, admin=admin)


@admin_locations_router.post(
    "/locations/{location_id}/restore", response_model=LocationDetailResponse
)
async def admin_restore_location(
    location_id: uuid.UUID, db: Db, admin: OpsAdmin
) -> LocationDetailResponse:
    return await restore_location(db, location_id, admin=admin)
