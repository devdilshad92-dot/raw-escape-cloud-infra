import re
import secrets
import uuid
from datetime import UTC, datetime, time, timedelta
from typing import Any

from sqlalchemy import case, func, or_, select, update
from sqlalchemy import inspect as sa_inspect
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.clock import BUSINESS_TZ, today_ist
from app.core.config import get_settings
from app.core.exceptions import AppError, ConflictError, ForbiddenError, NotFoundError
from app.core.permissions import has_capability
from app.core.search import like_pattern
from app.models import (
    TRAVELLING_STATUSES,
    AdminRole,
    AdminRoleSlug,
    AdminUser,
    AuditLog,
    Batch,
    Booking,
    BookingSource,
    BookingStatus,
    BookingStatusHistory,
    Category,
    ContentVersionResourceType,
    EnquiryLead,
    LeadStatus,
    Payment,
    PaymentPurpose,
    PromoCode,
    Quotation,
    QuotationStatus,
    Review,
    SeatHold,
    SiteSettings,
    SocialGalleryItem,
    StaffCapability,
    Traveler,
    Trip,
)
from app.models.batch import end_of_day_ist, is_batch_booking_closed
from app.models.settings import with_default_sections
from app.schemas.admin_cms import (
    GROUP_DISCOUNT_PAIR_MESSAGE,
    AdminBalancePaymentRequest,
    AdminBatchCoordinatorRequest,
    AdminBatchCoordinatorResponse,
    AdminBatchCreateRequest,
    AdminBatchRepeatRequest,
    AdminBatchResponse,
    AdminBatchUpdateRequest,
    AdminBookingRosterUpdateRequest,
    AdminBookingStatusUpdateRequest,
    AdminBookingSummaryResponse,
    AdminCategoryCreateRequest,
    AdminCategoryResponse,
    AdminCategoryUpdateRequest,
    AdminCheckInUpdateRequest,
    AdminCoordinatorOption,
    AdminForestPermitUpdateRequest,
    AdminGearPaymentSummary,
    AdminOfflineBookingCreateRequest,
    AdminRecordPaymentRequest,
    AdminReviewCreateRequest,
    AdminReviewResponse,
    AdminReviewUpdateRequest,
    AdminSettingsResponse,
    AdminSettingsUpdateRequest,
    AdminSocialGalleryItemCreateRequest,
    AdminSocialGalleryItemResponse,
    AdminSocialGalleryItemUpdateRequest,
    AdminTripCreateRequest,
    AdminTripResponse,
    AdminTripUpdateRequest,
    AuditLogResponse,
    BrochurePresentationSchema,
    BrochureSectionCopySchema,
    OnlineBookingStatusResponse,
    OnlineBookingStatusUpdateRequest,
    PausesUpdateRequest,
    check_advance_below_price,
)
from app.schemas.brochure import (
    clean_hotel_details,
    clean_trip_highlights,
    resolve_brochure_cancellation_policy,
    resolve_brochure_copy,
    resolve_brochure_sections,
    resolve_handbook_copy,
)
from app.schemas.public import (
    compact_how_to_reach,
    merge_vibe_badges,
    resolve_altitude_scale,
    resolve_batch_discovery,
    resolve_cost_splitter,
    resolve_departure_hub,
    resolve_enquiry_page,
    resolve_live_weather,
    resolve_navigation,
    resolve_post_booking_addons,
    resolve_readiness_check,
    resolve_section_copy,
    resolve_trek_comparison,
    resolve_whatsapp_templates,
    stored_hero_slides,
)
from app.services.admin_team import normalize_staff_name, resolve_referring_staff
from app.services.batch_access import ensure_batch_access, is_batch_scoped
from app.services.booking import _as_utc, transition_booking_status
from app.services.cancellation_policies import policy_snapshot_for
from app.services.certificates import issue_certificates
from app.services.content_versions import (
    record_content_version,
    snapshot_settings,
    snapshot_trip,
)
from app.services.departures import ACTIVE_BOOKING_STATUSES
from app.services.leads import convert_leads_for_booking
from app.services.locations import ensure_itinerary_locations_for_trip, ensure_location_for_trip
from app.services.organizations import resolve_booking_organization
from app.services.pauses import is_paused
from app.services.public_catalog import clean_gear_items, clean_packages, clean_packing_list
from app.services.redirects import create_slug_redirect, rename_trip_references
from app.services.roster_revision import bump_roster_revision, check_roster_revision
from app.services.split_payments import has_active_split, split_active_error
from app.services.trail_details import (
    TRAIL_DETAIL_FIELDS,
    ensure_trail_details,
    missing_trail_details,
)


def _record_audit(
    db: AsyncSession,
    *,
    admin: AdminUser,
    action: str,
    resource_type: str,
    resource_id: str | None = None,
    details: dict[str, Any] | None = None,
) -> None:
    db.add(
        AuditLog(
            actor_admin_id=admin.id,
            action=action,
            resource_type=resource_type,
            resource_id=resource_id,
            details=details or {},
        )
    )


def _parse_brochure_section_copy(raw: object) -> BrochureSectionCopySchema | None:
    if isinstance(raw, dict):
        try:
            return BrochureSectionCopySchema.model_validate(raw)
        except ValueError:
            return None
    return None


def _parse_brochure_presentation(raw: object) -> BrochurePresentationSchema | None:
    if isinstance(raw, dict):
        try:
            return BrochurePresentationSchema.model_validate(raw)
        except ValueError:
            return None
    return None


def _to_settings_response(row: SiteSettings) -> AdminSettingsResponse:
    return AdminSettingsResponse(
        id=row.id,
        social_webhook_secret_set=bool(row.social_webhook_secret),
        lead_popup_enabled=row.lead_popup_enabled,
        lead_popup_delay_seconds=row.lead_popup_delay_seconds,
        lead_popup_badge=row.lead_popup_badge,
        lead_popup_title=row.lead_popup_title,
        lead_popup_subtitle=row.lead_popup_subtitle,
        lead_popup_cta_label=row.lead_popup_cta_label,
        enquiry_page=resolve_enquiry_page(row.enquiry_page),
        section_copy=resolve_section_copy(row.section_copy),
        enable_google_sheets_sync=row.enable_google_sheets_sync,
        brochure_terms_and_conditions=[
            t for t in (row.brochure_terms_and_conditions or []) if isinstance(t, str) and t
        ],
        brochure_cancellation_policy=resolve_brochure_cancellation_policy(
            row.brochure_cancellation_policy
        ),
        brochure_copy=resolve_brochure_copy(row.brochure_copy),
        handbook_copy=resolve_handbook_copy(row.handbook_copy),
        brochure_phones=[p for p in (row.brochure_phones or []) if isinstance(p, str) and p],
        brochure_email=row.brochure_email,
        brochure_website=row.brochure_website,
        brochure_watermark_opacity=row.brochure_watermark_opacity,
        featured_brochure_template=row.featured_brochure_template,
        featured_brochure_badge_label=row.featured_brochure_badge_label,
        brochure_section_enabled=row.brochure_section_enabled,
        brochure_picker_templates=(
            list(row.brochure_picker_templates)
            if isinstance(row.brochure_picker_templates, list)
            else None
        ),
        brochure_section_copy=_parse_brochure_section_copy(row.brochure_section_copy),
        brochure_presentation=_parse_brochure_presentation(row.brochure_presentation),
        google_sheets_webhook_url=row.google_sheets_webhook_url,
        site_title=row.site_title,
        tagline=row.tagline,
        logo_url=row.logo_url,
        footer_summary=row.footer_summary,
        whatsapp_url=row.whatsapp_url,
        contact_email=row.contact_email,
        contact_phone=row.contact_phone,
        social_links=row.social_links or [],
        announcement_message=row.announcement_message,
        announcement_cta_label=row.announcement_cta_label,
        announcement_cta_href=row.announcement_cta_href,
        announcement_visible=row.announcement_visible,
        hero_headline=row.hero_headline,
        hero_subheadline=row.hero_subheadline,
        hero_image_url=row.hero_image_url,
        hero_image_alt=row.hero_image_alt,
        hero_cta_label=row.hero_cta_label,
        hero_cta_href=row.hero_cta_href,
        sections_config=with_default_sections(row.sections_config),
        trust_badges=row.trust_badges or [],
        beginner_guide=row.beginner_guide,
        navigation=resolve_navigation(row.navigation),
        batch_discovery=resolve_batch_discovery(row.batch_discovery),
        trek_comparison=resolve_trek_comparison(row.trek_comparison),
        post_booking_addons=resolve_post_booking_addons(row.post_booking_addons),
        readiness_check=resolve_readiness_check(row.readiness_check),
        live_weather=resolve_live_weather(row.live_weather),
        cost_splitter=resolve_cost_splitter(row.cost_splitter),
        departure_hub=resolve_departure_hub(row.departure_hub),
        altitude_scale=resolve_altitude_scale(row.altitude_scale),
        enable_squad_referrals=row.enable_squad_referrals,
        referral_discount_inr=row.referral_discount_inr,
        whatsapp_templates=resolve_whatsapp_templates(row.whatsapp_templates),
        animation_preset=row.animation_preset,
        hero_slides=stored_hero_slides(row.hero_slides),
        hero_autoplay_ms=row.hero_autoplay_ms,
        stories_layout=row.stories_layout,
        gallery_layout=row.gallery_layout,
        social_gallery=(
            {k: v for k, v in row.social_gallery.items() if k != "moments"}
            if row.social_gallery
            else None
        ),
        updated_at=_as_utc(row.updated_at) or datetime.now(UTC),
    )


def _ensure_original_price_above(original: int | None, active: int | None, label: str) -> None:
    """PATCH-time guard: the merged reference price must still exceed the active price."""
    if original is not None and active is not None and original <= active:
        raise ConflictError(
            f"originalPriceInr must be greater than {label}. Clear or raise it first."
        )


