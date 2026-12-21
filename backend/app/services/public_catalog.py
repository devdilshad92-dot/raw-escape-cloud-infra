from datetime import date
from typing import Any

from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.clock import today_ist
from app.core.exceptions import NotFoundError
from app.core.search import like_pattern
from app.models import Batch, Category, Review, SiteSettings, SocialGalleryItem, Trip
from app.models.batch import is_batch_booking_closed
from app.models.settings import with_default_sections
from app.models.trip import TripAvailability, open_for_booking, publicly_listed
from app.schemas.public import (
    MAX_DATE_PILLS,
    AnnouncementBannerSchema,
    BatchAvailabilitySchema,
    BatchDatePillSchema,
    BeginnerGuideSchema,
    CategoryDetailSchema,
    CategoryFilterSchema,
    GearItemSchema,
    HeroContentSchema,
    HeroSlideSchema,
    LandingPageResponse,
    LandingSectionConfigSchema,
    ReviewSchema,
    SiteSettingsSchema,
    SocialGalleryConfigSchema,
    SocialLinkSchema,
    SocialMomentSchema,
    TripBatchCardSchema,
    TripDetailSchema,
    TripPackageSchema,
    TripSummarySchema,
    compact_how_to_reach,
    group_flat_packing_items,
    merge_vibe_badges,
    resolve_altitude_scale,
    resolve_batch_discovery,
    resolve_brochure_presentation,
    resolve_brochure_section_copy,
    resolve_cost_splitter,
    resolve_departure_hub,
    resolve_enquiry_page,
    resolve_live_weather,
    resolve_navigation,
    resolve_post_booking_addons,
    resolve_readiness_check,
    resolve_section_copy,
    resolve_trek_comparison,
    stored_hero_slides,
    strip_itinerary_location_ids,
)
from app.services.faqs import list_public_faqs
from app.services.pauses import is_paused


def format_inr(amount: int) -> str:
    """Format an integer INR amount using standard Indian comma grouping (e.g. ₹2,599)."""
    digits = str(abs(amount))
    if len(digits) <= 3:
        formatted = digits
    else:
        last_three = digits[-3:]
        rest = digits[:-3]
        groups: list[str] = []
        while len(rest) > 2:
            groups.append(rest[-2:])
            rest = rest[:-2]
        if rest:
            groups.append(rest)
        formatted = ",".join(reversed(groups)) + "," + last_three
    prefix = "-₹" if amount < 0 else "₹"
    return f"{prefix}{formatted}"


def format_paise(amount_paise: int) -> str:
    """Format paise as rupees with Indian grouping, showing decimals only when needed."""
    rupees, rest = divmod(abs(amount_paise), 100)
    text = format_inr(rupees) + (f".{rest:02d}" if rest else "")
    return f"-{text}" if amount_paise < 0 else text


async def _fetch_settings_row(db: AsyncSession) -> SiteSettings:
    result = await db.execute(select(SiteSettings).order_by(SiteSettings.id.asc()).limit(1))
    settings = result.scalar_one_or_none()
    if settings is None:
        raise NotFoundError("Site settings have not been configured in PostgreSQL yet.")
    return settings


