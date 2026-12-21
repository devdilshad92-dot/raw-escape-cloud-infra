"""CMS version history: snapshot previous state, prune to latest 30, and restore safely."""

import uuid
from datetime import UTC, datetime
from typing import Any

from pydantic import ValidationError
from pydantic.alias_generators import to_camel
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.exceptions import ConflictError, NotFoundError
from app.models import (
    AdminUser,
    Category,
    ContentVersion,
    ContentVersionResourceType,
    SiteSettings,
    Trip,
)
from app.schemas.cms_depth import ContentVersionDetailResponse, ContentVersionSummaryResponse
from app.schemas.public import strip_itinerary_location_ids
from app.services.trail_details import trail_fields_to_keep

MAX_VERSIONS_PER_RESOURCE = 30

# Secrets are NEVER captured in version snapshots.
_SETTINGS_SECRET_FIELDS = frozenset({"social_webhook_secret", "google_sheets_webhook_url"})
# Restoring old website text keeps today's discount, add-on prices and sync switch.
_SETTINGS_KEEP_CURRENT = (
    "enable_squad_referrals",
    "referral_discount_inr",
    "post_booking_addons",
    "enable_google_sheets_sync",
)

# Never part of a snapshot or restore: money, batches, the web address, and whether the trip
# is visible. Restoring old text must not change a price or put a hidden trip back on sale.
_TRIP_EXCLUDED_FIELDS = frozenset(
    {
        "base_price_inr",
        "original_price_inr",
        "group_discount_min_seats",
        "group_discount_percent",
        "advance_amount_inr",
        "group_discount_label",
        "online_booking_enabled",
        "online_booking_paused_message",
        "packages",
        "gear_items",
        "slug",
        "is_published",
        "availability_status",
        "publish_at",
        "unpublish_at",
    }
)

_SETTINGS_SNAPSHOT_FIELDS: tuple[str, ...] = (
    "site_title",
    "tagline",
    "logo_url",
    "footer_summary",
    "whatsapp_url",
    "contact_email",
    "contact_phone",
    "social_links",
    "announcement_message",
    "announcement_cta_label",
    "announcement_cta_href",
    "announcement_visible",
    "hero_headline",
    "hero_subheadline",
    "hero_image_url",
    "hero_image_alt",
    "hero_cta_label",
    "hero_cta_href",
    "sections_config",
    "social_gallery",
    "trust_badges",
    "beginner_guide",
    "navigation",
    "batch_discovery",
    "trek_comparison",
    "post_booking_addons",
    "readiness_check",
    "live_weather",
    "cost_splitter",
    "departure_hub",
    "altitude_scale",
    "enable_squad_referrals",
    "referral_discount_inr",
    "whatsapp_templates",
    "animation_preset",
    "hero_slides",
    "hero_autoplay_ms",
    "stories_layout",
    "gallery_layout",
    "lead_popup_enabled",
    "lead_popup_delay_seconds",
    "lead_popup_badge",
    "lead_popup_title",
    "lead_popup_subtitle",
    "lead_popup_cta_label",
    "enquiry_page",
    "section_copy",
    "enable_google_sheets_sync",
    "brochure_terms_and_conditions",
    "brochure_cancellation_policy",
    "brochure_phones",
    "brochure_email",
    "brochure_website",
    "brochure_watermark_opacity",
    "brochure_copy",
    "handbook_copy",
    "featured_brochure_template",
    "featured_brochure_badge_label",
    "brochure_section_enabled",
    "brochure_picker_templates",
    "brochure_section_copy",
    "brochure_presentation",
)

_TRIP_SNAPSHOT_FIELDS: tuple[str, ...] = (
    "title",
    "location_summary",
    "duration_label",
    "difficulty",
    "region",
    "max_altitude_m",
    "short_description",
    "description",
    "reporting_time_label",
    "malayalam_summary",
    "cover_image_url",
    "cover_image_alt",
    "gallery_images",
    "itinerary",
    "show_elevation_profile",
    "requires_permit",
    "latitude",
    "longitude",
    "trail_condition",
    "trail_status_note",
    "vibe_badges",
    "inclusions",
    "exclusions",
    "diet_options",
    "best_seasons",
    "pickup_points",
    "packing_list",
    "how_to_reach",
    "cancellation_policy",
    "brochure_theme",
    "brochure_cover_layout",
    "route_label",
    "brochure_tagline",
    "trip_highlights",
    "hotel_details",
    "brochure_sections",
    "is_featured",
    "reopens_label",
    "seasonal_notice",
    "seo_title",
    "seo_description",
    "seo_image_url",
    "seo_noindex",
)


