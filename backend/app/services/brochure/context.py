"""Pure mapping from catalog rows and quote options to brochure template data.

No I/O happens here so the mapping can be unit-tested without fonts, network, or PDFs.
"""

from dataclasses import dataclass, field
from datetime import date
from typing import Any

from app.models import Batch, Review, SiteSettings, Trip
from app.models.batch import is_batch_booking_closed
from app.schemas.brochure import (
    MAGAZINE_TEMPLATES,
    SIGNATURE_TEMPLATES,
    AdminBrochureRequest,
    BrochureBatchDate,
    BrochurePriceTier,
    clean_trip_highlights,
    public_hotel_rows,
    resolve_brochure_cancellation_policy,
    resolve_brochure_copy,
    resolve_brochure_sections,
    resolve_section_order,
    theme_template_key,
)
from app.schemas.quotation_document import QuotationDocument
from app.services.brochure.photos import PhotoDetail, PhotoSrc, object_position
from app.services.brochure.quotation import quotation_view, travellers_label
from app.services.public_catalog import clean_packing_list, format_inr

MAX_BROCHURE_REVIEWS = 3
MAX_GALLERY_IMAGES = 2
# Magazine layouts use up to four cover thumbnails and three itinerary frames.
MAX_MAGAZINE_GALLERY_IMAGES = 7
# Six captioned moments, an opening and a closing photo, and frames between the days.
MAX_SIGNATURE_GALLERY_IMAGES = 14


@dataclass(frozen=True)
class TemplateStyle:
    """Visual identity of a brochure template; layout and CSS live in the template files."""

    key: str
    label: str
    display_font: str
    body_font: str
    accent: str


TEMPLATE_STYLES: dict[str, TemplateStyle] = {
    "emerald_expedition": TemplateStyle(
        key="emerald_expedition",
        label="Emerald Expedition",
        display_font="Fraunces",
        body_font="Plus Jakarta Sans",
        accent="#C67D3B",
    ),
    "desert_royal": TemplateStyle(
        key="desert_royal",
        label="Desert Royal",
        display_font="Fraunces",
        body_font="Plus Jakarta Sans",
        accent="#B8862F",
    ),
    "alpine_snow": TemplateStyle(
        key="alpine_snow",
        label="Alpine Snow",
        display_font="Fraunces",
        body_font="Plus Jakarta Sans",
        accent="#2F6F9F",
    ),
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
    "coastal_monsoon": TemplateStyle(
        key="coastal_monsoon",
        label="Coastal Monsoon",
        display_font="Fraunces",
        body_font="Plus Jakarta Sans",
        accent="#D98A55",
    ),
    "himalayan_sunrise": TemplateStyle(
        key="himalayan_sunrise",
        label="Himalayan Sunrise",
        display_font="Cormorant Garamond",
        body_font="Plus Jakarta Sans",
        accent="#C9A46A",
    ),
    "misty_highlands": TemplateStyle(
        key="misty_highlands",
        label="Misty Highlands",
        display_font="Instrument Sans",
        body_font="Mulish",
        accent="#B06A3B",
    ),
    "nomad_journal": TemplateStyle(
        key="nomad_journal",
        label="Nomad Journal",
        display_font="Cormorant Garamond",
        body_font="Plus Jakarta Sans",
        accent="#B5832E",
    ),
    "signature_editorial": TemplateStyle(
        key="signature_editorial",
        label="Raw Escape Signature",
        display_font="Fraunces",
        body_font="Instrument Sans",
        accent="#C4A36B",
    ),
}


@dataclass
class BrochureImages:
    """Image sources by role. URLs are absolute https; the renderer may swap in data URIs."""

    cover: str | None = None
    logo: str | None = None
    client_logo: str | None = None
    gallery: list[str] = field(default_factory=list)
    # One entry per printed stay; None when that stay has no approved photo.
    stays: list[str | None] = field(default_factory=list)

    def all_urls(self) -> list[str]:
        singles = [self.cover, self.logo, self.client_logo]
        return [u for u in [*singles, *self.gallery, *self.stays] if u]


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


