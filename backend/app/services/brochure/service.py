"""Load live catalog data and produce brochure HTML or PDF output."""

import asyncio
import re
import uuid

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload
from starlette.concurrency import run_in_threadpool

from app.core.clock import today_ist
from app.core.config import get_settings
from app.core.exceptions import NotFoundError
from app.core.rate_limit import brochure_rate_limiter
from app.models import Review, SiteSettings, Trip
from app.models.trip import publicly_listed
from app.schemas.brochure import AdminBrochureRequest, BrochureTemplate
from app.services.brochure.context import build_brochure_context
from app.services.brochure.renderer import html_to_pdf, render_brochure_html

_render_slots: asyncio.Semaphore | None = None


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


async def _to_pdf(html: str) -> bytes:
    async with _slots():
        return await run_in_threadpool(html_to_pdf, html)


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
            options.custom_note,
            options.quote_valid_until,
        )
    )


async def _render_html(
    db: AsyncSession,
    trip: Trip,
    options: AdminBrochureRequest,
    *,
    for_pdf: bool,
    is_custom_quote: bool,
) -> str:
    settings_row, reviews = await _load_sources(db)
    context, images = build_brochure_context(
        trip=trip,
        batches=list(trip.batches),
        settings_row=settings_row,
        reviews=reviews,
        options=options,
        site_url=get_settings().public_site_url,
        today=today_ist(),
        is_custom_quote=is_custom_quote,
    )
    # Image prefetching performs blocking network I/O, so render in a worker thread.
    return await run_in_threadpool(render_brochure_html, context, images, for_pdf=for_pdf)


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


async def public_brochure_pdf(
    db: AsyncSession, slug: str, template: BrochureTemplate | None = None
) -> tuple[bytes, str]:
    """Return (pdf, filename) for a published trip using live catalog data only.

    Without `template`, the trip's saved brochure theme, cover layout and sections apply.
    """
    trip = await _published_trip(db, slug)
    html = await _render_html(
        db, trip, AdminBrochureRequest(template=template), for_pdf=True, is_custom_quote=False
    )
    return await _to_pdf(html), brochure_filename(trip.slug, None)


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
        db, trip, options, for_pdf=True, is_custom_quote=_has_customization(options)
    )
    return await _to_pdf(html), brochure_filename(trip.slug, options.prepared_for), trip


async def admin_brochure_preview_html(
    db: AsyncSession, trip_id: uuid.UUID, options: AdminBrochureRequest
) -> str:
    """Return the preview document; no images are fetched server-side."""
    trip = await _admin_trip(db, trip_id)
    return await _render_html(
        db, trip, options, for_pdf=False, is_custom_quote=_has_customization(options)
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