def _to_trip_response(trip: Trip) -> AdminTripResponse:
    return AdminTripResponse(
        id=trip.id,
        slug=trip.slug,
        title=trip.title,
        location_summary=trip.location_summary,
        location_id=trip.location_id,
        duration_label=trip.duration_label,
        difficulty=trip.difficulty,
        region=trip.region,
        max_altitude_m=trip.max_altitude_m,
        show_elevation_profile=trip.show_elevation_profile,
        requires_permit=trip.requires_permit,
        latitude=trip.latitude,
        longitude=trip.longitude,
        weather_location_id=trip.weather_location_id,
        weather_location_label=trip.weather_location_label,
        trail_condition=trip.trail_condition,
        trail_status_note=trip.trail_status_note,
        vibe_badges=merge_vibe_badges(trip.vibe_badges),
        how_to_reach=compact_how_to_reach(trip.how_to_reach),
        cancellation_policy=trip.cancellation_policy,
        packages=clean_packages(trip.packages),
        gear_items=clean_gear_items(trip.gear_items),
        short_description=trip.short_description,
        description=trip.description,
        base_price_inr=trip.base_price_inr,
        original_price_inr=trip.original_price_inr,
        group_discount_min_seats=trip.group_discount_min_seats,
        group_discount_percent=trip.group_discount_percent,
        advance_amount_inr=trip.advance_amount_inr,
        group_discount_label=trip.group_discount_label,
        reporting_time_label=trip.reporting_time_label,
        malayalam_summary=trip.malayalam_summary,
        cover_image_url=trip.cover_image_url,
        cover_image_alt=trip.cover_image_alt,
        gallery_images=trip.gallery_images or [],
        itinerary=trip.itinerary or [],
        inclusions=trip.inclusions or [],
        exclusions=trip.exclusions or [],
        diet_options=list(trip.diet_options or []),
        best_seasons=list(trip.best_seasons or []),
        pickup_points=trip.pickup_points or [],
        packing_list=clean_packing_list(trip.packing_list),
        missing_trail_details=missing_trail_details(
            itinerary=trip.itinerary, latitude=trip.latitude, longitude=trip.longitude
        ),
        category_ids=[c.id for c in trip.categories],
        brochure_theme=trip.brochure_theme,
        brochure_cover_layout=trip.brochure_cover_layout,
        route_label=trip.route_label,
        brochure_tagline=trip.brochure_tagline,
        trip_highlights=clean_trip_highlights(trip.trip_highlights),
        hotel_details=clean_hotel_details(trip.hotel_details),
        brochure_sections=resolve_brochure_sections(trip.brochure_sections),
        is_featured=trip.is_featured,
        is_published=trip.is_published,
        availability_status=trip.availability_status,
        reopens_label=trip.reopens_label,
        seasonal_notice=trip.seasonal_notice,
        publish_at=_as_utc(trip.publish_at),
        unpublish_at=_as_utc(trip.unpublish_at),
        seo_title=trip.seo_title,
        seo_description=trip.seo_description,
        seo_image_url=trip.seo_image_url,
        seo_noindex=trip.seo_noindex,
        created_at=_as_utc(trip.created_at) or datetime.now(UTC),
        updated_at=_as_utc(trip.updated_at) or datetime.now(UTC),
    )


def _to_batch_response(batch: Batch) -> AdminBatchResponse:
    return AdminBatchResponse(
        id=batch.id,
        trip_id=batch.trip_id,
        batch_code=batch.batch_code,
        start_date=batch.start_date,
        end_date=batch.end_date,
        price_inr=batch.price_inr,
        original_price_inr=batch.original_price_inr,
        advance_amount_inr=batch.advance_amount_inr,
        total_seats=batch.total_seats,
        booked_seats=batch.booked_seats,
        reserved_seats=batch.reserved_seats,
        blocked_seats=batch.blocked_seats,
        blocked_seats_note=batch.blocked_seats_note,
        booking_closes_at=_as_utc(batch.booking_closes_at),
        booking_closed=is_batch_booking_closed(batch),
        seats_left=batch.seats_left,
        status=batch.status,
        is_published=batch.is_published,
        vibe_badges=merge_vibe_badges(batch.vibe_badges),
        coordinator_admin_id=batch.coordinator_admin_id,
        created_at=_as_utc(batch.created_at) or datetime.now(UTC),
        updated_at=_as_utc(batch.updated_at) or datetime.now(UTC),
    )


async def get_admin_settings(db: AsyncSession) -> AdminSettingsResponse:
    row = await db.scalar(select(SiteSettings).order_by(SiteSettings.id.asc()).limit(1))
    if row is None:
        raise NotFoundError("Site settings have not been initialized yet.")
    return _to_settings_response(row)


async def upsert_admin_settings(
    db: AsyncSession,
    payload: AdminSettingsUpdateRequest,
    *,
    admin: AdminUser,
) -> AdminSettingsResponse:
    row = await db.scalar(select(SiteSettings).order_by(SiteSettings.id.asc()).limit(1))
    data = payload.model_dump(mode="json")
    # Write-only secret: null keeps the stored value, "" clears it.
    secret = data.pop("social_webhook_secret", None)
    if secret is not None:
        data["social_webhook_secret"] = secret or None
    if row is None:
        row = SiteSettings(**data)
        db.add(row)
        await db.flush()
        action = "settings.created"
    else:
        await record_content_version(
            db,
            resource_type=ContentVersionResourceType.SETTINGS,
            resource_id=str(row.id),
            snapshot=snapshot_settings(row),
            created_by=admin.id,
        )
        for field, value in data.items():
            setattr(row, field, value)
        action = "settings.updated"

    _record_audit(
        db,
        admin=admin,
        action=action,
        resource_type="site_settings",
        resource_id=str(row.id),
        details={"site_title": row.site_title},
    )
    await db.commit()
    await db.refresh(row)
    return _to_settings_response(row)


def _to_online_booking_status(row: SiteSettings) -> OnlineBookingStatusResponse:
    settings = get_settings()
    return OnlineBookingStatusResponse(
        enabled=row.online_booking_enabled,
        message=row.online_booking_paused_message,
        razorpay_configured=bool(settings.razorpay_key_id and settings.razorpay_key_secret),
        **{name: getattr(row, name) for name in PausesUpdateRequest.model_fields},
    )


async def get_online_booking_status(db: AsyncSession) -> OnlineBookingStatusResponse:
    row = await db.scalar(select(SiteSettings).order_by(SiteSettings.id.asc()).limit(1))
    if row is None:
        raise NotFoundError("Site settings have not been initialized yet.")
    return _to_online_booking_status(row)


async def update_online_booking_status(
    db: AsyncSession,
    payload: OnlineBookingStatusUpdateRequest,
    *,
    admin: AdminUser,
) -> OnlineBookingStatusResponse:
    row = await db.scalar(select(SiteSettings).order_by(SiteSettings.id.asc()).limit(1))
    if row is None:
        raise NotFoundError("Site settings have not been initialized yet.")
    row.online_booking_enabled = payload.enabled
    row.online_booking_paused_message = payload.message
    action = (
        "settings.online_booking_resumed" if payload.enabled else "settings.online_booking_paused"
    )
    _record_audit(
        db,
        admin=admin,
        action=action,
        resource_type="site_settings",
        resource_id=str(row.id),
        details={
            "enabled": row.online_booking_enabled,
            "message": row.online_booking_paused_message,
        },
    )
    await db.commit()
    await db.refresh(row)
    return _to_online_booking_status(row)


# Points and credit settings belong to the super admin, so their pauses do too.
_SUPER_ADMIN_PAUSES = frozenset({"loyalty_paused", "travel_credit_paused"})


async def update_pauses(
    db: AsyncSession, payload: PausesUpdateRequest, *, admin: AdminUser
) -> OnlineBookingStatusResponse:
    wanted = payload.model_dump(exclude_none=True)
    if _SUPER_ADMIN_PAUSES & wanted.keys() and admin.role.slug != AdminRoleSlug.SUPER_ADMIN.value:
        raise ForbiddenError("Only a super admin can pause loyalty points or travel credit.")
    row = await db.scalar(
        select(SiteSettings).order_by(SiteSettings.id.asc()).limit(1).with_for_update()
    )
    if row is None:
        raise NotFoundError("Site settings have not been initialized yet.")
    changed = {name: value for name, value in wanted.items() if getattr(row, name) != value}
    if changed:
        for name, value in changed.items():
            setattr(row, name, value)
        _record_audit(
            db,
            admin=admin,
            action="settings.pauses_updated",
            resource_type="site_settings",
            resource_id=str(row.id),
            details=changed,
        )
        await db.commit()
        await db.refresh(row)
    return _to_online_booking_status(row)


async def list_admin_social_gallery_items(
    db: AsyncSession,
) -> list[AdminSocialGalleryItemResponse]:
    result = await db.execute(
        select(SocialGalleryItem).order_by(
            SocialGalleryItem.display_order.asc(), SocialGalleryItem.created_at.asc()
        )
    )
    return [AdminSocialGalleryItemResponse.model_validate(i) for i in result.scalars().all()]


async def create_admin_social_gallery_item(
    db: AsyncSession,
    payload: AdminSocialGalleryItemCreateRequest,
    *,
    admin: AdminUser,
) -> AdminSocialGalleryItemResponse:
    item = SocialGalleryItem(**payload.model_dump())
    db.add(item)
    await db.flush()
    _record_audit(
        db,
        admin=admin,
        action="social_gallery_item.created",
        resource_type="social_gallery_item",
        resource_id=str(item.id),
        details={"caption": item.caption},
    )
    await db.commit()
    await db.refresh(item)
    return AdminSocialGalleryItemResponse.model_validate(item)


async def update_admin_social_gallery_item(
    db: AsyncSession,
    item_id: uuid.UUID,
    payload: AdminSocialGalleryItemUpdateRequest,
    *,
    admin: AdminUser,
) -> AdminSocialGalleryItemResponse:
    item = await db.get(SocialGalleryItem, item_id)
    if item is None:
        raise NotFoundError("Social gallery item was not found.")

    changes = payload.model_dump(exclude_unset=True)
    for field, value in changes.items():
        setattr(item, field, value)

    _record_audit(
        db,
        admin=admin,
        action="social_gallery_item.updated",
        resource_type="social_gallery_item",
        resource_id=str(item.id),
        details={"fields": sorted(changes.keys())},
    )
    await db.commit()
    await db.refresh(item)
    return AdminSocialGalleryItemResponse.model_validate(item)


async def delete_admin_social_gallery_item(
    db: AsyncSession,
    item_id: uuid.UUID,
    *,
    admin: AdminUser,
) -> None:
    item = await db.get(SocialGalleryItem, item_id)
    if item is None:
        raise NotFoundError("Social gallery item was not found.")

    caption = item.caption
    await db.delete(item)
    _record_audit(
        db,
        admin=admin,
        action="social_gallery_item.deleted",
        resource_type="social_gallery_item",
        resource_id=str(item_id),
        details={"caption": caption},
    )
    await db.commit()


async def list_admin_reviews(
    db: AsyncSession, *, pending_only: bool = False
) -> list[AdminReviewResponse]:
    stmt = select(Review).order_by(Review.sort_order.asc(), Review.created_at.desc())
    if pending_only:
        stmt = stmt.where(Review.source == "CUSTOMER", Review.approved_at.is_(None))
    result = await db.execute(stmt)
    return [AdminReviewResponse.model_validate(r) for r in result.scalars().all()]


async def create_admin_review(
    db: AsyncSession,
    payload: AdminReviewCreateRequest,
    *,
    admin: AdminUser,
) -> AdminReviewResponse:
    review = Review(**payload.model_dump())
    db.add(review)
    await db.flush()
    _record_audit(
        db,
        admin=admin,
        action="review.created",
        resource_type="review",
        resource_id=str(review.id),
        details={"author_name": review.author_name, "rating": review.rating},
    )
    await db.commit()
    await db.refresh(review)
    return AdminReviewResponse.model_validate(review)


async def update_admin_review(
    db: AsyncSession,
    review_id: uuid.UUID,
    payload: AdminReviewUpdateRequest,
    *,
    admin: AdminUser,
) -> AdminReviewResponse:
    review = await db.get(Review, review_id)
    if review is None:
        raise NotFoundError("Review was not found.")

    changes = payload.model_dump(exclude_unset=True)
    for field, value in changes.items():
        setattr(review, field, value)

    # Publishing a customer story for the first time approves it.
    approving = (
        review.source == "CUSTOMER" and review.approved_at is None and review.is_active
    )
    if approving:
        review.approved_at = datetime.now(UTC)

    _record_audit(
        db,
        admin=admin,
        action="review.approved" if approving else "review.updated",
        resource_type="review",
        resource_id=str(review.id),
        details={"fields": sorted(changes.keys())},
    )
    await db.commit()
    await db.refresh(review)
    return AdminReviewResponse.model_validate(review)


