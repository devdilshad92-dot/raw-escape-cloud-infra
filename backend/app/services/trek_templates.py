"""Service layer for reusable trek-form starter templates."""

import uuid
from datetime import UTC, datetime
from typing import Any, Literal

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import AppError, ConflictError, NotFoundError
from app.models import AdminUser, AuditLog, TrekTemplate, Trip
from app.schemas.brochure import resolve_brochure_sections
from app.schemas.public import clean_meals_list, clean_tag_list, merge_vibe_badges
from app.schemas.trek_template import (
    MAX_DAY_TERRAIN,
    MAX_DAY_TRANSPORT,
    MAX_TEMPLATE_DAYS,
    MAX_TEMPLATE_LIST_ITEM_LENGTH,
    MAX_TEMPLATE_LIST_ITEMS,
    MAX_TRIP_TAG_LIST,
    SECTION_KEY_TO_FIELD,
    TrekTemplateContent,
    TrekTemplateDetailResponse,
    TrekTemplateFromTripRequest,
    TrekTemplateSummaryResponse,
    TrekTemplateWriteRequest,
)
from app.services.public_catalog import clean_packing_list

_NOT_FOUND_MESSAGE = "Trek template was not found."


def _as_utc(value: datetime | None) -> datetime | None:
    if value is None:
        return None
    return value.replace(tzinfo=UTC) if value.tzinfo is None else value.astimezone(UTC)


def _record_audit(
    db: AsyncSession,
    *,
    admin: AdminUser,
    action: str,
    template_id: uuid.UUID,
    details: dict[str, Any] | None = None,
) -> None:
    db.add(
        AuditLog(
            actor_admin_id=admin.id,
            action=action,
            resource_type="trek_template",
            resource_id=str(template_id),
            details=details or {},
        )
    )


def _present_sections(content: dict[str, Any]) -> list[str]:
    return [
        camel_key
        for camel_key, snake_key in SECTION_KEY_TO_FIELD.items()
        if camel_key in content or snake_key in content
    ]


def _to_summary(row: TrekTemplate) -> TrekTemplateSummaryResponse:
    content = row.content if isinstance(row.content, dict) else {}
    itinerary = content.get("itinerary")
    day_count = len(itinerary) if isinstance(itinerary, list) else 0
    return TrekTemplateSummaryResponse(
        id=row.id,
        name=row.name,
        description=row.description,
        sections=_present_sections(content),
        day_count=day_count,
        is_archived=row.archived_at is not None,
        updated_at=_as_utc(row.updated_at) or datetime.now(UTC),
    )


def _to_detail(row: TrekTemplate) -> TrekTemplateDetailResponse:
    summary = _to_summary(row)
    return TrekTemplateDetailResponse(
        **summary.model_dump(),
        content=TrekTemplateContent.model_validate(row.content),
        created_at=_as_utc(row.created_at) or datetime.now(UTC),
    )


def _dump_content(content: TrekTemplateContent) -> dict[str, Any]:
    return content.model_dump(mode="json", by_alias=True, exclude_none=True)


async def list_trek_templates(
    db: AsyncSession,
    *,
    archived: Literal["active", "archived", "all"] = "active",
) -> list[TrekTemplateSummaryResponse]:
    stmt = select(TrekTemplate).order_by(func.lower(TrekTemplate.name).asc(), TrekTemplate.id.asc())
    if archived == "active":
        stmt = stmt.where(TrekTemplate.archived_at.is_(None))
    elif archived == "archived":
        stmt = stmt.where(TrekTemplate.archived_at.is_not(None))
    rows = list((await db.execute(stmt)).scalars())
    return [_to_summary(row) for row in rows]


async def get_trek_template(db: AsyncSession, template_id: uuid.UUID) -> TrekTemplateDetailResponse:
    row = await db.get(TrekTemplate, template_id)
    if row is None:
        raise NotFoundError(_NOT_FOUND_MESSAGE)
    return _to_detail(row)


async def create_trek_template(
    db: AsyncSession,
    payload: TrekTemplateWriteRequest,
    *,
    admin: AdminUser,
) -> TrekTemplateDetailResponse:
    dumped = _dump_content(payload.content)
    row = TrekTemplate(
        name=payload.name,
        description=payload.description,
        content=dumped,
        created_by_admin_id=admin.id,
    )
    db.add(row)
    await db.flush()
    _record_audit(
        db,
        admin=admin,
        action="trek_template.created",
        template_id=row.id,
        details={"sections": sorted(_present_sections(dumped))},
    )
    await db.commit()
    await db.refresh(row)
    return _to_detail(row)


async def update_trek_template(
    db: AsyncSession,
    template_id: uuid.UUID,
    payload: TrekTemplateWriteRequest,
    *,
    admin: AdminUser,
) -> TrekTemplateDetailResponse:
    row = await db.get(TrekTemplate, template_id)
    if row is None:
        raise NotFoundError(_NOT_FOUND_MESSAGE)
    if row.archived_at is not None:
        raise ConflictError("Restore this template before editing it.")

    dumped = _dump_content(payload.content)
    row.name = payload.name
    row.description = payload.description
    row.content = dumped
    _record_audit(
        db,
        admin=admin,
        action="trek_template.updated",
        template_id=row.id,
        details={"sections": sorted(_present_sections(dumped))},
    )
    await db.commit()
    await db.refresh(row)
    return _to_detail(row)


