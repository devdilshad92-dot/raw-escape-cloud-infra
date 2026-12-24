"""Load live catalog data and produce brochure HTML or PDF output."""

import asyncio
import re
import uuid
from datetime import date
from typing import Any
from weakref import WeakValueDictionary

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload
from starlette.concurrency import run_in_threadpool

from app.core.clock import today_ist
from app.core.config import get_settings
from app.core.exceptions import NotFoundError
from app.core.rate_limit import brochure_rate_limiter
from app.models import MediaAsset, Review, SiteSettings, Trip
from app.models.trip import open_for_booking, publicly_listed
from app.schemas.brochure import (
    AdminBrochureRequest,
    BrochureCheckResponse,
    BrochureExportProfile,
    BrochureTemplate,
)
from app.schemas.quotation_document import SIMPLE_DESIGN, QuotationDocument
from app.services.brochure.context import BrochureImages, absolute_image_url, build_brochure_context
from app.services.brochure.photos import PhotoDetail
from app.services.brochure.quality import assess_photos, check_brochure
from app.services.brochure.quotation import quotation_view
from app.services.brochure.renderer import (
    cached_pdf,
    html_to_pdf,
    pdf_cache_key,
    render_brochure_html,
    render_handbook_html,
    render_quotation_html,
)

_render_slots: asyncio.Semaphore | None = None
# One lock per document being rendered; entries vanish when nobody holds them.
_document_locks: WeakValueDictionary[str, asyncio.Lock] = WeakValueDictionary()


def _slots() -> asyncio.Semaphore:
    """Cap simultaneous WeasyPrint renders so PDF requests cannot starve the API workers."""
    global _render_slots
    if _render_slots is None:
        _render_slots = asyncio.Semaphore(get_settings().brochure_max_concurrent_renders)
    return _render_slots


def check_brochure_rate_limit(client_key: str) -> None:
    """Throttle PDF renders per client (IP for public requests, admin id for the studio)."""
    settings = get_settings()
    brochure_rate_limiter.check(
        f"brochure:{client_key}",
        settings.brochure_rate_limit_max_attempts,
        settings.brochure_rate_limit_window_seconds,
    )


async def _to_pdf(html: str, profile: BrochureExportProfile = "standard") -> bytes:
    """Render once per document: identical requests wait for the first and reuse its file."""
    if (ready := cached_pdf(html, profile)) is not None:
        return ready
    lock = _document_locks.setdefault(pdf_cache_key(html, profile), asyncio.Lock())
    async with lock:
        if (ready := cached_pdf(html, profile)) is not None:
            return ready
        async with _slots():
            return await run_in_threadpool(html_to_pdf, html, profile)


async def _load_sources(db: AsyncSession) -> tuple[SiteSettings | None, list[Review]]:
    settings_row = (
        await db.execute(select(SiteSettings).order_by(SiteSettings.id.asc()).limit(1))
    ).scalar_one_or_none()
    reviews = list(
        (
            await db.execute(
                select(Review)
                .where(Review.is_active.is_(True))
                .order_by(Review.sort_order.asc(), Review.created_at.desc())
            )
        )
        .scalars()
        .all()
    )
    return settings_row, reviews


def _has_customization(options: AdminBrochureRequest) -> bool:
    return any(
        value is not None and value != []
        for value in (
            options.prepared_for,
            options.custom_price_inr,
            options.custom_batch_dates,
            options.group_size,
            options.price_tiers,
            options.custom_note,
            options.quote_valid_until,
        )
    )


async def _trip_visibility(db: AsyncSession, trip_id: uuid.UUID) -> tuple[bool, bool]:
    """(page is public, open for booking), decided by the same rules as the public catalog."""
    row = (
        await db.execute(select(publicly_listed(), open_for_booking()).where(Trip.id == trip_id))
    ).one()
    return bool(row[0]), bool(row[1])


async def _prepare_brochure_context(
    db: AsyncSession,
    trip: Trip,
    options: AdminBrochureRequest,
    *,
    is_custom_quote: bool,
    quotation: QuotationDocument | None = None,
    quotation_state: dict[str, str | None] | None = None,
) -> tuple[dict[str, Any], BrochureImages, date]:
    settings_row, reviews = await _load_sources(db)
    page_is_public, booking_open = await _trip_visibility(db, trip.id)
    today = today_ist()
    site_url = get_settings().public_site_url
    context, images = build_brochure_context(
        trip=trip,
        batches=list(trip.batches),
        settings_row=settings_row,
        reviews=reviews,
        options=options,
        site_url=site_url,
        today=today,
        is_custom_quote=is_custom_quote,
        page_is_public=page_is_public,
        booking_open=booking_open,
        photo_details=await _lookup_photo_details(db, trip, options, site_url),
        quotation=quotation,
        quotation_state=quotation_state,
    )
    return context, images, today