async def delete_admin_review(
    db: AsyncSession,
    review_id: uuid.UUID,
    *,
    admin: AdminUser,
) -> None:
    review = await db.get(Review, review_id)
    if review is None:
        raise NotFoundError("Review was not found.")

    author_name = review.author_name
    await db.delete(review)
    _record_audit(
        db,
        admin=admin,
        action="review.deleted",
        resource_type="review",
        resource_id=str(review_id),
        details={"author_name": author_name},
    )
    await db.commit()


async def list_admin_categories(db: AsyncSession) -> list[AdminCategoryResponse]:
    result = await db.execute(
        select(Category).order_by(Category.display_order.asc(), Category.label.asc())
    )
    return [AdminCategoryResponse.model_validate(c) for c in result.scalars().all()]


async def create_admin_category(
    db: AsyncSession,
    payload: AdminCategoryCreateRequest,
    *,
    admin: AdminUser,
) -> AdminCategoryResponse:
    existing = await db.scalar(select(Category).where(Category.slug == payload.slug))
    if existing is not None:
        raise ConflictError(f"Category slug '{payload.slug}' already exists.")

    category = Category(**payload.model_dump())
    db.add(category)
    await db.flush()
    _record_audit(
        db,
        admin=admin,
        action="category.created",
        resource_type="category",
        resource_id=str(category.id),
        details={"slug": category.slug},
    )
    await db.commit()
    await db.refresh(category)
    return AdminCategoryResponse.model_validate(category)


async def update_admin_category(
    db: AsyncSession,
    category_id: uuid.UUID,
    payload: AdminCategoryUpdateRequest,
    *,
    admin: AdminUser,
) -> AdminCategoryResponse:
    category = await db.get(Category, category_id)
    if category is None:
        raise NotFoundError("Category was not found.")

    changes = payload.model_dump(exclude_unset=True)
    for field, value in changes.items():
        setattr(category, field, value)

    _record_audit(
        db,
        admin=admin,
        action="category.updated",
        resource_type="category",
        resource_id=str(category.id),
        details={"fields": sorted(changes.keys())},
    )
    await db.commit()
    await db.refresh(category)
    return AdminCategoryResponse.model_validate(category)


async def delete_admin_category(
    db: AsyncSession,
    category_id: uuid.UUID,
    *,
    admin: AdminUser,
) -> None:
    category = await db.get(Category, category_id)
    if category is None:
        raise NotFoundError("Category was not found.")

    slug = category.slug
    await db.delete(category)
    _record_audit(
        db,
        admin=admin,
        action="category.deleted",
        resource_type="category",
        resource_id=str(category_id),
        details={"slug": slug},
    )
    await db.commit()


async def _resolve_categories(
    db: AsyncSession,
    category_ids: list[uuid.UUID],
) -> list[Category]:
    if not category_ids:
        return []
    result = await db.execute(select(Category).where(Category.id.in_(category_ids)))
    found = list(result.scalars().all())
    if len(found) != len(set(category_ids)):
        raise NotFoundError("One or more specified categoryIds do not exist.")
    return found


async def list_admin_trips(db: AsyncSession) -> list[AdminTripResponse]:
    result = await db.execute(
        select(Trip).options(selectinload(Trip.categories)).order_by(Trip.title.asc())
    )
    return [_to_trip_response(t) for t in result.scalars().all()]


async def create_admin_trip(
    db: AsyncSession,
    payload: AdminTripCreateRequest,
    *,
    admin: AdminUser,
) -> AdminTripResponse:
    existing = await db.scalar(select(Trip).where(Trip.slug == payload.slug))
    if existing is not None:
        raise ConflictError(f"Trip slug '{payload.slug}' already exists.")

    categories = await _resolve_categories(db, payload.category_ids)
    await ensure_location_for_trip(db, payload.location_id, admin=admin)
    await ensure_location_for_trip(db, payload.weather_location_id, admin=admin)
    data = payload.model_dump(
        mode="json",
        exclude={
            "category_ids",
            "publish_at",
            "unpublish_at",
            "location_id",
            "weather_location_id",
        },
    )
    data["publish_at"] = payload.publish_at
    data["unpublish_at"] = payload.unpublish_at
    data["location_id"] = payload.location_id
    data["weather_location_id"] = payload.weather_location_id
    await ensure_itinerary_locations_for_trip(db, data["itinerary"], admin=admin)
    data["how_to_reach"] = compact_how_to_reach(data.get("how_to_reach"))
    # Required for every new trek, drafts included, so none can go live without them.
    ensure_trail_details(
        itinerary=data["itinerary"], latitude=payload.latitude, longitude=payload.longitude
    )
    trip = Trip(**data, categories=categories)
    db.add(trip)
    await db.flush()

    _record_audit(
        db,
        admin=admin,
        action="trip.created",
        resource_type="trip",
        resource_id=str(trip.id),
        details={"slug": trip.slug},
    )
    await db.commit()

    loaded = await db.scalar(
        select(Trip).options(selectinload(Trip.categories)).where(Trip.id == trip.id)
    )
    assert loaded is not None
    return _to_trip_response(loaded)


async def update_admin_trip(
    db: AsyncSession,
    trip_id: uuid.UUID,
    payload: AdminTripUpdateRequest,
    *,
    admin: AdminUser,
) -> AdminTripResponse:
    trip = await db.scalar(
        select(Trip).options(selectinload(Trip.categories)).where(Trip.id == trip_id)
    )
    if trip is None:
        raise NotFoundError("Trip was not found.")

    # Taken before anything below touches the trip (categories are replaced early on).
    previous = snapshot_trip(trip)
    changes = payload.model_dump(mode="json", exclude_unset=True)
    if "publish_at" in changes:
        changes["publish_at"] = payload.publish_at
    if "unpublish_at" in changes:
        changes["unpublish_at"] = payload.unpublish_at
    if "location_id" in changes:
        await ensure_location_for_trip(
            db, payload.location_id, admin=admin, current_id=trip.location_id
        )
        changes["location_id"] = payload.location_id
    if "weather_location_id" in changes:
        await ensure_location_for_trip(
            db,
            payload.weather_location_id,
            admin=admin,
            current_id=trip.weather_location_id,
        )
        changes["weather_location_id"] = payload.weather_location_id
    if "itinerary" in changes and changes["itinerary"] is not None:
        await ensure_itinerary_locations_for_trip(
            db, changes["itinerary"], admin=admin, current_itinerary=trip.itinerary
        )
    if "how_to_reach" in changes:
        changes["how_to_reach"] = compact_how_to_reach(changes["how_to_reach"])
    for flag_field in ("show_elevation_profile", "requires_permit"):
        if changes.get(flag_field, False) is None:
            changes.pop(flag_field)
    for keep_field in ("availability_status", "brochure_theme", "brochure_cover_layout"):
        if changes.get(keep_field, "") is None:
            changes.pop(keep_field)
    for list_field in (
        "packages",
        "gear_items",
        "vibe_badges",
        "diet_options",
        "best_seasons",
        "trip_highlights",
        "hotel_details",
    ):
        if list_field in changes and changes[list_field] is None:
            changes[list_field] = []
    if "latitude" in changes or "longitude" in changes:
        latitude = changes.get("latitude", trip.latitude)
        longitude = changes.get("longitude", trip.longitude)
        if (latitude is None) != (longitude is None):
            raise ConflictError("Set both latitude and longitude, or clear both.")
    will_be_published = changes.get("is_published", trip.is_published)
    if will_be_published and (not trip.is_published or TRAIL_DETAIL_FIELDS & changes.keys()):
        ensure_trail_details(
            itinerary=changes.get("itinerary", trip.itinerary),
            latitude=changes.get("latitude", trip.latitude),
            longitude=changes.get("longitude", trip.longitude),
        )
    if "category_ids" in changes:
        trip.categories = await _resolve_categories(db, payload.category_ids or [])
        changes.pop("category_ids")

    _ensure_original_price_above(
        changes.get("original_price_inr", trip.original_price_inr),
        changes.get("base_price_inr", trip.base_price_inr),
        "basePriceInr",
    )
    merged_advance = changes.get("advance_amount_inr", trip.advance_amount_inr)
    if merged_advance is not None and merged_advance >= changes.get(
        "base_price_inr", trip.base_price_inr
    ):
        raise ConflictError("advanceAmountInr must be less than basePriceInr. Lower or clear it.")
    merged_min_seats = changes.get("group_discount_min_seats", trip.group_discount_min_seats)
    merged_percent = changes.get("group_discount_percent", trip.group_discount_percent)
    if (merged_min_seats is None) != (merged_percent is None):
        raise ConflictError(GROUP_DISCOUNT_PAIR_MESSAGE)

    if "publish_at" in changes or "unpublish_at" in changes:
        merged_pub = _as_utc(changes.get("publish_at", trip.publish_at))
        merged_unpub = _as_utc(changes.get("unpublish_at", trip.unpublish_at))
        if merged_pub is not None and merged_unpub is not None and merged_unpub <= merged_pub:
            raise ConflictError("unpublishAt must be after publishAt.")

    old_slug = trip.slug
    new_slug = changes.get("slug", old_slug)
    if new_slug != old_slug:
        conflict = await db.scalar(
            select(Trip.id).where(Trip.slug == new_slug, Trip.id != trip.id)
        )
        if conflict is not None:
            raise ConflictError(f"Trip slug '{new_slug}' already exists.")

    await record_content_version(
        db,
        resource_type=ContentVersionResourceType.TRIP,
        resource_id=str(trip.id),
        snapshot=previous,
        created_by=admin.id,
    )

    for field, value in changes.items():
        setattr(trip, field, value)

    if new_slug != old_slug:
        await create_slug_redirect(
            db,
            old_path=f"/destinations/{old_slug}",
            new_path=f"/destinations/{new_slug}",
            admin_id=admin.id,
        )
        await rename_trip_references(db, old_slug=old_slug, new_slug=new_slug)

    _record_audit(
        db,
        admin=admin,
        action="trip.updated",
        resource_type="trip",
        resource_id=str(trip.id),
        details={"slug": trip.slug},
    )
    await db.commit()

    loaded = await db.scalar(
        select(Trip)
        .options(selectinload(Trip.categories))
        .where(Trip.id == trip.id)
        .execution_options(populate_existing=True)
    )
    assert loaded is not None
    return _to_trip_response(loaded)


async def delete_admin_trip(
    db: AsyncSession,
    trip_id: uuid.UUID,
    *,
    admin: AdminUser,
) -> None:
    trip = await db.get(Trip, trip_id)
    if trip is None:
        raise NotFoundError("Trip was not found.")

    has_bookings = await db.scalar(
        select(Booking.id)
        .join(Batch, Batch.id == Booking.batch_id)
        .where(Batch.trip_id == trip.id)
        .limit(1)
    )
    has_quotations = await db.scalar(
        select(Quotation.id).where(Quotation.trip_id == trip.id).limit(1)
    )
    if has_bookings is not None or has_quotations is not None:
        raise ConflictError(
            "This trip has bookings or quotations, so it cannot be deleted. Unpublish it instead."
        )

    slug = trip.slug
    # A code limited to this trip alone would otherwise become valid for every trip.
    limited_codes = (
        await db.scalars(
            select(PromoCode)
            .options(selectinload(PromoCode.trips))
            .where(PromoCode.trips.any(Trip.id == trip.id))
        )
    ).all()
    for promo in limited_codes:
        if promo.is_active and len(promo.trips) == 1:
            promo.is_active = False
            _record_audit(
                db,
                admin=admin,
                action="promo.deactivated",
                resource_type="promo_code",
                resource_id=str(promo.id),
                details={"code": promo.code, "reason": "only_trip_deleted"},
            )
    await db.delete(trip)
    _record_audit(
        db,
        admin=admin,
        action="trip.deleted",
        resource_type="trip",
        resource_id=str(trip_id),
        details={"slug": slug},
    )
    await db.commit()