def _photo(
    value: str | None,
    site_url: str,
    details: dict[str, PhotoDetail],
    *,
    caption: object = "",
) -> PhotoSrc | None:
    """Absolute photo URL carrying the focal point saved for it in the media library."""
    url = absolute_image_url(value, site_url)
    if url is None:
        return None
    detail = details.get(url, PhotoDetail())
    return PhotoSrc(
        url,
        position=object_position(detail.focal_x, detail.focal_y),
        caption=" ".join(caption.split()) if isinstance(caption, str) else "",
    )


def _day_places(day: dict[str, Any]) -> list[str]:
    """Saved place names in the order the day visits them."""

    def name(place: Any) -> str:
        value = place.get("name") if isinstance(place, dict) else None
        return value.strip() if isinstance(value, str) else ""

    waypoints = day.get("waypoints")
    places = [
        day.get("start"),
        *(waypoints if isinstance(waypoints, list) else []),
        day.get("end"),
    ]
    return [n for n in map(name, places) if n]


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


def resolve_show(trip: Trip, options: AdminBrochureRequest) -> dict[str, bool]:
    """Per-request toggles win; otherwise the trip's saved brochure sections apply."""
    saved = resolve_brochure_sections(trip.brochure_sections)

    def pick(override: bool | None, default: bool) -> bool:
        return default if override is None else override

    return {
        "highlights": pick(options.show_highlights, saved.highlights),
        "itinerary": pick(options.show_itinerary, saved.itinerary),
        "hotels": pick(options.show_hotels, saved.hotels),
        "inclusions": pick(options.show_inclusions, saved.inclusions_exclusions),
        "packing_list": pick(options.show_packing_list, saved.packing_list),
        "pricing": pick(options.show_pricing, saved.pricing_and_qr),
        "booking_qr": pick(options.show_booking_qr, saved.pricing_and_qr),
        "terms": pick(options.show_terms, saved.terms_and_cancellation),
        "pickup_points": options.show_pickup_points,
        "batches": options.show_batches,
        "reviews": options.show_reviews,
        "trust_badges": options.show_trust_badges,
        "watermark": options.show_watermark,
    }


def _meal_line(meals: Any) -> str:
    return " • ".join(m for m in meals if isinstance(m, str)) if isinstance(meals, list) else ""


def _number(value: Any) -> str | None:
    if isinstance(value, bool) or not isinstance(value, int | float) or value <= 0:
        return None
    return f"{value:,.0f}" if float(value).is_integer() else f"{value:,.1f}"


def brochure_phones(settings_row: SiteSettings | None) -> list[str]:
    if settings_row is None:
        return []
    phones = [p for p in (settings_row.brochure_phones or []) if isinstance(p, str) and p]
    return phones or ([settings_row.contact_phone] if settings_row.contact_phone else [])


def _website(settings_row: SiteSettings | None, site_url: str) -> dict[str, str] | None:
    url = (settings_row.brochure_website if settings_row else None) or site_url
    if not url or not url.startswith("https://"):
        return None
    label = url.removeprefix("https://").removeprefix("www.").rstrip("/")
    return {"url": url, "label": label}


def _enquiry_url(settings_row: SiteSettings | None) -> str | None:
    url = ((settings_row.whatsapp_url if settings_row else None) or "").strip()
    return url if url.startswith("https://") else None