def _json_safe(value: Any) -> Any:
    if hasattr(value, "isoformat"):
        return value.isoformat()
    return value


def snapshot_settings(row: SiteSettings) -> dict[str, Any]:
    """Capture settings state without any secret or webhook URL fields."""
    data = {
        field: _json_safe(getattr(row, field))
        for field in _SETTINGS_SNAPSHOT_FIELDS
        if field not in _SETTINGS_SECRET_FIELDS
    }
    return data


def snapshot_trip(trip: Trip) -> dict[str, Any]:
    """Capture trip content state excluding prices, batches, and online-booking switch."""
    data: dict[str, Any] = {
        field: _json_safe(getattr(trip, field))
        for field in _TRIP_SNAPSHOT_FIELDS
        if field not in _TRIP_EXCLUDED_FIELDS
    }
    if "itinerary" in data:
        data["itinerary"] = strip_itinerary_location_ids(data["itinerary"])
    data["category_ids"] = [str(c.id) for c in (trip.categories or [])]
    return data


async def record_content_version(
    db: AsyncSession,
    *,
    resource_type: ContentVersionResourceType,
    resource_id: str,
    snapshot: dict[str, Any],
    created_by: uuid.UUID | None,
    label: str | None = None,
) -> ContentVersion:
    """Insert a version row and prune older entries beyond MAX_VERSIONS_PER_RESOURCE."""
    latest = await db.scalar(
        select(ContentVersion)
        .where(
            ContentVersion.resource_type == resource_type.value,
            ContentVersion.resource_id == str(resource_id),
        )
        .order_by(ContentVersion.created_at.desc(), ContentVersion.id.desc())
        .limit(1)
    )
    if latest is not None and latest.snapshot == snapshot:
        # Saving twice without a change must not push real history out of the list.
        return latest
    version = ContentVersion(
        resource_type=resource_type.value,
        resource_id=str(resource_id),
        snapshot=snapshot,
        created_by=created_by,
        label=label,
        created_at=datetime.now(UTC),
    )
    db.add(version)
    await db.flush()

    ids_to_delete = (
        await db.execute(
            select(ContentVersion.id)
            .where(
                ContentVersion.resource_type == resource_type.value,
                ContentVersion.resource_id == str(resource_id),
            )
            .order_by(ContentVersion.created_at.desc(), ContentVersion.id.desc())
            .offset(MAX_VERSIONS_PER_RESOURCE)
        )
    ).scalars().all()
    if ids_to_delete:
        await db.execute(delete(ContentVersion).where(ContentVersion.id.in_(ids_to_delete)))
    return version


async def list_content_versions(
    db: AsyncSession,
    *,
    resource_type: str | None = None,
    resource_id: str | None = None,
    limit: int = 30,
) -> list[ContentVersionSummaryResponse]:
    stmt = (
        select(ContentVersion, AdminUser.full_name)
        .outerjoin(AdminUser, AdminUser.id == ContentVersion.created_by)
        .order_by(ContentVersion.created_at.desc(), ContentVersion.id.desc())
    )
    if resource_type:
        stmt = stmt.where(ContentVersion.resource_type == resource_type)
    if resource_id:
        stmt = stmt.where(ContentVersion.resource_id == resource_id)
    stmt = stmt.limit(max(1, min(limit, 100)))
    rows = (await db.execute(stmt)).all()
    out = []
    for version, author in rows:
        item = ContentVersionSummaryResponse.model_validate(version)
        item.created_by_name = author
        out.append(item)
    return out