async def _lookup_photo_details(
    db: AsyncSession, trip: Trip, options: AdminBrochureRequest, site_url: str
) -> dict[str, PhotoDetail]:
    """Size and focal point of this trip's photos, for those that are in the media library."""
    rows_of = (trip.gallery_images, "url"), (trip.hotel_details, "image_url")
    urls = {
        options.cover_image_url or trip.cover_image_url,
        *(
            row.get(key)
            for rows, key in rows_of
            for row in (rows or [])
            if isinstance(row, dict) and isinstance(row.get(key), str)
        ),
    } - {None, ""}
    if not urls:
        return {}
    # The library may hold the full address of a photo the trip saved as a site path.
    wanted = urls | {absolute_image_url(url, site_url) for url in urls} - {None}
    details: dict[str, PhotoDetail] = {}
    for asset in (await db.scalars(select(MediaAsset).where(MediaAsset.url.in_(wanted)))).all():
        absolute = absolute_image_url(asset.url, site_url)
        if absolute:
            details[absolute] = PhotoDetail(asset.width, asset.height, asset.focal_x, asset.focal_y)
    return details


async def _render_html(
    db: AsyncSession,
    trip: Trip,
    options: AdminBrochureRequest,
    *,
    for_pdf: bool,
    is_custom_quote: bool,
) -> str:
    context, images, _today = await _prepare_brochure_context(
        db,
        trip,
        options,
        is_custom_quote=is_custom_quote,
    )
    # Image prefetching performs blocking network I/O, so render in a worker thread.
    return await run_in_threadpool(render_brochure_html, context, images, for_pdf=for_pdf)


async def quotation_pdf(
    db: AsyncSession,
    trip_id: uuid.UUID,
    document: QuotationDocument,
    *,
    state_mark: str | None = None,
    state_label: str | None = None,
) -> bytes:
    """Print a saved quotation as the plain sheet or in its brochure design."""
    state = {"state_mark": state_mark, "state_label": state_label}
    if document.design == SIMPLE_DESIGN:
        html = await run_in_threadpool(render_quotation_html, quotation_view(document, **state))
        return await _to_pdf(html)

    trip = await _admin_trip(db, trip_id)
    options = AdminBrochureRequest(
        template=document.design,  # type: ignore[arg-type]
        prepared_for=document.customer_name[:120],
        quote_valid_until=document.valid_until,
    )
    context, images, _today = await _prepare_brochure_context(
        db, trip, options, is_custom_quote=True, quotation=document, quotation_state=state
    )
    html = await run_in_threadpool(render_brochure_html, context, images, for_pdf=True)
    return await _to_pdf(html)


async def handbook_pdf(db: AsyncSession, trip: Trip, handbook: dict[str, Any]) -> bytes:
    """Print a travel handbook. `handbook` is the booking's part, see services/handbooks.py."""
    options = AdminBrochureRequest(
        template="signature_editorial",
        cover_layout="FULL_BLEED",
        show_itinerary=True,
        show_hotels=True,
        show_packing_list=True,
        show_pickup_points=True,
    )
    context, images, _today = await _prepare_brochure_context(
        db, trip, options, is_custom_quote=False
    )
    images.gallery.clear()
    html = await run_in_threadpool(
        render_handbook_html, {**context, "handbook": handbook}, images
    )
    return await _to_pdf(html)


async def _published_trip(db: AsyncSession, slug: str) -> Trip:
    trip = (
        await db.execute(
            select(Trip)
            .options(selectinload(Trip.batches))
            .where(Trip.slug == slug, publicly_listed())
        )
    ).scalar_one_or_none()
    if trip is None:
        raise NotFoundError(f"Trip '{slug}' was not found.")
    return trip


async def _admin_trip(db: AsyncSession, trip_id: uuid.UUID) -> Trip:
    trip = (
        await db.execute(select(Trip).options(selectinload(Trip.batches)).where(Trip.id == trip_id))
    ).scalar_one_or_none()
    if trip is None:
        raise NotFoundError("Trip not found.")
    return trip