def _map_site_settings(row: SiteSettings) -> SiteSettingsSchema:
    links = [SocialLinkSchema.model_validate(item) for item in (row.social_links or [])]
    return SiteSettingsSchema(
        site_title=row.site_title,
        tagline=row.tagline,
        logo_url=row.logo_url,
        footer_summary=row.footer_summary,
        whatsapp_url=row.whatsapp_url,
        social_links=links,
        trust_badges=[badge for badge in (row.trust_badges or []) if isinstance(badge, str)],
        navigation=resolve_navigation(row.navigation),
        trek_comparison=resolve_trek_comparison(row.trek_comparison),
        post_booking_addons=resolve_post_booking_addons(row.post_booking_addons),
        readiness_check=resolve_readiness_check(row.readiness_check),
        live_weather=resolve_live_weather(row.live_weather),
        cost_splitter=resolve_cost_splitter(row.cost_splitter),
        departure_hub=resolve_departure_hub(row.departure_hub),
        altitude_scale=resolve_altitude_scale(row.altitude_scale),
        enable_squad_referrals=row.enable_squad_referrals and not row.squad_referrals_paused,
        referral_discount_inr=row.referral_discount_inr,
        animation_preset=row.animation_preset,
        lead_popup_enabled=row.lead_popup_enabled,
        lead_popup_delay_seconds=row.lead_popup_delay_seconds,
        lead_popup_badge=row.lead_popup_badge,
        lead_popup_title=row.lead_popup_title,
        lead_popup_subtitle=row.lead_popup_subtitle,
        lead_popup_cta_label=row.lead_popup_cta_label,
        enquiry_page=resolve_enquiry_page(row.enquiry_page),
        section_copy=resolve_section_copy(row.section_copy),
        stories_layout=row.stories_layout,
        gallery_layout=row.gallery_layout,
        featured_brochure_template=row.featured_brochure_template,
        featured_brochure_badge_label=row.featured_brochure_badge_label,
        brochure_section_enabled=row.brochure_section_enabled,
        brochure_picker_templates=(
            list(row.brochure_picker_templates)
            if isinstance(row.brochure_picker_templates, list)
            else None
        ),
        brochure_section_copy=resolve_brochure_section_copy(row.brochure_section_copy),
        brochure_presentation=resolve_brochure_presentation(row.brochure_presentation),
        homepage_sections=[
            item["key"]
            for item in sorted(
                with_default_sections(row.sections_config), key=lambda i: int(i.get("order", 0))
            )
            if item.get("visible")
        ],
        online_booking_enabled=row.online_booking_enabled,
        online_booking_paused_message=row.online_booking_paused_message,
        online_payments_enabled=not row.online_payments_paused,
        promo_codes_enabled=not row.promo_codes_paused,
    )


def _reference_price(original: int | None, active: int) -> int | None:
    """Expose a struck-through reference price only when it is a real discount."""
    if original is None or original <= active:
        return None
    return original


def _format_optional_inr(amount: int | None) -> str | None:
    return format_inr(amount) if amount is not None else None


def _reference_price_fields(original: int | None, active: int) -> dict[str, Any]:
    reference = _reference_price(original, active)
    return {
        "original_price_inr": reference,
        "original_price_formatted": _format_optional_inr(reference),
    }


def _map_batch_card(
    batch: Batch, date_pills: list[BatchDatePillSchema] | None = None
) -> TripBatchCardSchema:
    trip = batch.trip
    category_slugs = [cat.slug for cat in trip.categories if cat.is_active]
    return TripBatchCardSchema(
        id=str(batch.id),
        trip_slug=trip.slug,
        batch_code=batch.batch_code,
        title=trip.title,
        location_summary=trip.location_summary,
        duration_label=trip.duration_label,
        price_formatted=format_inr(batch.price_inr),
        original_price_formatted=_format_optional_inr(
            _reference_price(batch.original_price_inr, batch.price_inr)
        ),
        seats_left=batch.seats_left,
        seats_filled=batch.public_seats_filled,
        total_seats=batch.total_seats,
        booking_closed=is_batch_booking_closed(batch),
        image_url=trip.cover_image_url,
        image_alt=trip.cover_image_alt,
        category_slugs=category_slugs,
        start_date=batch.start_date,
        end_date=batch.end_date,
        difficulty=trip.difficulty,
        region=trip.region,
        max_altitude_m=trip.max_altitude_m,
        date_pills=date_pills or [],
        vibe_badges=merge_vibe_badges(batch.vibe_badges, trip.vibe_badges),
    )


def _date_pills_by_trip(batches: list[Batch]) -> dict[Any, list[BatchDatePillSchema]]:
    """Each trip's first departures among `batches` (already in date order)."""
    pills: dict[Any, list[BatchDatePillSchema]] = {}
    for batch in batches:
        trip_pills = pills.setdefault(batch.trip_id, [])
        if len(trip_pills) < MAX_DATE_PILLS:
            trip_pills.append(
                BatchDatePillSchema(
                    id=str(batch.id),
                    start_date=batch.start_date,
                    end_date=batch.end_date,
                    seats_left=batch.seats_left,
                    booking_closed=is_batch_booking_closed(batch),
                )
            )
    return pills


