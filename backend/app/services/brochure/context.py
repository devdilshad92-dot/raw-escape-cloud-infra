"""Pure mapping from catalog rows and quote options to brochure template data.

No I/O happens here so the mapping can be unit-tested without fonts, network, or PDFs.
"""

from dataclasses import dataclass, field
from datetime import date
from typing import Any

from app.models import Batch, Review, SiteSettings, Trip
from app.schemas.brochure import AdminBrochureRequest, BrochureBatchDate
from app.services.public_catalog import clean_packing_list, format_inr

MAX_BROCHURE_REVIEWS = 3
MAX_GALLERY_IMAGES = 2


@dataclass(frozen=True)
class TemplateStyle:
    """Visual identity of a brochure template; layout and CSS live in the template files."""

    key: str
    label: str
    display_font: str
    body_font: str
    accent: str


TEMPLATE_STYLES: dict[str, TemplateStyle] = {
    "editorial_heritage": TemplateStyle(
        key="editorial_heritage",
        label="Editorial Heritage",
        display_font="Cormorant Garamond",
        body_font="Instrument Sans",
        accent="#B8935A",
    ),
    "alpine_minimal": TemplateStyle(
        key="alpine_minimal",
        label="Alpine Minimal",
        display_font="Mulish",
        body_font="Instrument Sans",
        accent="#234B36",
    ),
    "midnight_expedition": TemplateStyle(
        key="midnight_expedition",
        label="Midnight Expedition",
        display_font="Cormorant Garamond",
        body_font="Instrument Sans",
        accent="#C9A45C",
    ),
}


@dataclass
class BrochureImages:
    """Image sources by role. URLs are absolute https; the renderer may swap in data URIs."""

    cover: str | None = None
    logo: str | None = None
    gallery: list[str] = field(default_factory=list)

    def all_urls(self) -> list[str]:
        return [u for u in [self.cover, self.logo, *self.gallery] if u]


def absolute_image_url(value: str | None, site_url: str) -> str | None:
    """Resolve CMS image values to absolute https URLs; anything else is dropped."""
    if not value:
        return None
    value = value.strip()
    if value.startswith("https://"):
        return value
    if value.startswith("/") and not value.startswith("//") and site_url.startswith("https://"):
        return f"{site_url.rstrip('/')}{value}"
    return None


def _date_range(start: date, end: date) -> str:
    if start == end:
        return f"{start.day} {start:%b %Y}"
    if (start.year, start.month) == (end.year, end.month):
        return f"{start.day}–{end.day} {end:%b %Y}"
    if start.year == end.year:
        return f"{start.day} {start:%b} – {end.day} {end:%b %Y}"
    return f"{start.day} {start:%b %Y} – {end.day} {end:%b %Y}"


def _paragraphs(text: str | None) -> list[str]:
    if not text:
        return []
    return [p.strip() for p in text.replace("\r\n", "\n").split("\n\n") if p.strip()]


def _reference(original: int | None, active: int) -> str | None:
    return format_inr(original) if original is not None and original > active else None


def _live_batches(batches: list[Batch], today: date) -> list[dict[str, Any]]:
    upcoming = sorted(
        (
            b
            for b in batches
            if b.is_published and b.status in {"OPEN", "FULL"} and b.end_date >= today
        ),
        key=lambda b: b.start_date,
    )
    rows = []
    for batch in upcoming:
        sold_out = batch.status == "FULL" or batch.seats_left <= 0
        rows.append(
            {
                "label": batch.batch_code,
                "dates": _date_range(batch.start_date, batch.end_date),
                "price": format_inr(batch.price_inr),
                "original_price": _reference(batch.original_price_inr, batch.price_inr),
                "availability": "Sold out"
                if sold_out
                else f"{batch.seats_left} seat{'s' if batch.seats_left != 1 else ''} left",
                "sold_out": sold_out,
            }
        )
    return rows


def _custom_batches(dates: list[BrochureBatchDate], price: str) -> list[dict[str, Any]]:
    return [
        {
            "label": item.label or f"Departure {index}",
            "dates": _date_range(item.start_date, item.end_date),
            "price": price,
            "original_price": None,
            "availability": None,
            "sold_out": False,
        }
        for index, item in enumerate(sorted(dates, key=lambda d: d.start_date), start=1)
    ]


def _pick_reviews(reviews: list[Review], trip_title: str) -> list[dict[str, Any]]:
    """Prefer reviews for this trip, then fill with other active reviews."""
    title = trip_title.casefold()
    matching = [r for r in reviews if r.trip_title.casefold() == title]
    others = [r for r in reviews if r.trip_title.casefold() != title]
    return [
        {
            "author": r.author_name,
            "trip_title": r.trip_title,
            "rating": r.rating,
            "comment": r.comment,
            "is_verified": r.is_verified,
        }
        for r in (matching + others)[:MAX_BROCHURE_REVIEWS]
    ]