async def _admin_trip_by_slug(db: AsyncSession, slug: str) -> Trip:
    trip = (
        await db.execute(select(Trip).options(selectinload(Trip.batches)).where(Trip.slug == slug))
    ).scalar_one_or_none()
    if trip is None:
        raise NotFoundError("Trip not found.")
    return trip


async def public_brochure_with_trip_id(
    db: AsyncSession, slug: str, template: BrochureTemplate | None = None
) -> tuple[bytes, str, uuid.UUID]:
    """Return (pdf, filename, trip_id) for a published trip using live catalog data only.

    Without `template`, the trip's saved brochure theme, cover layout and sections apply.
    """
    trip = await _published_trip(db, slug)
    settings_row = (
        await db.execute(select(SiteSettings).order_by(SiteSettings.id.asc()).limit(1))
    ).scalar_one_or_none()
    if settings_row is not None:
        if not settings_row.brochure_section_enabled:
            raise NotFoundError(f"Trip '{slug}' brochure is not available.")
        picker = settings_row.brochure_picker_templates
        if template is not None and isinstance(picker, list):
            requested_theme = template.upper()
            if (
                requested_theme not in picker
                and requested_theme != settings_row.featured_brochure_template
            ):
                raise NotFoundError(f"Brochure edition '{template}' is not available.")
    html = await _render_html(
        db,
        trip,
        AdminBrochureRequest(template=template),
        for_pdf=True,
        is_custom_quote=False,
    )
    return await _to_pdf(html, "standard"), brochure_filename(trip.slug, None), trip.id


async def public_brochure_pdf(
    db: AsyncSession, slug: str, template: BrochureTemplate | None = None
) -> tuple[bytes, str]:
    """Return (pdf, filename) for a published trip using live catalog data only.

    Without `template`, the trip's saved brochure theme, cover layout and sections apply.
    """
    pdf, filename, _trip_id = await public_brochure_with_trip_id(db, slug, template)
    return pdf, filename


async def admin_brochure_pdf(
    db: AsyncSession, trip_ref: uuid.UUID | str, options: AdminBrochureRequest
) -> tuple[bytes, str, Trip]:
    """Return (pdf, filename, trip) for any trip, including drafts, with quote overrides.

    `trip_ref` is the trip id, or its slug for the custom-brochure route.
    """
    if isinstance(trip_ref, uuid.UUID):
        trip = await _admin_trip(db, trip_ref)
    else:
        trip = await _admin_trip_by_slug(db, trip_ref)
    html = await _render_html(
        db,
        trip,
        options,
        for_pdf=True,
        is_custom_quote=_has_customization(options),
    )
    return (
        await _to_pdf(html, options.export_profile),
        brochure_filename(trip.slug, options.prepared_for),
        trip,
    )


async def admin_brochure_preview_html(
    db: AsyncSession, trip_id: uuid.UUID, options: AdminBrochureRequest
) -> str:
    """Return the preview document; no images are fetched server-side."""
    trip = await _admin_trip(db, trip_id)
    return await _render_html(
        db,
        trip,
        options,
        for_pdf=False,
        is_custom_quote=_has_customization(options),
    )


async def check_admin_brochure(
    db: AsyncSession, trip_id: uuid.UUID, options: AdminBrochureRequest
) -> BrochureCheckResponse:
    """Run preflight quality checks without fetching images or rendering a PDF."""
    trip = await _admin_trip(db, trip_id)
    context, images, today = await _prepare_brochure_context(
        db,
        trip,
        options,
        is_custom_quote=_has_customization(options),
    )
    photos = assess_photos(context, images)
    issues = check_brochure(
        trip=trip,
        context=context,
        images=images,
        options=options,
        today=today,
        photo_quality=photos,
    )
    return BrochureCheckResponse(
        issues=issues,
        can_export=not any(issue.severity == "blocking" for issue in issues),
        images=photos,
    )


def brochure_filename(slug: str, prepared_for: str | None) -> str:
    """ASCII-only filename safe for Content-Disposition."""
    parts = [_ascii_slug(slug, 80) or "trip", "brochure"]
    client = _ascii_slug(prepared_for or "", 40)
    if client:
        parts.append(client)
    return "-".join(parts) + ".pdf"


def _ascii_slug(value: str, limit: int) -> str:
    return re.sub(r"[^a-z0-9]+", "-", value.lower()).strip("-")[:limit].strip("-")