def clean_packing_list(raw: Any) -> list[dict[str, Any]]:
    """Keep only well-formed packing groups from stored JSON (never fail a page on bad data).

    Legacy flat lists of strings are shown under the default "Essentials" group.
    """
    groups: list[dict[str, Any]] = []
    raw = group_flat_packing_items(list(raw)) if isinstance(raw, list) else []
    for group in raw:
        if not isinstance(group, dict):
            continue
        category = str(group.get("category") or "").strip()[:60]
        items = [
            item.strip()[:120]
            for item in (group.get("items") or [])
            if isinstance(item, str) and item.strip()
        ][:40]
        if category and items:
            groups.append({"category": category, "items": items})
    return groups


def _clean_identified(raw: Any, schema: type[TripPackageSchema | GearItemSchema]) -> list[dict]:
    """Keep only valid, uniquely-identified rows from stored JSON (never fail a page)."""
    rows: list[dict[str, Any]] = []
    seen: set[str] = set()
    for item in raw or []:
        try:
            row = schema.model_validate(item)
        except (TypeError, ValueError):
            continue
        if row.id in seen:
            continue
        seen.add(row.id)
        rows.append(row.model_dump())
    return rows


def clean_packages(raw: Any) -> list[dict[str, Any]]:
    """Valid trip packages from stored JSON."""
    return _clean_identified(raw, TripPackageSchema)


def clean_gear_items(raw: Any) -> list[dict[str, Any]]:
    """Valid gear rate-card rows from stored JSON."""
    return _clean_identified(raw, GearItemSchema)


def find_package(raw: Any, package_id: str) -> dict[str, Any] | None:
    """The valid stored package with this id, if any."""
    return next((p for p in clean_packages(raw) if p["id"] == package_id), None)


def _map_batch_availability(batch: Batch) -> BatchAvailabilitySchema:
    return BatchAvailabilitySchema(
        id=str(batch.id),
        trip_id=str(batch.trip_id),
        batch_code=batch.batch_code,
        start_date=batch.start_date,
        end_date=batch.end_date,
        price_inr=batch.price_inr,
        price_formatted=format_inr(batch.price_inr),
        **_reference_price_fields(batch.original_price_inr, batch.price_inr),
        advance_amount_inr=batch.advance_amount_inr,
        total_seats=batch.total_seats,
        # Held-back seats count as taken, so the numbers never reveal them.
        booked_seats=batch.public_seats_filled - batch.reserved_seats,
        reserved_seats=batch.reserved_seats,
        seats_filled=batch.public_seats_filled,
        seats_left=batch.seats_left,
        booking_closed=is_batch_booking_closed(batch),
        status=batch.status,
        vibe_badges=merge_vibe_badges(batch.vibe_badges),
    )


async def get_public_settings(db: AsyncSession) -> SiteSettingsSchema:
    """Return CMS-managed public site settings."""
    row = await _fetch_settings_row(db)
    return _map_site_settings(row)


async def list_public_categories(db: AsyncSession) -> list[CategoryDetailSchema]:
    """Return active trip discovery categories ordered by display_order."""
    result = await db.execute(
        select(Category)
        .where(Category.is_active.is_(True))
        .order_by(Category.display_order.asc(), Category.label.asc())
    )
    categories = result.scalars().all()
    return [
        CategoryDetailSchema(
            id=str(cat.id),
            slug=cat.slug,
            label=cat.label,
            description=cat.description,
            display_order=cat.display_order,
        )
        for cat in categories
    ]