async def list_admin_batches(
    db: AsyncSession,
    *,
    trip_id: uuid.UUID | None = None,
) -> list[AdminBatchResponse]:
    stmt = select(Batch).order_by(Batch.start_date.asc(), Batch.batch_code.asc())
    if trip_id is not None:
        stmt = stmt.where(Batch.trip_id == trip_id)
    result = await db.execute(stmt)
    return [_to_batch_response(b) for b in result.scalars().all()]


async def create_admin_batch(
    db: AsyncSession,
    payload: AdminBatchCreateRequest,
    *,
    admin: AdminUser,
) -> AdminBatchResponse:
    trip = await db.get(Trip, payload.trip_id)
    if trip is None:
        raise NotFoundError("Associated trip was not found.")

    dup = await db.scalar(
        select(Batch).where(
            Batch.trip_id == payload.trip_id,
            Batch.batch_code == payload.batch_code,
        )
    )
    if dup is not None:
        raise ConflictError(
            f"Batch code '{payload.batch_code}' already exists for trip '{trip.slug}'."
        )

    if payload.blocked_seats > payload.total_seats:
        raise AppError(
            f"Only {payload.total_seats} seats are free to block.",
            status_code=422,
            code="validation_error",
        )
    if payload.booking_closes_at is not None:
        closes_utc = _as_utc(payload.booking_closes_at)
        if closes_utc is not None and closes_utc > end_of_day_ist(payload.start_date):
            raise AppError(
                "Online booking cannot close after the end of the start date (IST).",
                status_code=422,
                code="validation_error",
            )

    batch = Batch(**payload.model_dump())
    if batch.status == "OPEN" and payload.blocked_seats == payload.total_seats:
        batch.status = "FULL"
    db.add(batch)
    await db.flush()
    _record_audit(
        db,
        admin=admin,
        action="batch.created",
        resource_type="batch",
        resource_id=str(batch.id),
        details={"trip_id": str(batch.trip_id), "batch_code": batch.batch_code},
    )
    await db.commit()
    await db.refresh(batch)
    return _to_batch_response(batch)


async def update_admin_batch(
    db: AsyncSession,
    batch_id: uuid.UUID,
    payload: AdminBatchUpdateRequest,
    *,
    admin: AdminUser,
) -> AdminBatchResponse:
    batch_res = await db.execute(
        select(Batch).where(Batch.id == batch_id).with_for_update()
    )
    batch = batch_res.scalar_one_or_none()
    if batch is None:
        raise NotFoundError("Batch was not found.")

    changes = payload.model_dump(exclude_unset=True)
    if "vibe_badges" in changes and changes["vibe_badges"] is None:
        changes["vibe_badges"] = []
    next_start = changes.get("start_date", batch.start_date)
    next_end = changes.get("end_date", batch.end_date)
    if next_end < next_start:
        raise ConflictError("endDate must be on or after startDate.")

    if "start_date" in changes and next_start < batch.start_date:
        new_start_utc = datetime.combine(next_start, time.min, tzinfo=BUSINESS_TZ).astimezone(
            UTC
        )
        late_hold = await db.scalar(
            select(func.count(SeatHold.id)).where(
                SeatHold.batch_id == batch.id,
                SeatHold.status == "ACTIVE",
                SeatHold.expires_at > new_start_utc,
            )
        )
        if late_hold:
            raise ConflictError(
                "A seat hold on this departure ends after the new start date. "
                "Shorten or release it first."
            )

    next_total = changes.get("total_seats", batch.total_seats)
    next_blocked = changes.get("blocked_seats", batch.blocked_seats)
    if "total_seats" in changes and next_total < batch.seats_filled:
        raise ConflictError(
            f"Cannot lower totalSeats below already allocated seats ({batch.seats_filled})."
        )
    if "blocked_seats" in changes:
        held = int(
            await db.scalar(
                select(func.coalesce(func.sum(SeatHold.seats), 0)).where(
                    SeatHold.batch_id == batch.id,
                    SeatHold.status == "ACTIVE",
                )
            )
            or 0
        )
        if next_blocked < held:
            raise ConflictError(
                f"{held} seat(s) are held for groups. Release a hold first."
            )
    if ("total_seats" in changes or "blocked_seats" in changes) and (
        batch.seats_filled + next_blocked > next_total
    ):
        free_to_block = max(0, next_total - batch.seats_filled)
        raise ConflictError(f"Only {free_to_block} seats are free to block.")

    next_closes_at = changes.get("booking_closes_at", batch.booking_closes_at)
    if next_closes_at is not None:
        closes_utc = _as_utc(next_closes_at)
        if closes_utc is not None and closes_utc > end_of_day_ist(next_start):
            raise AppError(
                "Online booking cannot close after the end of the start date (IST).",
                status_code=422,
                code="validation_error",
            )

    _ensure_original_price_above(
        changes.get("original_price_inr", batch.original_price_inr),
        changes.get("price_inr", batch.price_inr),
        "priceInr",
    )
    if not check_advance_below_price(
        changes.get("advance_amount_inr", batch.advance_amount_inr),
        changes.get("price_inr", batch.price_inr),
    ):
        raise ConflictError(
            "advanceAmountInr must stay below priceInr. Lower or clear the deposit first."
        )

    for field, value in changes.items():
        setattr(batch, field, value)

    if batch.status == "OPEN" and batch.seats_left == 0:
        batch.status = "FULL"
    elif batch.status == "FULL" and batch.seats_left > 0:
        batch.status = "OPEN"

    _record_audit(
        db,
        admin=admin,
        action="batch.updated",
        resource_type="batch",
        resource_id=str(batch.id),
        details={"fields": sorted(changes.keys())},
    )
    await db.commit()
    await db.refresh(batch)
    return _to_batch_response(batch)


async def repeat_admin_batches(
    db: AsyncSession,
    payload: AdminBatchRepeatRequest,
    *,
    admin: AdminUser,
) -> list[AdminBatchResponse]:
    """Clone a source batch across 1..26 unique future start dates atomically."""
    today = today_ist()
    if any(d <= today for d in payload.start_dates):
        raise AppError("All startDates must be future dates.", status_code=422)

    source = await db.get(Batch, payload.source_batch_id)
    if source is None:
        raise NotFoundError("Source batch was not found.")

    duration_days = (source.end_date - source.start_date).days
    sorted_dates = sorted(payload.start_dates)
    codes = [f"{payload.code_prefix}-{d.strftime('%Y%m%d')}" for d in sorted_dates]
    if any(len(code) > 60 for code in codes):
        raise AppError("Generated batch code exceeds 60 characters.", status_code=422)

    existing_codes = (
        await db.execute(
            select(Batch.batch_code).where(
                Batch.trip_id == source.trip_id,
                Batch.batch_code.in_(codes),
            )
        )
    ).scalars().all()
    if existing_codes:
        dup_list = ", ".join(sorted(existing_codes))
        raise ConflictError(f"Batch code(s) already exist for this trip: {dup_list}.")

    created: list[Batch] = []
    for start, code in zip(sorted_dates, codes, strict=True):
        batch = Batch(
            trip_id=source.trip_id,
            batch_code=code,
            start_date=start,
            end_date=start + timedelta(days=duration_days),
            price_inr=source.price_inr,
            original_price_inr=source.original_price_inr,
            advance_amount_inr=source.advance_amount_inr,
            total_seats=source.total_seats,
            booked_seats=0,
            reserved_seats=0,
            status="OPEN",
            is_published=source.is_published,
            vibe_badges=list(source.vibe_badges or []),
            coordinator_admin_id=None,
        )
        db.add(batch)
        created.append(batch)

    await db.flush()
    for batch in created:
        _record_audit(
            db,
            admin=admin,
            action="batch.created",
            resource_type="batch",
            resource_id=str(batch.id),
            details={
                "trip_id": str(batch.trip_id),
                "batch_code": batch.batch_code,
                "source_batch_id": str(source.id),
            },
        )
    await db.commit()
    for batch in created:
        await db.refresh(batch)
    return [_to_batch_response(b) for b in created]


def _to_admin_booking_summary(
    booking: Booking, *, quotation_reference: str | None = None
) -> AdminBookingSummaryResponse:
    summary = AdminBookingSummaryResponse.model_validate(booking)
    if quotation_reference is not None:
        summary.quotation_reference = quotation_reference
    if booking.status in {
        BookingStatus.CONFIRMED.value,
        BookingStatus.COMPLETED.value,
        BookingStatus.PARTIALLY_REFUNDED.value,
        BookingStatus.REFUND_PENDING.value,
        BookingStatus.REFUNDED.value,
    } or booking.booking_source != BookingSource.WEBSITE.value:
        summary.amount_paid_inr = max(0, booking.total_amount_inr - booking.balance_due_inr)
    else:
        summary.amount_paid_inr = 0
    summary.gear_payments = _gear_payment_summaries(booking)
    latest_offline = _latest_offline_payment(booking)
    if latest_offline is not None:
        summary.latest_offline_payment_id = latest_offline.id
        summary.latest_offline_payment_has_proof = bool(latest_offline.proof_object_key)
    return summary


def _latest_offline_payment(booking: Booking) -> Payment | None:
    """Most recent captured offline payment for this booking (never lazy-loads)."""
    if "payments" in sa_inspect(booking).unloaded:
        return None
    offline = [
        p
        for p in booking.payments
        if p.status == "CAPTURED" and p.provider.startswith("offline_")
    ]
    if not offline:
        return None
    return max(
        offline,
        key=lambda p: (
            _as_utc(p.captured_at or p.created_at) or datetime.min.replace(tzinfo=UTC),
            str(p.id),
        ),
    )


def _gear_payment_summaries(booking: Booking) -> list[AdminGearPaymentSummary]:
    """Captured gear payments with what is already refunded or pending.

    Only when payments and refunds were eager-loaded; never triggers a lazy load.
    """
    unloaded = sa_inspect(booking).unloaded
    if "payments" in unloaded or "refunds" in unloaded:
        return []
    out: list[AdminGearPaymentSummary] = []
    for payment in booking.payments:
        if payment.purpose != PaymentPurpose.ADDONS.value or payment.status != "CAPTURED":
            continue
        refunded = sum(
            r.amount_paise
            for r in booking.refunds
            if r.payment_id == payment.id and r.status in {"PENDING", "PROCESSED"}
        )
        out.append(
            AdminGearPaymentSummary(
                id=payment.id,
                amount_paise=payment.amount_paise,
                status=payment.status,
                refunded_paise=refunded,
                created_at=payment.created_at,
            )
        )
    return out


async def _quotation_references(
    db: AsyncSession, bookings: list[Booking]
) -> dict[uuid.UUID, str]:
    qids = {b.quotation_id for b in bookings if b.quotation_id is not None}
    if not qids:
        return {}
    rows = await db.execute(
        select(Quotation.id, Quotation.reference).where(Quotation.id.in_(qids))
    )
    return {qid: ref for qid, ref in rows}