def build_brochure_context(
    *,
    trip: Trip,
    batches: list[Batch],
    settings_row: SiteSettings | None,
    reviews: list[Review],
    options: AdminBrochureRequest,
    site_url: str,
    today: date,
    is_custom_quote: bool,
) -> tuple[dict[str, Any], BrochureImages]:
    """Return template variables plus the image URLs the renderer should resolve."""
    style = TEMPLATE_STYLES[options.template]

    active_price = (
        options.custom_price_inr if options.custom_price_inr is not None else trip.base_price_inr
    )
    if options.custom_price_inr is not None:
        reference = _reference(options.custom_original_price_inr, active_price)
    else:
        reference = _reference(trip.original_price_inr, active_price)

    group_total = (
        format_inr(active_price * options.group_size) if options.group_size is not None else None
    )

    if options.custom_batch_dates:
        batch_rows = _custom_batches(options.custom_batch_dates, format_inr(active_price))
    elif options.custom_price_inr is not None:
        # A quoted price overrides live batch prices, so show dates without per-batch pricing.
        batch_rows = [
            {**row, "price": format_inr(active_price), "original_price": reference}
            for row in _live_batches(batches, today)
        ]
    else:
        batch_rows = _live_batches(batches, today)

    site_url = site_url.rstrip("/")
    booking_url = f"{site_url}/destinations/{trip.slug}"

    images = BrochureImages(
        cover=absolute_image_url(options.cover_image_url or trip.cover_image_url, site_url),
        logo=absolute_image_url(settings_row.logo_url if settings_row else None, site_url),
        gallery=[
            url
            for url in (
                absolute_image_url(img.get("url"), site_url)
                for img in (trip.gallery_images or [])
                if isinstance(img, dict)
            )
            if url
        ][:MAX_GALLERY_IMAGES],
    )

    site = {
        "title": settings_row.site_title if settings_row else "",
        "tagline": settings_row.tagline if settings_row else "",
        "footer_summary": settings_row.footer_summary if settings_row else "",
        "contact_email": settings_row.contact_email if settings_row else None,
        "contact_phone": settings_row.contact_phone if settings_row else None,
        "whatsapp_url": settings_row.whatsapp_url if settings_row else None,
        "social_links": [
            {"label": link.get("label", ""), "url": link.get("url", "")}
            for link in ((settings_row.social_links if settings_row else None) or [])
            if isinstance(link, dict) and str(link.get("url", "")).startswith("https://")
        ],
    }

    context: dict[str, Any] = {
        "template": style.key,
        "style": style,
        "accent": options.accent_color_hex or style.accent,
        "site": site,
        "trip": {
            "title": trip.title,
            "slug": trip.slug,
            "location": trip.location_summary,
            "duration": trip.duration_label,
            "difficulty": trip.difficulty,
            "summary": trip.short_description,
            "paragraphs": _paragraphs(trip.description),
            "cover_alt": trip.cover_image_alt,
            "itinerary": sorted(
                (
                    {
                        "day": int(d.get("day", 0)),
                        "title": d.get("title", ""),
                        "description": d.get("description", ""),
                    }
                    for d in (trip.itinerary or [])
                    if isinstance(d, dict)
                ),
                key=lambda d: d["day"],
            ),
            "inclusions": [i for i in (trip.inclusions or []) if isinstance(i, str) and i],
            "exclusions": [e for e in (trip.exclusions or []) if isinstance(e, str) and e],
            "pickup_points": [
                {
                    "name": p.get("name", ""),
                    "time": p.get("time", ""),
                    "location": p.get("location"),
                }
                for p in (trip.pickup_points or [])
                if isinstance(p, dict)
            ],
            "packing_list": clean_packing_list(trip.packing_list),
        },
        "price": {
            "amount": format_inr(active_price),
            "original": reference,
            "is_quote": options.custom_price_inr is not None,
            "group_size": options.group_size,
            "group_total": group_total,
        },
        "batches": batch_rows,
        "batches_are_custom": bool(options.custom_batch_dates),
        "trust_badges": [
            b for b in ((settings_row.trust_badges if settings_row else None) or []) if b
        ],
        "reviews": _pick_reviews(reviews, trip.title),
        "prepared_for": options.prepared_for,
        "custom_note_paragraphs": _paragraphs(options.custom_note),
        "is_custom_quote": is_custom_quote,
        "booking_url": booking_url,
        "generated_on": f"{today.day} {today:%B %Y}",
        "show": {
            "itinerary": options.show_itinerary,
            "inclusions": options.show_inclusions,
            "pickup_points": options.show_pickup_points,
            "packing_list": options.show_packing_list,
            "batches": options.show_batches,
            "reviews": options.show_reviews,
            "trust_badges": options.show_trust_badges,
            "booking_qr": options.show_booking_qr,
        },
    }
    return context, images