async def _upcoming_batch_rows(
    db: AsyncSession,
    *,
    trip_slug: str | None = None,
    category_slug: str | None = None,
) -> list[Batch]:
    today = today_ist()
    stmt = (
        select(Batch)
        .join(Batch.trip)
        .options(selectinload(Batch.trip).selectinload(Trip.categories))
        .where(
            Batch.is_published.is_(True),
            open_for_booking(),
            Batch.status.in_(["OPEN", "FULL"]),
            # Departed batches are never offered as bookable departures.
            Batch.start_date >= today,
        )
        .order_by(Batch.start_date.asc(), Batch.batch_code.asc())
    )

    if trip_slug:
        stmt = stmt.where(Trip.slug == trip_slug)
    if category_slug:
        stmt = stmt.where(Trip.categories.any(Category.slug == category_slug))

    result = await db.execute(stmt)
    return list(result.scalars().unique().all())


def _map_batch_cards(batches: list[Batch]) -> list[TripBatchCardSchema]:
    pills = _date_pills_by_trip(batches)
    return [_map_batch_card(batch, pills.get(batch.trip_id)) for batch in batches]


async def list_upcoming_batches(
    db: AsyncSession,
    *,
    trip_slug: str | None = None,
    category_slug: str | None = None,
) -> list[TripBatchCardSchema]:
    """Return upcoming published batches for published trips."""
    rows = await _upcoming_batch_rows(db, trip_slug=trip_slug, category_slug=category_slug)
    return _map_batch_cards(rows)


async def list_public_social_moments(db: AsyncSession) -> list[SocialMomentSchema]:
    """Return active social gallery photos in admin-defined display order."""
    result = await db.execute(
        select(SocialGalleryItem)
        .where(SocialGalleryItem.is_active.is_(True))
        .order_by(SocialGalleryItem.display_order.asc(), SocialGalleryItem.created_at.asc())
    )
    return [
        SocialMomentSchema(
            id=str(item.id),
            caption=item.caption,
            image_url=item.image_url,
            image_alt=item.image_alt,
            post_url=item.post_url,
        )
        for item in result.scalars().all()
    ]


async def list_public_reviews(db: AsyncSession) -> list[ReviewSchema]:
    """Return active traveller reviews in admin-defined order."""
    result = await db.execute(
        select(Review)
        .where(Review.is_active.is_(True))
        .order_by(Review.sort_order.asc(), Review.created_at.desc())
    )
    return [
        ReviewSchema(
            id=str(review.id),
            author_name=review.author_name,
            trip_title=review.trip_title,
            rating=review.rating,
            comment=review.comment,
            is_verified=review.is_verified,
        )
        for review in result.scalars().all()
    ]


async def get_landing_page_data(db: AsyncSession) -> LandingPageResponse:
    """Assemble the full CMS-driven payload expected by `/frontend` LandingPage."""
    settings_row = await _fetch_settings_row(db)
    categories = await list_public_categories(db)
    batch_rows = await _upcoming_batch_rows(db)
    upcoming_batches = _map_batch_cards(batch_rows)
    batches_updated_at = max((b.updated_at for b in batch_rows if b.updated_at), default=None)

    announcement = None
    if settings_row.announcement_message:
        announcement = AnnouncementBannerSchema(
            id=f"announcement-{settings_row.id}",
            message=settings_row.announcement_message,
            cta_label=settings_row.announcement_cta_label or "View",
            cta_href=settings_row.announcement_cta_href or "#upcoming-treks-heading",
            is_visible=settings_row.announcement_visible,
        )

    hero = None
    if settings_row.hero_headline and settings_row.hero_image_url:
        hero = HeroContentSchema(
            headline=settings_row.hero_headline,
            subheadline=settings_row.hero_subheadline or "",
            image_url=settings_row.hero_image_url,
            image_alt=settings_row.hero_image_alt or settings_row.site_title,
            cta_label=settings_row.hero_cta_label or "View Live Batches",
            cta_href=settings_row.hero_cta_href or "#upcoming-treks-heading",
        )

    hero_slides = stored_hero_slides(settings_row.hero_slides)
    if not hero_slides and hero is not None:
        # No carousel configured: the single CMS hero becomes the only slide.
        hero_slides = [
            HeroSlideSchema(
                id="hero",
                image_url=hero.image_url,
                image_alt=hero.image_alt,
                headline=hero.headline,
                subheadline=hero.subheadline,
                primary_cta_label=hero.cta_label,
                primary_cta_href=hero.cta_href,
            )
        ]

    # Section copy comes from site settings; photos come from `social_gallery_items`.
    # Any legacy `moments` key left in the settings JSON is ignored.
    social_gallery = None
    if settings_row.social_gallery:
        header = {k: v for k, v in settings_row.social_gallery.items() if k != "moments"}
        social_gallery = SocialGalleryConfigSchema.model_validate(
            {**header, "moments": await list_public_social_moments(db)}
        )

    sections = [
        LandingSectionConfigSchema.model_validate(item)
        for item in with_default_sections(settings_row.sections_config)
    ]

    return LandingPageResponse(
        site_settings=_map_site_settings(settings_row),
        announcement=announcement,
        hero=hero,
        hero_slides=hero_slides,
        hero_autoplay_ms=settings_row.hero_autoplay_ms if len(hero_slides) > 1 else 0,
        categories=[CategoryFilterSchema(id=c.id, slug=c.slug, label=c.label) for c in categories],
        upcoming_batches=upcoming_batches,
        batch_discovery=resolve_batch_discovery(settings_row.batch_discovery),
        batches_updated_at=batches_updated_at,
        social_gallery=social_gallery,
        reviews=await list_public_reviews(db),
        beginner_guide=(
            BeginnerGuideSchema.model_validate(settings_row.beginner_guide)
            if settings_row.beginner_guide
            else None
        ),
        faqs=await list_public_faqs(db),
        sections=sections,
    )