async def _reload_booking_for_summary(db: AsyncSession, booking_id: uuid.UUID) -> Booking:
    booking = (
        await db.execute(
            select(Booking)
            .options(
                selectinload(Booking.travelers),
                selectinload(Booking.payments),
                selectinload(Booking.refunds),
            )
            .where(Booking.id == booking_id)
            .execution_options(populate_existing=True)
        )
    ).scalar_one()
    return booking


async def list_admin_bookings(
    db: AsyncSession,
    *,
    admin: AdminUser,
    trip_id: uuid.UUID | None = None,
    batch_id: uuid.UUID | None = None,
    status_filter: str | None = None,
    source: str | None = None,
    search: str | None = None,
) -> list[AdminBookingSummaryResponse]:
    stmt = (
        select(Booking)
        .options(
            selectinload(Booking.travelers),
            selectinload(Booking.payments),
            selectinload(Booking.refunds),
        )
        .order_by(Booking.created_at.desc())
    )
    if is_batch_scoped(admin):
        stmt = stmt.where(Booking.batch.has(Batch.coordinator_admin_id == admin.id))
    if trip_id is not None:
        stmt = stmt.where(Booking.batch.has(Batch.trip_id == trip_id))
    if batch_id is not None:
        stmt = stmt.where(Booking.batch_id == batch_id)
    if status_filter:
        normalized_status = status_filter.strip().upper()
        if normalized_status == "DROPPED":
            stmt = stmt.where(
                Booking.status.in_(
                    [BookingStatus.EXPIRED.value, BookingStatus.PAYMENT_FAILED.value]
                )
            )
        else:
            stmt = stmt.where(Booking.status == normalized_status)
    if source:
        normalized_source = source.strip().upper()
        if normalized_source == "WEBSITE":
            stmt = stmt.where(Booking.booking_source == BookingSource.WEBSITE.value)
        elif normalized_source == "OFFLINE":
            stmt = stmt.where(Booking.booking_source != BookingSource.WEBSITE.value)
    if search:
        pattern = like_pattern(search.strip())
        stmt = stmt.where(
            or_(
                Booking.public_reference.ilike(pattern, escape="\\"),
                Booking.lead_name.ilike(pattern, escape="\\"),
                Booking.lead_email.ilike(pattern, escape="\\"),
                Booking.lead_phone.ilike(pattern, escape="\\"),
            )
        )
    result = await db.execute(stmt)
    rows = list(result.scalars().all())
    quote_refs = await _quotation_references(db, rows)
    return [
        _to_admin_booking_summary(
            b, quotation_reference=quote_refs.get(b.quotation_id) if b.quotation_id else None
        )
        for b in rows
    ]


async def list_referral_sources(db: AsyncSession, *, limit: int = 12) -> list[str]:
    """Active staff names first (so desk referrals feed payroll), then distinct past sources
    ordered by most recent use (case-insensitive dedupe)."""
    staff_names = (
        await db.execute(
            select(AdminUser.full_name)
            .where(AdminUser.is_active.is_(True))
            .order_by(AdminUser.full_name.asc())
        )
    ).scalars()
    rows = await db.execute(
        select(Booking.lead_referral_source, func.max(Booking.created_at).label("last_used"))
        .where(Booking.lead_referral_source.is_not(None))
        .group_by(Booking.lead_referral_source)
        .order_by(func.max(Booking.created_at).desc())
        .limit(limit * 3)
    )
    seen: set[str] = set()
    sources: list[str] = []
    for name in staff_names:
        key = " ".join(name.split()).casefold()
        if key and key not in seen:
            seen.add(key)
            sources.append(" ".join(name.split()))
    past: list[str] = []
    for source, _ in rows.all():
        key = " ".join(source.split()).casefold()
        if not key or key in seen:
            continue
        seen.add(key)
        past.append(source.strip())
        if len(past) == limit:
            break
    return sources + past


_COORDINATOR_ROLES = (
    AdminRoleSlug.TREK_LEADER.value,
    AdminRoleSlug.OPERATIONS_MANAGER.value,
)


async def list_coordinator_options(db: AsyncSession) -> list[AdminCoordinatorOption]:
    rows = await db.execute(
        select(AdminUser.id, AdminUser.full_name, AdminRole.slug)
        .join(AdminRole, AdminUser.role_id == AdminRole.id)
        .where(AdminUser.is_active.is_(True), AdminRole.slug.in_(_COORDINATOR_ROLES))
        .order_by(AdminUser.full_name.asc())
    )
    return [
        AdminCoordinatorOption(id=staff_id, full_name=name, role=slug)
        for staff_id, name, slug in rows.all()
    ]


async def assign_batch_coordinator(
    db: AsyncSession,
    batch_id: uuid.UUID,
    payload: AdminBatchCoordinatorRequest,
    *,
    admin: AdminUser,
) -> AdminBatchCoordinatorResponse:
    batch = (
        await db.execute(select(Batch).where(Batch.id == batch_id).with_for_update())
    ).scalar_one_or_none()
    if batch is None:
        raise NotFoundError("Batch was not found.")

    warnings: list[str] = []
    warning_items = []
    coordinator_id = payload.coordinator_admin_id
    if coordinator_id is not None:
        from app.services.availability import get_coordinator_warnings

        coordinator = (
            await db.execute(
                select(AdminUser)
                .options(selectinload(AdminUser.role))
                .where(AdminUser.id == coordinator_id)
            )
        ).scalar_one_or_none()
        if coordinator is None or not coordinator.is_active:
            raise NotFoundError("Coordinator was not found or is suspended.")
        if coordinator.role.slug not in _COORDINATOR_ROLES:
            raise AppError(
                "Only trek leaders and operations managers can coordinate a batch.",
                status_code=422,
            )
        warning_items = await get_coordinator_warnings(
            db, batch=batch, coordinator=coordinator
        )
        warnings = [w.message for w in warning_items]

    previous = batch.coordinator_admin_id
    if previous != coordinator_id:
        from app.services.notifications import load_muted_kinds, notify

        batch.coordinator_admin_id = coordinator_id
        _record_audit(
            db,
            admin=admin,
            action="batch.coordinator_assigned",
            resource_type="batch",
            resource_id=str(batch.id),
            details={
                "from": str(previous) if previous else None,
                "to": str(coordinator_id) if coordinator_id else None,
                "overlap_warnings": len(warnings),
            },
        )
        muted_by_admin = await load_muted_kinds(db, [previous, coordinator_id])
        if previous is not None:
            notify(
                db,
                previous,
                "batch.coordinator_removed",
                f"You were removed as coordinator for {batch.batch_code}.",
                "departures",
                batch_id=batch.id,
                actor_admin_id=admin.id,
                muted_by_admin=muted_by_admin,
            )
        if coordinator_id is not None:
            notify(
                db,
                coordinator_id,
                "batch.coordinator_assigned",
                f"You were assigned as coordinator for {batch.batch_code}.",
                "departures",
                batch_id=batch.id,
                actor_admin_id=admin.id,
                muted_by_admin=muted_by_admin,
            )
        await db.commit()
        await db.refresh(batch)
    return AdminBatchCoordinatorResponse(
        batch=_to_batch_response(batch),
        warnings=warnings,
        warning_items=warning_items,
    )


_IDEMPOTENCY_KEY_RE = re.compile(r"^[A-Za-z0-9_-]+$")


def _hold_expires_utc(hold: SeatHold) -> datetime:
    expires = hold.expires_at
    return expires if expires.tzinfo is not None else expires.replace(tzinfo=UTC)