async def archive_trek_template(
    db: AsyncSession, template_id: uuid.UUID, *, admin: AdminUser
) -> TrekTemplateDetailResponse:
    row = await db.get(TrekTemplate, template_id)
    if row is None:
        raise NotFoundError(_NOT_FOUND_MESSAGE)
    if row.archived_at is None:
        row.archived_at = datetime.now(UTC)
        _record_audit(
            db,
            admin=admin,
            action="trek_template.archived",
            template_id=row.id,
        )
        await db.commit()
        await db.refresh(row)
    return _to_detail(row)


async def restore_trek_template(
    db: AsyncSession, template_id: uuid.UUID, *, admin: AdminUser
) -> TrekTemplateDetailResponse:
    row = await db.get(TrekTemplate, template_id)
    if row is None:
        raise NotFoundError(_NOT_FOUND_MESSAGE)
    if row.archived_at is not None:
        row.archived_at = None
        _record_audit(
            db,
            admin=admin,
            action="trek_template.restored",
            template_id=row.id,
        )
        await db.commit()
        await db.refresh(row)
    return _to_detail(row)


def _strip_trip_itinerary_for_template(raw_days: Any) -> list[dict[str, Any]]:
    days: list[dict[str, Any]] = []
    for day in raw_days or []:
        if not isinstance(day, dict):
            continue
        title = " ".join(str(day.get("title") or "").split())[:200]
        if not title:
            continue
        description = str(day.get("description") or "").strip()[:4000]
        raw_stay = day.get("stay")
        stay = " ".join(raw_stay.split())[:80] or None if isinstance(raw_stay, str) else None
        raw_notes = day.get("notes")
        notes = " ".join(raw_notes.split())[:500] or None if isinstance(raw_notes, str) else None
        meals = clean_meals_list(day.get("meals") or [])
        terrain = clean_tag_list(
            day.get("terrain") or [], max_items=MAX_DAY_TERRAIN, label="terrain"
        )
        transport = clean_tag_list(
            day.get("transport") or [], max_items=MAX_DAY_TRANSPORT, label="transport"
        )
        days.append(
            {
                "title": title,
                "description": description,
                "stay": stay,
                "meals": meals if isinstance(meals, list) else [],
                "terrain": terrain if isinstance(terrain, list) else [],
                "transport": transport if isinstance(transport, list) else [],
                "notes": notes,
            }
        )
        if len(days) >= MAX_TEMPLATE_DAYS:
            break
    return days


def _clean_text_section(raw: Any) -> list[str]:
    if not isinstance(raw, list):
        return []
    return [
        item.strip()[:MAX_TEMPLATE_LIST_ITEM_LENGTH]
        for item in raw
        if isinstance(item, str) and item.strip()
    ][:MAX_TEMPLATE_LIST_ITEMS]


def _extract_trip_content(trip: Trip, sections: list[str]) -> dict[str, Any]:
    chosen = set(sections)
    extracted: dict[str, Any] = {}

    if "durationLabel" in chosen and trip.duration_label and trip.duration_label.strip():
        extracted["durationLabel"] = trip.duration_label.strip()
    if "difficulty" in chosen and trip.difficulty and trip.difficulty.strip():
        extracted["difficulty"] = trip.difficulty.strip()
    if "itinerary" in chosen:
        days = _strip_trip_itinerary_for_template(trip.itinerary)
        if days:
            extracted["itinerary"] = days
    if "inclusions" in chosen:
        inclusions = _clean_text_section(trip.inclusions)
        if inclusions:
            extracted["inclusions"] = inclusions
    if "exclusions" in chosen:
        exclusions = _clean_text_section(trip.exclusions)
        if exclusions:
            extracted["exclusions"] = exclusions
    if "packingList" in chosen:
        packing = clean_packing_list(trip.packing_list)
        if packing:
            extracted["packingList"] = packing
    if "dietOptions" in chosen:
        diet = clean_tag_list(
            trip.diet_options or [], max_items=MAX_TRIP_TAG_LIST, label="dietOptions"
        )
        if isinstance(diet, list) and diet:
            extracted["dietOptions"] = diet
    if "bestSeasons" in chosen:
        seasons = clean_tag_list(
            trip.best_seasons or [], max_items=MAX_TRIP_TAG_LIST, label="bestSeasons"
        )
        if isinstance(seasons, list) and seasons:
            extracted["bestSeasons"] = seasons
    if "vibeBadges" in chosen:
        vibes = merge_vibe_badges(trip.vibe_badges)
        if vibes:
            extracted["vibeBadges"] = vibes
    if "brochureSections" in chosen and trip.brochure_sections is not None:
        extracted["brochureSections"] = resolve_brochure_sections(
            trip.brochure_sections
        ).model_dump(by_alias=True)

    return extracted


async def create_trek_template_from_trip(
    db: AsyncSession,
    trip_id: uuid.UUID,
    payload: TrekTemplateFromTripRequest,
    *,
    admin: AdminUser,
) -> TrekTemplateDetailResponse:
    trip = await db.get(Trip, trip_id)
    if trip is None:
        raise NotFoundError("Trip was not found.")

    extracted = _extract_trip_content(trip, list(payload.sections))
    if not extracted:
        raise AppError(
            "None of the chosen sections has content to save.",
            status_code=422,
        )

    validated = TrekTemplateContent.model_validate(extracted)
    dumped = _dump_content(validated)
    row = TrekTemplate(
        name=payload.name,
        description=payload.description,
        content=dumped,
        created_by_admin_id=admin.id,
    )
    db.add(row)
    await db.flush()
    _record_audit(
        db,
        admin=admin,
        action="trek_template.created",
        template_id=row.id,
        details={
            "source_trip_id": str(trip.id),
            "sections": sorted(_present_sections(dumped)),
        },
    )
    await db.commit()
    await db.refresh(row)
    return _to_detail(row)