def _availability_fields(trip: Trip) -> dict[str, Any]:
    return {
        "availability_status": trip.availability_status,
        "reopens_label": trip.reopens_label,
        "seasonal_notice": trip.seasonal_notice,
    }


def _is_bookable_batch(trip: Trip, batch: Batch, today: date) -> bool:
    """A batch shown with seats: published, open or full, not yet departed, on an ACTIVE trip."""
    return (
        trip.availability_status == TripAvailability.ACTIVE.value
        and batch.is_published
        and batch.status in {"OPEN", "FULL"}
        and batch.start_date >= today
    )


async def list_public_trips(
    db: AsyncSession,
    *,
    category_slug: str | None = None,
    difficulty: str | None = None,
    search: str | None = None,
    min_price: int | None = None,
    max_price: int | None = None,
) -> list[TripSummarySchema]:
    """Return published trips filtered by optional discovery criteria."""
    today = today_ist()
    stmt = (
        select(Trip)
        .options(selectinload(Trip.categories), selectinload(Trip.batches))
        .where(publicly_listed())
        .order_by(Trip.is_featured.desc(), Trip.title.asc())
    )

    if category_slug:
        stmt = stmt.where(Trip.categories.any(Category.slug == category_slug))
    if difficulty:
        stmt = stmt.where(func.lower(Trip.difficulty) == difficulty.strip().lower())
    if search:
        pattern = like_pattern(search.strip())
        stmt = stmt.where(
            or_(
                Trip.title.ilike(pattern, escape="\\"),
                Trip.location_summary.ilike(pattern, escape="\\"),
                Trip.short_description.ilike(pattern, escape="\\"),
            )
        )
    if min_price is not None:
        stmt = stmt.where(Trip.base_price_inr >= min_price)
    if max_price is not None:
        stmt = stmt.where(Trip.base_price_inr <= max_price)

    result = await db.execute(stmt)
    trips = result.scalars().unique().all()

    group_paused = await is_paused(db, "group_discounts_paused")
    summaries: list[TripSummarySchema] = []
    for trip in trips:
        active_batches = sorted(
            [b for b in trip.batches if _is_bookable_batch(trip, b, today)],
            key=lambda b: b.start_date,
        )
        summaries.append(
            TripSummarySchema(
                id=str(trip.id),
                slug=trip.slug,
                title=trip.title,
                location_summary=trip.location_summary,
                duration_label=trip.duration_label,
                difficulty=trip.difficulty,
                region=trip.region,
                short_description=trip.short_description,
                base_price_inr=trip.base_price_inr,
                price_formatted=format_inr(trip.base_price_inr),
                **_reference_price_fields(trip.original_price_inr, trip.base_price_inr),
                advance_amount_inr=trip.advance_amount_inr,
                group_discount_label=None if group_paused else trip.group_discount_label,
                cover_image_url=trip.cover_image_url,
                cover_image_alt=trip.cover_image_alt,
                is_featured=trip.is_featured,
                categories=[
                    CategoryFilterSchema(id=str(c.id), slug=c.slug, label=c.label)
                    for c in trip.categories
                    if c.is_active
                ],
                upcoming_batches_count=len(active_batches),
                next_batch_date=active_batches[0].start_date if active_batches else None,
                max_altitude_m=trip.max_altitude_m,
                vibe_badges=merge_vibe_badges(trip.vibe_badges),
                **_availability_fields(trip),
            )
        )
    return summaries