async def _create_offline_booking_core(
    db: AsyncSession,
    payload: AdminOfflineBookingCreateRequest,
    *,
    admin: AdminUser,
    idempotency_key: str | None = None,
    idempotency_is_scoped: bool = False,
) -> Booking:
    """Create a confirmed offline booking under batch row-lock without committing."""
    from app.services.booking import _generate_public_reference, ensure_squad_referral_code
    from app.services.pricing import (
        GearSelectionError,
        PackageSelectionError,
        calculate_price,
        price_gear,
        resolve_seat_pricing,
    )

    scoped_idempotency_key: str | None = None
    if idempotency_key is not None:
        if idempotency_is_scoped:
            scoped_idempotency_key = idempotency_key
        else:
            if not _IDEMPOTENCY_KEY_RE.fullmatch(idempotency_key):
                raise AppError(
                    "Idempotency-Key may only contain letters, digits, hyphens, and underscores.",
                    status_code=422,
                    code="validation_error",
                )
            scoped_idempotency_key = f"desk:{admin.id}:{idempotency_key}"
        if len(scoped_idempotency_key) > 128:
            raise AppError(
                "Idempotency-Key is too long.",
                status_code=422,
                code="validation_error",
            )

    batch_res = await db.execute(
        select(Batch).where(Batch.id == payload.batch_id).with_for_update()
    )
    batch = batch_res.scalar_one_or_none()
    if scoped_idempotency_key is not None:
        existing = (
            await db.execute(
                select(Booking)
                .options(
                    selectinload(Booking.travelers),
                    selectinload(Booking.payments),
                    selectinload(Booking.refunds),
                )
                .where(Booking.idempotency_key == scoped_idempotency_key)
            )
        ).scalar_one_or_none()
        if existing is not None:
            if (
                existing.batch_id != payload.batch_id
                or existing.seat_count != payload.seat_count
                or existing.complimentary_seats != payload.complimentary_seats
                or existing.quotation_id != payload.quotation_id
                or existing.lead_phone != payload.lead_phone
                or existing.package_id != payload.package_id
                or existing.upfront_amount_inr != payload.amount_paid_inr
                or (
                    payload.organization_id is not None
                    and existing.organization_id != payload.organization_id
                )
                or existing.coordinator_name != payload.coordinator_name
                or existing.coordinator_phone != payload.coordinator_phone
                or existing.coordinator_email != payload.coordinator_email
            ):
                raise ConflictError("This request was already used for a different booking.")
            return existing
    if batch is None:
        raise NotFoundError("Batch was not found.")
    if batch.status in {"CANCELLED", "CLOSED"}:
        raise ConflictError(f"Batch is {batch.status} and cannot accept offline bookings.")

    seat_hold: SeatHold | None = None
    if payload.seat_hold_id is not None:
        if not has_capability(
            admin, StaffCapability.MANAGE_BATCHES, {AdminRoleSlug.OPERATIONS_MANAGER}
        ):
            raise ForbiddenError("Only staff who manage batches can use a seat hold.")
        await ensure_batch_access(db, admin, batch.id, message="Batch was not found.")
        seat_hold = (
            await db.execute(
                select(SeatHold)
                .where(SeatHold.id == payload.seat_hold_id)
                .with_for_update()
                .execution_options(populate_existing=True)
            )
        ).scalar_one_or_none()
        if (
            seat_hold is None
            or seat_hold.batch_id != batch.id
            or seat_hold.status != "ACTIVE"
            or _hold_expires_utc(seat_hold) <= datetime.now(UTC)
        ):
            raise ConflictError("That seat hold is not active on this departure.")
        batch.blocked_seats = max(0, batch.blocked_seats - seat_hold.seats)
        if batch.status == "FULL" and batch.seats_left > 0:
            batch.status = "OPEN"
        seat_hold.status = "CONVERTED"
        seat_hold.closed_at = datetime.now(UTC)

    seats_left = (
        batch.total_seats - (batch.booked_seats + batch.reserved_seats + batch.blocked_seats)
    )
    overbooking = seats_left < payload.seat_count
    if overbooking:
        if not payload.allow_overbook:
            raise ConflictError(
                f"Only {max(0, seats_left)} seat(s) left on this batch. "
                "Enable allowOverbook to override."
            )
        if not has_capability(
            admin, StaffCapability.MANAGE_BATCHES, {AdminRoleSlug.OPERATIONS_MANAGER}
        ):
            raise ForbiddenError("Only staff who manage batches can overbook a departure.")
        if batch.total_seats + payload.seat_count - seats_left > 500:
            raise ConflictError("A single batch cannot exceed 500 seats.")

    trip = await db.get(Trip, batch.trip_id)
    if trip is None:
        raise NotFoundError("Trip for this batch was not found.")

    quotation: Quotation | None = None
    cleared_cancelled_ref: str | None = None
    if payload.quotation_id is not None:
        quotation = (
            await db.execute(
                select(Quotation)
                .where(Quotation.id == payload.quotation_id)
                .with_for_update()
                .execution_options(populate_existing=True)
            )
        ).scalar_one_or_none()
        if quotation is None:
            raise NotFoundError("Quotation was not found.")
        if quotation.status != QuotationStatus.ACCEPTED.value:
            raise ConflictError("Only an accepted quotation can be booked.")
        if quotation.trip_id != batch.trip_id:
            raise ConflictError("This quotation is for a different trip.")
        if quotation.batch_id is not None and quotation.batch_id != payload.batch_id:
            raise ConflictError("This quotation is for a different departure.")
        if payload.seat_count != quotation.seat_count:
            raise ConflictError(f"The accepted quotation is for {quotation.seat_count} travellers.")
        if payload.complimentary_seats != (quotation.complimentary_seats or 0):
            raise ConflictError(
                f"The accepted quotation has {quotation.complimentary_seats or 0} "
                "complimentary seats."
            )
        if (
            payload.package_id is not None
            or payload.gear
            or payload.manual_discount_inr > 0
            or payload.redeem_points > 0
        ):
            raise AppError(
                "Package, gear, manual discount, and loyalty points cannot be applied "
                "to a quoted booking.",
                status_code=422,
                code="quote_pricing_locked",
            )
        # Read first without a lock: a cancellation holds Booking then Batch, and this
        # path already holds Batch, so blocking on a live booking here could deadlock.
        existing_quote_booking = (
            await db.execute(select(Booking).where(Booking.quotation_id == quotation.id))
        ).scalar_one_or_none()
        if (
            existing_quote_booking is not None
            and existing_quote_booking.status == BookingStatus.CANCELLED.value
        ):
            # Cancelled is terminal, so nothing else locks it Booking-first; safe to lock.
            existing_quote_booking = (
                await db.execute(
                    select(Booking)
                    .where(Booking.id == existing_quote_booking.id)
                    .with_for_update()
                    .execution_options(populate_existing=True)
                )
            ).scalar_one()
        if existing_quote_booking is not None:
            if existing_quote_booking.status != BookingStatus.CANCELLED.value:
                raise ConflictError(
                    f"This quotation is already booked as "
                    f"{existing_quote_booking.public_reference}."
                )
            cleared_cancelled_ref = existing_quote_booking.public_reference
            existing_quote_booking.quotation_id = None
            await db.flush()

    explicit_lead: EnquiryLead | None = None
    if payload.enquiry_lead_id is not None:
        if is_batch_scoped(admin):
            # Trek leaders cannot see enquiries, so they must not change one by id.
            raise ForbiddenError("Ask operations to link this booking to an enquiry.")
        explicit_lead = await db.get(EnquiryLead, payload.enquiry_lead_id, populate_existing=True)
        if explicit_lead is None:
            raise NotFoundError("Enquiry lead was not found.")
    elif quotation is not None and quotation.lead_id is not None and not is_batch_scoped(admin):
        explicit_lead = await db.get(EnquiryLead, quotation.lead_id, populate_existing=True)

    from app.services.customers import get_or_create_customer_by_phone, link_customer
    from app.services.loyalty import (
        record_redeem_entry,
        validate_and_price_desk_redemption,
    )

    loyalty_customer_id: uuid.UUID | None = None
    if quotation is not None:
        if quotation.accepted_option_key and quotation.options:
            chosen = next(
                (o for o in quotation.options if o.get("key") == quotation.accepted_option_key),
                None,
            )
            if chosen is None:
                raise ConflictError("Accepted quotation option was not found; reissue it.")
            quote_items = chosen.get("items") or []
            quote_discount = int(chosen.get("discountInr") or 0)
        else:
            quote_items = quotation.items or []
            quote_discount = int(quotation.discount_inr or 0)
        subtotal_inr = sum(
            int(item["quantity"]) * int(item["unitAmountInr"]) for item in quote_items
        )
        if subtotal_inr - quote_discount != quotation.total_inr:
            raise ConflictError("Quotation totals do not reconcile; reissue it.")
        chargeable = max(1, payload.seat_count - payload.complimentary_seats)
        unit_price_inr = subtotal_inr // chargeable
        group_discount_percent: int | None = None
        group_discount_inr = 0
        total_manual_discount_inr = quote_discount
        manual_discount_reason: str | None = (
            f"Quotation {quotation.reference} rev {quotation.revision}"
        )
        gear_lines: list[dict[str, Any]] = []
        addons_total_inr = 0
        total_amount_inr = quotation.total_inr
        package = None
    else:
        try:
            seat_pricing = resolve_seat_pricing(batch, trip, payload.package_id)
            gear_pricing = price_gear(trip, payload.gear)
        except (PackageSelectionError, GearSelectionError) as exc:
            raise AppError(str(exc), status_code=422, code="validation_error") from exc

        chargeable_seats = payload.seat_count - payload.complimentary_seats
        price = calculate_price(
            trip=trip,
            unit_price_inr=seat_pricing.unit_price_inr,
            seat_count=chargeable_seats,
            group_discount_paused=await is_paused(db, "group_discounts_paused"),
        )
        max_manual_discount = max(0, price.subtotal_inr - price.group_discount_inr)
        if payload.manual_discount_inr > max_manual_discount:
            raise AppError(
                f"manualDiscountInr cannot exceed the discounted fare (₹{max_manual_discount:,}).",
                status_code=422,
                code="validation_error",
            )

        loyalty_discount_inr = 0
        if payload.redeem_points > 0:
            if is_batch_scoped(admin):
                # Leaders have no customer lookup, so they must not learn a stranger's balance here.
                raise ForbiddenError("Ask operations to use loyalty points on this booking.")
            resolved = await get_or_create_customer_by_phone(
                db,
                raw_phone=payload.lead_phone,
                full_name=payload.lead_name,
                email=payload.lead_email,
            )
            locked_customer, loyalty_discount_inr = await validate_and_price_desk_redemption(
                db,
                customer_id=resolved.id if resolved is not None else None,
                redeem_points=payload.redeem_points,
                max_discount_inr=max(0, max_manual_discount - payload.manual_discount_inr),
            )
            loyalty_customer_id = locked_customer.id

        total_manual_discount_inr = payload.manual_discount_inr + loyalty_discount_inr
        if total_manual_discount_inr > max_manual_discount:
            raise AppError(
                f"Combined discount cannot exceed the discounted fare (₹{max_manual_discount:,}).",
                status_code=422,
                code="validation_error",
            )
        manual_discount_reason = payload.manual_discount_reason
        if payload.redeem_points > 0 and loyalty_discount_inr > 0:
            loyalty_note = f"Loyalty redemption ({payload.redeem_points} pts)"
            manual_discount_reason = (
                f"{loyalty_note}; {manual_discount_reason}"[:200]
                if manual_discount_reason
                else loyalty_note
            )

        unit_price_inr = price.unit_price_inr
        subtotal_inr = price.subtotal_inr
        group_discount_percent = price.group_discount_percent
        group_discount_inr = price.group_discount_inr
        gear_lines = gear_pricing.lines
        addons_total_inr = gear_pricing.total_inr
        total_amount_inr = (
            price.subtotal_inr
            - price.group_discount_inr
            - total_manual_discount_inr
            + gear_pricing.total_inr
        )
        package = seat_pricing.package

    if payload.amount_paid_inr > total_amount_inr:
        raise AppError(
            f"amountPaidInr cannot exceed booking total (₹{total_amount_inr:,}).",
            status_code=422,
            code="validation_error",
        )

    balance_due_inr = total_amount_inr - payload.amount_paid_inr
    now = datetime.now(UTC)
    package_pickup = package.get("pickup_location") if package else None
    enquiry_lead_id = (
        explicit_lead.id
        if explicit_lead is not None
        else (quotation.lead_id if quotation is not None else None)
    )
    if payload.organization_id is not None and is_batch_scoped(admin):
        # Trek leaders cannot see organizations, so they must not link one by id.
        raise ForbiddenError("Ask operations to link this booking to an organization.")
    organization_id = await resolve_booking_organization(
        db, payload.organization_id, quotation, explicit_lead
    )

    booking = Booking(
        public_reference=_generate_public_reference(),
        batch_id=batch.id,
        idempotency_key=scoped_idempotency_key,
        enquiry_lead_id=enquiry_lead_id,
        quotation_id=quotation.id if quotation is not None else None,
        organization_id=organization_id,
        coordinator_name=payload.coordinator_name,
        coordinator_phone=payload.coordinator_phone,
        coordinator_email=payload.coordinator_email,
        status=BookingStatus.CONFIRMED.value,
        seat_count=payload.seat_count,
        complimentary_seats=payload.complimentary_seats,
        unit_price_inr=unit_price_inr,
        subtotal_inr=subtotal_inr,
        group_discount_percent=group_discount_percent,
        group_discount_inr=group_discount_inr,
        manual_discount_inr=total_manual_discount_inr,
        manual_discount_reason=manual_discount_reason,
        gear_addons=gear_lines,
        addons_total_inr=addons_total_inr,
        total_amount_inr=total_amount_inr,
        cancellation_policy_snapshot=await policy_snapshot_for(db, batch.trip_id),
        payment_option="FULL" if balance_due_inr == 0 else "ADVANCE",
        upfront_amount_inr=payload.amount_paid_inr,
        balance_due_inr=balance_due_inr,
        balance_paid_at=now if balance_due_inr == 0 else None,
        currency="INR",
        lead_name=payload.lead_name,
        lead_email=payload.lead_email,
        lead_phone=payload.lead_phone,
        pickup_point=package_pickup or payload.pickup_point,
        package_id=package["id"] if package else None,
        package_name=package["name"] if package else None,
        package_pickup_location=package_pickup,
        whatsapp_opt_in=True,
        confirmed_at=now,
        notes=payload.notes,
        booking_source=payload.booking_source,
        lead_referral_source=payload.lead_referral_source,
        referred_by_admin_id=await resolve_referring_staff(db, payload.lead_referral_source),
        offline_payment_note=payload.offline_payment_note,
        recorded_by_admin_id=admin.id,
        pass_access_token=secrets.token_urlsafe(24),
    )
    db.add(booking)
    try:
        await db.flush()
    except IntegrityError as exc:
        await db.rollback()
        err_msg = str(getattr(exc, "orig", exc)).lower()
        if "uq_bookings_quotation_id" in err_msg or "quotation_id" in err_msg:
            raise ConflictError("This quotation is already booked.") from exc
        raise
    if seat_hold is not None:
        seat_hold.converted_booking_id = booking.id
    if loyalty_customer_id is not None and payload.redeem_points > 0:
        booking.customer_id = loyalty_customer_id
        record_redeem_entry(
            db,
            customer_id=loyalty_customer_id,
            booking=booking,
            redeem_points=payload.redeem_points,
            admin_id=admin.id,
        )
    else:
        await link_customer(db, booking)
    if explicit_lead is not None:
        explicit_lead.status = LeadStatus.CONVERTED.value
        explicit_lead.updated_at = now
        if booking.customer_id is not None:
            explicit_lead.customer_id = booking.customer_id
    else:
        converted_lead_ids = await convert_leads_for_booking(
            db,
            booking.lead_phone,
            customer_id=booking.customer_id,
            trip_slug=trip.slug,
        )
        if len(converted_lead_ids) == 1 and booking.enquiry_lead_id is None:
            booking.enquiry_lead_id = converted_lead_ids[0]

    await ensure_squad_referral_code(db, booking)

    if payload.travelers:
        for idx, item in enumerate(payload.travelers):
            db.add(
                Traveler(
                    booking_id=booking.id,
                    position=idx,
                    full_name=item.full_name,
                    age=item.age,
                    dob=item.dob,
                    gender=item.gender,
                    phone=item.phone,
                    id_proof_type=item.id_proof_type,
                    id_proof_number=item.id_proof_number,
                    emergency_contact_name=item.emergency_contact_name,
                    emergency_contact_phone=item.emergency_contact_phone,
                    emergency_contact_relationship=item.emergency_contact_relationship,
                    medical_notes=item.medical_notes,
                )
            )
    else:
        db.add(
            Traveler(
                booking_id=booking.id,
                full_name=payload.lead_name,
                phone=payload.lead_phone,
            )
        )

    db.add(
        BookingStatusHistory(
            booking_id=booking.id,
            from_status=None,
            to_status=BookingStatus.CONFIRMED.value,
            reason=f"Offline booking ({payload.booking_source})",
            actor_type="admin",
            actor_id=str(admin.id),
        )
    )

    if payload.amount_paid_inr > 0:
        db.add(
            Payment(
                booking_id=booking.id,
                provider=f"offline_{payload.payment_method.lower()}",
                provider_order_id=f"offline_{uuid.uuid4().hex}",
                amount_paise=payload.amount_paid_inr * 100,
                currency="INR",
                status="CAPTURED",
                captured_at=now,
            )
        )

    if overbooking:
        old_total = batch.total_seats
        batch.total_seats = (
            batch.booked_seats + batch.reserved_seats + batch.blocked_seats + payload.seat_count
        )
        _record_audit(
            db,
            admin=admin,
            action="batch.capacity_raised",
            resource_type="batch",
            resource_id=str(batch.id),
            details={
                "from": old_total,
                "to": batch.total_seats,
                "public_reference": booking.public_reference,
            },
        )
    batch.booked_seats += payload.seat_count
    if batch.booked_seats + batch.reserved_seats + batch.blocked_seats >= batch.total_seats:
        batch.status = "FULL"

    audit_details: dict[str, Any] = {
        "public_reference": booking.public_reference,
        "source": payload.booking_source,
        "seat_count": payload.seat_count,
        "complimentary_seats": payload.complimentary_seats,
        "total_amount_inr": total_amount_inr,
        "amount_paid_inr": payload.amount_paid_inr,
        "allow_overbook": payload.allow_overbook,
    }
    if quotation is not None:
        audit_details["quotation_id"] = str(quotation.id)
        audit_details["quotation_reference"] = quotation.reference
        audit_details["quotation_revision"] = quotation.revision
        audit_details["quotation_total_inr"] = quotation.total_inr
        if cleared_cancelled_ref is not None:
            audit_details["cleared_cancelled_booking_reference"] = cleared_cancelled_ref
    if seat_hold is not None:
        audit_details["seat_hold_id"] = str(seat_hold.id)
        audit_details["seat_hold_seats"] = seat_hold.seats
    _record_audit(
        db,
        admin=admin,
        action="booking.offline_created",
        resource_type="booking",
        resource_id=str(booking.id),
        details=audit_details,
    )
    return booking