async def get_content_version(
    db: AsyncSession, version_id: uuid.UUID
) -> ContentVersionDetailResponse:
    row = await db.get(ContentVersion, version_id)
    if row is None:
        raise NotFoundError("Content version was not found.")
    detail = ContentVersionDetailResponse.model_validate(row)
    if (
        row.resource_type == ContentVersionResourceType.TRIP.value
        and "itinerary" in detail.snapshot
    ):
        detail.snapshot = {
            **detail.snapshot,
            "itinerary": strip_itinerary_location_ids(detail.snapshot.get("itinerary")),
        }
    detail.changed_fields = await _changed_fields(db, row)
    return detail


async def _changed_fields(db: AsyncSession, version: ContentVersion) -> list[str]:
    """Fields a restore would change, compared with the live row in the same snapshot format."""
    if version.resource_type == ContentVersionResourceType.SETTINGS.value:
        settings = await db.scalar(select(SiteSettings).order_by(SiteSettings.id.asc()).limit(1))
        current = snapshot_settings(settings) if settings else {}
        kept: frozenset[str] = _SETTINGS_SECRET_FIELDS | set(_SETTINGS_KEEP_CURRENT)
    else:
        trip = await db.scalar(
            select(Trip)
            .options(selectinload(Trip.categories))
            .where(Trip.id == uuid.UUID(version.resource_id))
        )
        current = snapshot_trip(trip) if trip else {}
        kept = _TRIP_EXCLUDED_FIELDS
        if trip is not None:
            kept |= trail_fields_to_keep(trip, version.snapshot)

    def comparable(field: str, value: Any) -> Any:
        if field == "category_ids":
            return sorted(value or [])
        if field == "itinerary":
            return strip_itinerary_location_ids(value)
        return value

    return sorted(
        to_camel(field)
        for field, saved in version.snapshot.items()
        if field in current
        and field not in kept
        and comparable(field, saved) != comparable(field, current[field])
    )


async def restore_content_version(
    db: AsyncSession,
    version_id: uuid.UUID,
    *,
    admin: AdminUser,
) -> dict[str, Any]:
    """Restore a saved version through the normal update schema and service."""
    from app.schemas.admin_cms import AdminSettingsUpdateRequest, AdminTripUpdateRequest
    from app.services.admin_cms import update_admin_trip, upsert_admin_settings

    version = await db.get(ContentVersion, version_id)
    if version is None:
        raise NotFoundError("Content version was not found.")
    version_type = version.resource_type

    try:
        if version.resource_type == ContentVersionResourceType.SETTINGS.value:
            current = await db.scalar(
                select(SiteSettings).order_by(SiteSettings.id.asc()).limit(1)
            )
            if current is None:
                raise NotFoundError("Site settings have not been initialized yet.")
            data = {
                k: v for k, v in version.snapshot.items() if k not in _SETTINGS_SECRET_FIELDS
            }
            for field in (*_SETTINGS_KEEP_CURRENT, "google_sheets_webhook_url"):
                data[field] = getattr(current, field)
            data["social_webhook_secret"] = None  # null keeps the stored value
            updated = await upsert_admin_settings(
                db, AdminSettingsUpdateRequest.model_validate(data), admin=admin
            )
            restored_id = str(updated.id)
        else:
            kept = _TRIP_EXCLUDED_FIELDS
            live = await db.get(Trip, uuid.UUID(version.resource_id))
            if live is not None:
                kept |= trail_fields_to_keep(live, version.snapshot)
            data = {k: v for k, v in version.snapshot.items() if k not in kept}
            # A category deleted since then is left out rather than blocking the restore.
            wanted = [uuid.UUID(str(c)) for c in data.get("category_ids") or []]
            data["category_ids"] = list(
                (await db.scalars(select(Category.id).where(Category.id.in_(wanted)))).all()
            )
            trip = await update_admin_trip(
                db,
                uuid.UUID(version.resource_id),
                AdminTripUpdateRequest.model_validate(data),
                admin=admin,
            )
            restored_id = str(trip.id)
    except ValidationError as exc:
        raise ConflictError(
            "This version no longer fits today's rules, so it cannot be restored."
        ) from exc
    return {
        "resourceType": version_type,
        "resourceId": restored_id,
        "restoredVersionId": str(version_id),
    }