def brochure_cancellation(trip: Trip, settings_row: SiteSettings | None) -> dict[str, Any] | None:
    """A trip's own policy replaces the site-wide brochure policy."""
    own = _paragraphs(trip.cancellation_policy)
    if own:
        return {"intro": "", "paragraphs": own, "items": []}
    policy = resolve_brochure_cancellation_policy(
        settings_row.brochure_cancellation_policy if settings_row else None
    )
    if policy is None:
        return None
    return {"intro": policy.intro, "paragraphs": [], "items": policy.items}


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
        closed = is_batch_booking_closed(batch)
        sold_out = batch.status == "FULL" or batch.seats_left <= 0
        rows.append(
            {
                "label": batch.batch_code,
                "dates": _date_range(batch.start_date, batch.end_date),
                "price": format_inr(batch.price_inr),
                "original_price": _reference(batch.original_price_inr, batch.price_inr),
                "availability": "Bookings closed"
                if closed
                else "Sold out"
                if sold_out
                else f"{batch.seats_left} seat{'s' if batch.seats_left != 1 else ''} left",
                "sold_out": sold_out or closed,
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


GROUP_AUDIENCES = frozenset({"college", "corporate", "private"})


def _tier_label(tiers: list[BrochurePriceTier], index: int) -> str:
    first = tiers[index].min_people
    if index + 1 == len(tiers):
        return f"{first} or more"
    last = tiers[index + 1].min_people - 1
    return str(first) if last == first else f"{first} to {last}"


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
    page_is_public: bool = True,
    booking_open: bool = True,
    photo_details: dict[str, PhotoDetail] | None = None,
    quotation: QuotationDocument | None = None,
    quotation_state: dict[str, str | None] | None = None,
) -> tuple[dict[str, Any], BrochureImages]:
    """Return template variables plus the image URLs the renderer should resolve."""
    template_key = options.template or theme_template_key(trip.brochure_theme)
    style = TEMPLATE_STYLES[template_key]
    is_magazine = template_key in MAGAZINE_TEMPLATES
    is_signature = template_key in SIGNATURE_TEMPLATES
    details = photo_details or {}
    show = resolve_show(trip, options)
    if not page_is_public:
        show["booking_qr"] = False

    tiers = options.price_tiers
    if options.custom_price_inr is not None:
        active_price = options.custom_price_inr
    elif tiers and options.group_size is not None:
        # The group's own tier, so the total never disagrees with the printed table.
        active_price = [t for t in tiers if t.min_people <= options.group_size][-1].price_inr
    elif tiers:
        active_price = min(t.price_inr for t in tiers)
    else:
        active_price = trip.base_price_inr
    if tiers:
        # Group prices are not a sale on the public price.
        reference = None
    elif options.custom_price_inr is not None:
        reference = _reference(options.custom_original_price_inr, active_price)
    else:
        reference = _reference(trip.original_price_inr, active_price)

    group_total = (
        format_inr(active_price * options.group_size) if options.group_size is not None else None
    )

    if options.custom_batch_dates:
        batch_price = format_inr(active_price)
        if tiers and options.group_size is None:
            batch_price = f"From {batch_price}"
        batch_rows = _custom_batches(options.custom_batch_dates, batch_price)
    elif tiers:
        # Public departures carry public prices, which would contradict the group prices.
        batch_rows = []
    elif options.custom_price_inr is not None:
        # A quoted price overrides live batch prices, so show dates without per-batch pricing.
        batch_rows = [
            {**row, "price": format_inr(active_price), "original_price": reference}
            for row in _live_batches(batches, today)
        ]
    else:
        batch_rows = _live_batches(batches, today)

    site_url = site_url.rstrip("/")
    booking_url = f"{site_url}/destinations/{trip.slug}" if page_is_public else None

    hotels = public_hotel_rows(trip.hotel_details)
    cover = _photo(options.cover_image_url or trip.cover_image_url, site_url, details)
    if cover is not None and options.cover_focal_point is not None:
        focal = options.cover_focal_point
        cover = PhotoSrc(cover, position=object_position(focal.x, focal.y))
    gallery_limit = (
        MAX_SIGNATURE_GALLERY_IMAGES
        if is_signature
        else MAX_MAGAZINE_GALLERY_IMAGES
        if is_magazine
        else MAX_GALLERY_IMAGES
    )
    images = BrochureImages(
        cover=cover,
        logo=absolute_image_url(settings_row.logo_url if settings_row else None, site_url),
        client_logo=options.client_logo_url,
        gallery=[
            photo
            for photo in (
                _photo(img.get("url"), site_url, details, caption=img.get("caption"))
                for img in (trip.gallery_images or [])
                if isinstance(img, dict)
            )
            if photo
        ][:gallery_limit],
        # Only Signature prints stay photos, and only those approved for customers.
        stays=[_photo(hotel["image_url"], site_url, details) for hotel in hotels]
        if is_signature and show["hotels"]
        else [],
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

    price = {
        "label": "Quoted price" if options.custom_price_inr is not None else "Starting from",
        "amount": format_inr(active_price),
        "unit": "per person",
        "original": reference,
        "is_quote": options.custom_price_inr is not None,
        "group_size": options.group_size,
        "group_total": group_total,
        "tiers": [
            {
                "label": _tier_label(tiers, index),
                "price": format_inr(tier.price_inr),
                "is_yours": options.group_size is not None
                and tier is [t for t in tiers if t.min_people <= options.group_size][-1],
            }
            for index, tier in enumerate(tiers)
        ],
    }
    if tiers and options.group_size is not None:
        price.update(label=f"For {options.group_size} travellers", is_quote=True)
    copy = resolve_brochure_copy(
        getattr(settings_row, "brochure_copy", None) if settings_row else None
    ).model_dump()
    # Groups are booked with the team, so the document never offers the public checkout.
    if options.audience in GROUP_AUDIENCES:
        booking_open = False
    if quotation is not None:
        # The saved quotation is the only price in the document: no catalogue price or live
        # departures beside it, and no button that books at another price.
        show.update(pricing=True, batches=False, terms=True)
        booking_open = False
        is_custom_quote = True
        offer = quotation.main_option
        price.update(
            label="Recommended option" if len(quotation.options) > 1 else "Quoted total",
            amount=format_inr(offer.total_inr),
            unit=f"for {travellers_label(quotation.seat_count, quotation.complimentary_seats)}",
            original=None,
            is_quote=True,
            group_size=None,
            group_total=None,
        )

    context: dict[str, Any] = {
        "quotation": quotation_view(quotation, **(quotation_state or {})) if quotation else None,
        "template": style.key,
        "is_magazine": is_magazine,
        "is_signature": is_signature,
        "itinerary_density": options.itinerary_density,
        "section_order": resolve_section_order(options.section_order),
        "copy": copy,
        "audience_label": copy[f"{options.audience}_label"]
        if options.audience in GROUP_AUDIENCES
        else None,
        "photo_details": details,
        "cover_layout": options.cover_layout or trip.brochure_cover_layout,
        "terms": [
            t
            for t in ((settings_row.brochure_terms_and_conditions if settings_row else None) or [])
            if isinstance(t, str) and t
        ],
        "cancellation": brochure_cancellation(trip, settings_row),
        "contact": {
            "phones": brochure_phones(settings_row),
            "email": (settings_row.brochure_email or settings_row.contact_email)
            if settings_row
            else None,
            "website": _website(settings_row, site_url),
        },
        "watermark_opacity": (
            options.watermark_opacity
            if options.watermark_opacity is not None
            else (settings_row.brochure_watermark_opacity if settings_row else 0.06)
        ),
        "quote_valid_until": (
            f"{options.quote_valid_until.day} {options.quote_valid_until:%B %Y}"
            if options.quote_valid_until
            else None
        ),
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
                        "stay": d.get("stay") if isinstance(d.get("stay"), str) else None,
                        "meals": _meal_line(d.get("meals")),
                        "altitude_ft": _number(d.get("altitude_ft")),
                        "distance_km": _number(d.get("distance_km")),
                        "places": _day_places(d),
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
            "reporting_time_label": (getattr(trip, "reporting_time_label", None) or "").strip()
            or None,
            "packing_list": clean_packing_list(trip.packing_list),
            "destination": trip.region or trip.title,
            "vibes": [
                v.strip()
                for v in (getattr(trip, "vibe_badges", None) or [])
                if isinstance(v, str) and v.strip()
            ][:4],
            "route_label": options.route_label or trip.route_label,
            "tagline": options.cover_tagline or trip.brochure_tagline or trip.short_description,
            "highlights": clean_trip_highlights(trip.trip_highlights),
            "hotels": hotels,
            "best_season": ", ".join(
                s for s in (getattr(trip, "best_seasons", None) or []) if isinstance(s, str) and s
            ),
        },
        "price": price,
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
        "booking_open": bool(booking_url and booking_open),
        # Stands in for the booking button while the trip page is not public.
        "enquiry_url": _enquiry_url(settings_row) if not page_is_public else None,
        "generated_on": f"{today.day} {today:%B %Y}",
        "show": show,
    }
    return context, images