async def get_public_trip_by_slug(db: AsyncSession, slug: str) -> TripDetailSchema:
    """Return full trip detail, itinerary, inclusions/exclusions, and upcoming batches."""
    today = today_ist()
    result = await db.execute(
        select(Trip)
        .options(selectinload(Trip.categories), selectinload(Trip.batches))
        .where(Trip.slug == slug, publicly_listed())
    )
    trip = result.scalar_one_or_none()
    if trip is None:
        raise NotFoundError(f"Trip '{slug}' was not found.")

    group_paused = await is_paused(db, "group_discounts_paused")
    active_batches = sorted(
        [b for b in trip.batches if _is_bookable_batch(trip, b, today)],
        key=lambda b: b.start_date,
    )

    return TripDetailSchema(
        id=str(trip.id),
        slug=trip.slug,
        title=trip.title,
        location_summary=trip.location_summary,
        duration_label=trip.duration_label,
        difficulty=trip.difficulty,
        region=trip.region,
        short_description=trip.short_description,
        description=trip.description,
        max_altitude_m=trip.max_altitude_m,
        vibe_badges=merge_vibe_badges(trip.vibe_badges),
        **_availability_fields(trip),
        group_discount_min_seats=None if group_paused else trip.group_discount_min_seats,
        group_discount_percent=None if group_paused else trip.group_discount_percent,
        base_price_inr=trip.base_price_inr,
        price_formatted=format_inr(trip.base_price_inr),
        **_reference_price_fields(trip.original_price_inr, trip.base_price_inr),
        advance_amount_inr=trip.advance_amount_inr,
        group_discount_label=None if group_paused else trip.group_discount_label,
        cover_image_url=trip.cover_image_url,
        cover_image_alt=trip.cover_image_alt,
        is_featured=trip.is_featured,
        categories=[
            CategoryFilterSchema(id=str(c.id), slug=c.slug, label=c.label)
            for c in trip.categories
            if c.is_active
        ],
        upcoming_batches_count=len(active_batches),
        next_batch_date=active_batches[0].start_date if active_batches else None,
        gallery_images=trip.gallery_images or [],
        itinerary=strip_itinerary_location_ids(trip.itinerary),
        show_elevation_profile=trip.show_elevation_profile,
        trail_condition=trip.trail_condition,
        trail_status_note=trip.trail_status_note,
        has_weather_location=trip.latitude is not None and trip.longitude is not None,
        inclusions=trip.inclusions or [],
        exclusions=trip.exclusions or [],
        diet_options=list(trip.diet_options or []),
        best_seasons=list(trip.best_seasons or []),
        pickup_points=trip.pickup_points or [],
        reporting_time_label=trip.reporting_time_label,
        malayalam_summary=trip.malayalam_summary,
        packing_list=clean_packing_list(trip.packing_list),
        how_to_reach=compact_how_to_reach(trip.how_to_reach),
        cancellation_policy=trip.cancellation_policy,
        packages=clean_packages(trip.packages),
        gear_items=clean_gear_items(trip.gear_items),
        seo_title=trip.seo_title,
        seo_description=trip.seo_description,
        seo_image_url=trip.seo_image_url,
        seo_noindex=trip.seo_noindex,
        batches=[_map_batch_availability(b) for b in active_batches],
    )