async def create_admin_offline_booking(
    db: AsyncSession,
    payload: AdminOfflineBookingCreateRequest,
    *,
    admin: AdminUser,
    idempotency_key: str | None = None,
) -> AdminBookingSummaryResponse:
    """Create a confirmed offline booking under batch row-lock (raises capacity if overbooked)."""
    booking = await _create_offline_booking_core(
        db, payload, admin=admin, idempotency_key=idempotency_key
    )
    await db.commit()
    refreshed = await _reload_booking_for_summary(db, booking.id)
    q_refs = await _quotation_references(db, [refreshed])
    return _to_admin_booking_summary(
        refreshed,
        quotation_reference=q_refs.get(refreshed.quotation_id)
        if refreshed.quotation_id
        else None,
    )


async def _confirm_unpaid_hold(db: AsyncSession, booking: Booking) -> None:
    """Staff confirmed a website hold by hand: book its seats and show what is still unpaid."""
    await db.execute(
        update(Batch)
        .where(Batch.id == booking.batch_id)
        .values(
            reserved_seats=case(
                (
                    Batch.reserved_seats >= booking.seat_count,
                    Batch.reserved_seats - booking.seat_count,
                ),
                else_=0,
            ),
            booked_seats=Batch.booked_seats + booking.seat_count,
        )
    )
    captured_paise = await db.scalar(
        select(func.coalesce(func.sum(Payment.amount_paise), 0)).where(
            Payment.booking_id == booking.id, Payment.status == "CAPTURED"
        )
    )
    paid_inr = min(int(captured_paise or 0) // 100, booking.total_amount_inr)
    booking.upfront_amount_inr = paid_inr
    booking.balance_due_inr = booking.total_amount_inr - paid_inr


async def update_admin_booking_status(
    db: AsyncSession,
    booking_id: uuid.UUID,
    payload: AdminBookingStatusUpdateRequest,
    *,
    admin: AdminUser,
) -> AdminBookingSummaryResponse:
    booking_res = await db.execute(
        select(Booking)
        .options(selectinload(Booking.status_history))
        .where(Booking.id == booking_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    booking = booking_res.scalar_one_or_none()
    if booking is None:
        raise NotFoundError("Booking was not found.")

    target = BookingStatus(payload.status)
    previous = booking.status

    if target == BookingStatus.CONFIRMED:
        from app.services.booking import ensure_squad_referral_code

        booking.confirmed_at = booking.confirmed_at or datetime.now(UTC)
        await ensure_squad_referral_code(db, booking)
        if previous in {BookingStatus.RESERVED.value, BookingStatus.PAYMENT_PENDING.value}:
            await _confirm_unpaid_hold(db, booking)

    if target == BookingStatus.COMPLETED:
        batch = await db.get(Batch, booking.batch_id)
        if batch is None or batch.end_date > today_ist():
            raise ConflictError("A booking can be marked completed only after its batch has ended.")

    if (
        target == BookingStatus.CANCELLED
        and previous in TRAVELLING_STATUSES
        and (booking.credit_applied_paise or booking.moved_in_paise)
    ):
        # Only the seat cancellation works out what happens to that money.
        raise ConflictError("This booking used travel credit. Use Cancel seats instead.")

    if target == BookingStatus.CANCELLED and await has_active_split(db, booking.id):
        raise split_active_error()

    if target == BookingStatus.CANCELLED and previous in {
        BookingStatus.RESERVED.value,
        BookingStatus.PAYMENT_PENDING.value,
    }:
        decremented_reserved = case(
            (
                Batch.reserved_seats >= booking.seat_count,
                Batch.reserved_seats - booking.seat_count,
            ),
            else_=0,
        )
        await db.execute(
            update(Batch)
            .where(Batch.id == booking.batch_id)
            .values(
                reserved_seats=decremented_reserved,
                status=case(
                    (
                        (Batch.status == "FULL")
                        & (
                            Batch.booked_seats + decremented_reserved + Batch.blocked_seats
                            < Batch.total_seats
                        ),
                        "OPEN",
                    ),
                    else_=Batch.status,
                ),
            )
        )
        booking.cancelled_at = datetime.now(UTC)
    elif target == BookingStatus.CANCELLED and previous in TRAVELLING_STATUSES:
        decremented_booked = case(
            (
                Batch.booked_seats >= booking.seat_count,
                Batch.booked_seats - booking.seat_count,
            ),
            else_=0,
        )
        await db.execute(
            update(Batch)
            .where(Batch.id == booking.batch_id)
            .values(
                booked_seats=decremented_booked,
                status=case(
                    (
                        (Batch.status == "FULL")
                        & (
                            decremented_booked + Batch.reserved_seats + Batch.blocked_seats
                            < Batch.total_seats
                        ),
                        "OPEN",
                    ),
                    else_=Batch.status,
                ),
            )
        )
        booking.cancelled_at = datetime.now(UTC)

    transition_booking_status(
        booking,
        target,
        reason=payload.reason,
        actor_type="admin",
        actor_id=str(admin.id),
    )
    if target == BookingStatus.CONFIRMED:
        from app.services.booking import ensure_squad_referral_code

        booking.confirmed_at = booking.confirmed_at or datetime.now(UTC)
        await ensure_squad_referral_code(db, booking)

    if target == BookingStatus.COMPLETED:
        from app.services.loyalty import earn_points_for_completed_booking

        await issue_certificates(db, booking)
        await earn_points_for_completed_booking(db, booking, admin_id=admin.id)
    if target == BookingStatus.CANCELLED:
        from app.services.invitations import revoke_all_pending_invitations
        from app.services.loyalty import return_redeemed_points_for_cancelled_booking

        await revoke_all_pending_invitations(db, booking.id, datetime.now(UTC))
        await return_redeemed_points_for_cancelled_booking(db, booking, admin_id=admin.id)
    _record_audit(
        db,
        admin=admin,
        action="booking.status_updated",
        resource_type="booking",
        resource_id=str(booking.id),
        details={"from": previous, "to": target.value, "reason": payload.reason},
    )
    await db.commit()
    refreshed = await _reload_booking_for_summary(db, booking.id)
    return _to_admin_booking_summary(refreshed)


async def record_admin_balance_payment(
    db: AsyncSession,
    booking_id: uuid.UUID,
    payload: AdminBalancePaymentRequest,
    *,
    admin: AdminUser,
) -> AdminBookingSummaryResponse:
    """Record that an advance booking's balance was collected outside Razorpay.

    The collection is stored as its own captured Payment row (provider `offline_<method>`)
    so finance reports keep summing payment records rather than booking totals.
    """
    booking = (
        await db.execute(
            select(Booking)
            .where(Booking.id == booking_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
    ).scalar_one_or_none()
    if booking is None:
        raise NotFoundError("Booking was not found.")
    await ensure_batch_access(db, admin, booking.batch_id)
    if await has_active_split(db, booking.id):
        raise split_active_error()
    if booking.status not in TRAVELLING_STATUSES:
        raise ConflictError("A balance can only be recorded for a confirmed booking.")
    if booking.balance_due_inr <= 0:
        raise ConflictError("This booking has no balance due.")
    if payload.amount_inr != booking.balance_due_inr:
        raise ConflictError(f"amountInr must equal the balance due (₹{booking.balance_due_inr:,}).")

    now = datetime.now(UTC)
    payment = Payment(
        booking_id=booking.id,
        provider=f"offline_{payload.method.lower()}",
        provider_order_id=f"offline_{uuid.uuid4().hex}",
        amount_paise=booking.balance_due_inr * 100,
        currency=booking.currency,
        status="CAPTURED",
        captured_at=now,
    )
    db.add(payment)
    collected = booking.balance_due_inr
    booking.balance_due_inr = 0
    booking.balance_paid_at = now
    _record_audit(
        db,
        admin=admin,
        action="booking.balance_recorded",
        resource_type="booking",
        resource_id=str(booking.id),
        details={
            "amount_inr": collected,
            "method": payload.method,
            "reference": payload.reference,
            "note": payload.note,
        },
    )
    await db.commit()
    refreshed = await _reload_booking_for_summary(db, booking.id)
    return _to_admin_booking_summary(refreshed)


async def record_admin_payment(
    db: AsyncSession,
    booking_id: uuid.UUID,
    payload: AdminRecordPaymentRequest,
    *,
    admin: AdminUser,
) -> AdminBookingSummaryResponse:
    """Record a partial or full offline payment toward a booking's pending balance."""
    booking = (
        await db.execute(
            select(Booking)
            .where(Booking.id == booking_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
    ).scalar_one_or_none()
    if booking is None:
        raise NotFoundError("Booking was not found.")
    await ensure_batch_access(db, admin, booking.batch_id)
    if await has_active_split(db, booking.id):
        raise split_active_error()
    if booking.status not in TRAVELLING_STATUSES | {BookingStatus.COMPLETED.value}:
        raise ConflictError("Payments can only be recorded for confirmed or completed bookings.")
    if booking.balance_due_inr <= 0:
        raise ConflictError("This booking has no balance due.")
    if payload.amount_inr > booking.balance_due_inr:
        raise ConflictError(
            f"amountInr cannot exceed the pending balance due (₹{booking.balance_due_inr:,})."
        )

    now = datetime.now(UTC)
    db.add(
        Payment(
            booking_id=booking.id,
            provider=f"offline_{payload.method.lower()}",
            provider_order_id=f"offline_{uuid.uuid4().hex}",
            amount_paise=payload.amount_inr * 100,
            currency=booking.currency,
            status="CAPTURED",
            captured_at=now,
        )
    )
    booking.balance_due_inr -= payload.amount_inr
    booking.recorded_by_admin_id = admin.id
    if payload.note:
        booking.offline_payment_note = payload.note
    if booking.balance_due_inr == 0:
        booking.balance_paid_at = now

    _record_audit(
        db,
        admin=admin,
        action="booking.payment_recorded",
        resource_type="booking",
        resource_id=str(booking.id),
        details={
            "amount_inr": payload.amount_inr,
            "remaining_balance_inr": booking.balance_due_inr,
            "method": payload.method,
            "reference": payload.reference,
            "note": payload.note,
        },
    )
    await db.commit()
    refreshed = await _reload_booking_for_summary(db, booking.id)
    return _to_admin_booking_summary(refreshed)


async def toggle_admin_booking_checkin(
    db: AsyncSession,
    booking_id: uuid.UUID,
    payload: AdminCheckInUpdateRequest,
    *,
    admin: AdminUser,
) -> AdminBookingSummaryResponse:
    """Toggle base-camp check-in timestamp on a booking or an individual traveler."""
    booking = (
        await db.execute(
            select(Booking)
            .options(selectinload(Booking.travelers))
            .where(Booking.id == booking_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
    ).scalar_one_or_none()
    if booking is None:
        raise NotFoundError("Booking was not found.")
    await ensure_batch_access(db, admin, booking.batch_id)
    if booking.status not in ACTIVE_BOOKING_STATUSES:
        raise ConflictError(
            "Only confirmed, completed, or partly refunded bookings can be checked in."
        )

    now = datetime.now(UTC)
    event_time = now
    if payload.occurred_at is not None:
        ts = payload.occurred_at
        ts = ts.replace(tzinfo=UTC) if ts.tzinfo is None else ts.astimezone(UTC)
        if ts > now + timedelta(minutes=5):
            raise AppError(
                "occurredAt cannot be in the future.",
                status_code=422,
                code="validation_error",
            )
        if ts < now - timedelta(hours=72):
            raise AppError(
                "occurredAt cannot be more than 72 hours old.",
                status_code=422,
                code="validation_error",
            )
        # Phone clocks often run slightly ahead; never store a future check-in.
        event_time = min(ts, now)

    if payload.traveler_id is not None:
        target = next((t for t in booking.travelers if t.id == payload.traveler_id), None)
        if target is None:
            raise NotFoundError("Traveler was not found on this booking.")
        target.checked_in_at = (target.checked_in_at or event_time) if payload.checked_in else None
        if payload.checked_in:
            target.no_show_at = None
        if len(booking.travelers) >= booking.seat_count and all(
            t.checked_in_at is not None for t in booking.travelers
        ):
            booking.checked_in_at = booking.checked_in_at or event_time
        else:
            booking.checked_in_at = None
    elif payload.checked_in:
        booking.checked_in_at = booking.checked_in_at or event_time
        for t in booking.travelers:
            t.checked_in_at = t.checked_in_at or event_time
            t.no_show_at = None
    else:
        booking.checked_in_at = None
        for t in booking.travelers:
            t.checked_in_at = None

    _record_audit(
        db,
        admin=admin,
        action="booking.checkin_updated",
        resource_type="booking",
        resource_id=str(booking.id),
        details={
            "checked_in": payload.checked_in,
            "traveler_id": str(payload.traveler_id) if payload.traveler_id else None,
        },
    )
    await db.commit()
    refreshed = await _reload_booking_for_summary(db, booking.id)
    return _to_admin_booking_summary(refreshed)


async def toggle_admin_forest_permit(
    db: AsyncSession,
    booking_id: uuid.UUID,
    payload: AdminForestPermitUpdateRequest,
    *,
    admin: AdminUser,
) -> AdminBookingSummaryResponse:
    """Toggle forest permit status on a booking or an individual traveler."""
    booking = (
        await db.execute(
            select(Booking)
            .options(selectinload(Booking.travelers))
            .where(Booking.id == booking_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
    ).scalar_one_or_none()
    if booking is None:
        raise NotFoundError("Booking was not found.")
    await ensure_batch_access(db, admin, booking.batch_id)
    # The roster save also writes permit flags, so an open roster editor must reload.
    bump_roster_revision(booking)

    if payload.traveler_id is not None:
        target = next((t for t in booking.travelers if t.id == payload.traveler_id), None)
        if target is None:
            raise NotFoundError("Traveler was not found on this booking.")
        target.forest_permit_taken = payload.forest_permit_taken
        booking.forest_permit_taken = bool(booking.travelers) and all(
            t.forest_permit_taken for t in booking.travelers
        )
    else:
        booking.forest_permit_taken = payload.forest_permit_taken
        for t in booking.travelers:
            t.forest_permit_taken = payload.forest_permit_taken

    _record_audit(
        db,
        admin=admin,
        action="booking.forest_permit_updated",
        resource_type="booking",
        resource_id=str(booking.id),
        details={
            "forest_permit_taken": payload.forest_permit_taken,
            "traveler_id": str(payload.traveler_id) if payload.traveler_id else None,
        },
    )
    await db.commit()
    refreshed = await _reload_booking_for_summary(db, booking.id)
    return _to_admin_booking_summary(refreshed)


async def update_admin_booking_roster(
    db: AsyncSession,
    booking_id: uuid.UUID,
    payload: AdminBookingRosterUpdateRequest,
    *,
    admin: AdminUser,
) -> AdminBookingSummaryResponse:
    """Update lead referral source, forest permit status, and co-traveler roster."""
    booking = (
        await db.execute(
            select(Booking)
            .options(selectinload(Booking.travelers))
            .where(Booking.id == booking_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
    ).scalar_one_or_none()
    if booking is None:
        raise NotFoundError("Booking was not found.")
    check_roster_revision(booking, payload.expected_roster_revision)
    bump_roster_revision(booking)

    prev_norm = normalize_staff_name(booking.lead_referral_source or "")
    next_norm = normalize_staff_name(payload.lead_referral_source or "")
    booking.lead_referral_source = payload.lead_referral_source
    if next_norm != prev_norm:
        booking.referred_by_admin_id = await resolve_referring_staff(
            db, payload.lead_referral_source
        )
    if payload.forest_permit_taken is not None:
        booking.forest_permit_taken = payload.forest_permit_taken

    existing_by_id = {t.id: t for t in booking.travelers}
    new_rows = sum(
        1 for item in payload.travelers if item.id is None or item.id not in existing_by_id
    )
    if new_rows > 0:
        from app.services.invitations import pending_invitation_count

        named = sum(1 for t in existing_by_id.values() if t.cancelled_at is None)
        pending = await pending_invitation_count(db, booking.id, datetime.now(UTC))
        if named + new_rows + pending > booking.seat_count:
            raise ConflictError(
                f"This booking has {booking.seat_count} seat(s): {named} named and {pending} "
                "waiting on invitation links. Revoke a link or add seats first."
            )

    next_position = max((t.position for t in booking.travelers), default=-1) + 1
    for item in payload.travelers:
        if item.id is not None and item.id in existing_by_id:
            t = existing_by_id[item.id]
            t.full_name = item.full_name
            t.phone = item.phone
            t.age = item.age
            t.dob = item.dob
            t.id_proof_type = item.id_proof_type
            t.id_proof_number = item.id_proof_number
            t.forest_permit_taken = item.forest_permit_taken
        else:
            db.add(
                Traveler(
                    booking_id=booking.id,
                    position=next_position,
                    full_name=item.full_name,
                    phone=item.phone,
                    age=item.age,
                    dob=item.dob,
                    id_proof_type=item.id_proof_type,
                    id_proof_number=item.id_proof_number,
                    forest_permit_taken=item.forest_permit_taken,
                )
            )
            next_position += 1

    _record_audit(
        db,
        admin=admin,
        action="booking.roster_updated",
        resource_type="booking",
        resource_id=str(booking.id),
        details={
            "lead_referral_source": payload.lead_referral_source,
            "traveler_count": len(payload.travelers),
        },
    )
    await db.commit()
    refreshed = await _reload_booking_for_summary(db, booking.id)
    return _to_admin_booking_summary(refreshed)


async def list_audit_logs(db: AsyncSession, *, limit: int = 100) -> list[AuditLogResponse]:
    result = await db.execute(
        select(AuditLog)
        .options(selectinload(AuditLog.actor_admin).selectinload(AdminUser.role))
        .order_by(AuditLog.created_at.desc())
        .limit(limit)
    )
    out: list[AuditLogResponse] = []
    for item in result.scalars().all():
        entry = AuditLogResponse.model_validate(item)
        if item.actor_admin is not None:
            if item.actor_admin.is_hidden:
                # Keep the real actor in the database, but never expose the hidden
                # platform admin's identity to other admins viewing the audit log.
                entry.actor_admin_id = None
                entry.actor_name = "Platform admin"
                entry.actor_role = None
            else:
                entry.actor_name = item.actor_admin.full_name
                entry.actor_role = item.actor_admin.role.slug if item.actor_admin.role else None
        out.append(entry)
    return out

