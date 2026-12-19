"""Pure preflight checks for brochure content before export (no I/O)."""

from datetime import date
from typing import Any

from app.models import Trip
from app.schemas.brochure import (
    AdminBrochureRequest,
    BrochureImageQuality,
    BrochureIssue,
    clean_hotel_details,
)
from app.services.brochure.context import BrochureImages
from app.services.brochure.photos import PhotoDetail, effective_dpi, rate_dpi
from app.services.brochure.signature import Placement, build_signature_plan

MAGAZINE_GALLERY_SLOT_COUNT = 7
PAGE_WIDTH_MM, PAGE_HEIGHT_MM = 210, 297


def printed_photos(context: dict[str, Any], images: BrochureImages) -> list[Placement]:
    """Every photo the document prints, with the largest size it appears at."""
    if context.get("is_signature", False):
        return build_signature_plan(context, images)["placements"]
    placements = []
    if images.cover:
        placements.append(Placement("Cover", images.cover, PAGE_WIDTH_MM, PAGE_HEIGHT_MM))
    last = len(images.gallery) - 1
    for index, src in enumerate(images.gallery):
        if context.get("is_magazine", False) and index == last:
            placements.append(Placement("Itinerary band", src, PAGE_WIDTH_MM, 78))
        else:
            placements.append(Placement("Gallery", src, 84, 60))
    return placements


def assess_photos(context: dict[str, Any], images: BrochureImages) -> list[BrochureImageQuality]:
    """Effective print resolution of each photo after its crop. Nothing is ever upscaled."""
    details: dict[str, PhotoDetail] = context.get("photo_details", {})
    rows = []
    for item in printed_photos(context, images):
        url = getattr(item.src, "url", item.src)
        detail = details.get(url, PhotoDetail())
        dpi = (
            effective_dpi(detail.width, detail.height, item.width_mm, item.height_mm)
            if detail.width and detail.height
            else None
        )
        rows.append(
            BrochureImageQuality(
                placement=item.name,
                url=url,
                width=detail.width,
                height=detail.height,
                effective_dpi=dpi,
                rating=rate_dpi(dpi) if dpi is not None else None,
            )
        )
    return rows


def _named_without_display_name(trip: Trip) -> list[str]:
    """Cities whose stay should be named but has no approved name. Never the internal name."""
    return [
        hotel["city"]
        for hotel in clean_hotel_details(trip.hotel_details)
        if hotel["disclosure"] != "CATEGORY_ONLY" and not hotel["displayName"]
    ]


def check_brochure(
    *,
    trip: Trip,
    context: dict[str, Any],
    images: BrochureImages,
    options: AdminBrochureRequest,
    today: date,
    photo_quality: list[BrochureImageQuality] | None = None,
) -> list[BrochureIssue]:
    """Return blocking, warning, and suggestion issues for the resolved brochure."""
    issues: list[BrochureIssue] = []
    show = context["show"]
    trip_ctx = context["trip"]
    contact = context["contact"]

    # Blocking
    if options.quote_valid_until is not None and options.quote_valid_until < today:
        issues.append(
            BrochureIssue(
                code="quote_expired",
                severity="blocking",
                message="Quote validity date is in the past. Update or clear it.",
                section="quote",
            )
        )

    if not contact.get("phones") and not contact.get("email"):
        issues.append(
            BrochureIssue(
                code="contact_missing",
                severity="warning",
                message="No phone or email is set. Add contact details in Site Settings.",
                section="contact",
            )
        )

    # Warnings
    itinerary = trip_ctx["itinerary"]
    if show["itinerary"] and not itinerary:
        issues.append(
            BrochureIssue(
                code="itinerary_missing",
                severity="warning",
                message="Itinerary section is on, but no days are added yet.",
                section="itinerary",
            )
        )
    elif show["itinerary"] and itinerary:
        day_numbers = [d["day"] for d in itinerary]
        expected = list(range(1, len(itinerary) + 1))
        if day_numbers != expected:
            issues.append(
                BrochureIssue(
                    code="itinerary_day_gap",
                    severity="warning",
                    message="Itinerary day numbers have a gap or repeat. Number them 1 to N.",
                    section="itinerary",
                )
            )

    if show["hotels"] and not trip_ctx["hotels"]:
        issues.append(
            BrochureIssue(
                code="hotels_missing",
                severity="warning",
                message="Hotels section is on, but no stays are added yet.",
                section="hotels",
            )
        )
    if show["hotels"] and (unnamed := _named_without_display_name(trip)):
        issues.append(
            BrochureIssue(
                code="hotel_display_name_missing",
                severity="warning",
                message=(
                    "No customer-facing name is set for "
                    + ", ".join(unnamed)
                    + ", so only the category is printed."
                ),
                section="hotels",
            )
        )
    if show["hotels"] and trip_ctx["hotels"] and itinerary:
        total_nights = sum(int(h.get("nights", 0)) for h in trip_ctx["hotels"])
        if total_nights > len(itinerary):
            issues.append(
                BrochureIssue(
                    code="hotel_nights_mismatch",
                    severity="warning",
                    message="Total hotel nights exceed the number of itinerary days.",
                    section="hotels",
                )
            )

    if show["inclusions"] and not trip_ctx["inclusions"] and not trip_ctx["exclusions"]:
        issues.append(
            BrochureIssue(
                code="inclusions_missing",
                severity="warning",
                message="Inclusions section is on, but both lists are empty.",
                section="inclusions",
            )
        )

    if not images.cover:
        issues.append(
            BrochureIssue(
                code="cover_missing",
                severity="warning",
                message="No usable HTTPS cover image is set. Add one for the cover.",
                section="cover",
            )
        )
    for photo in photo_quality or []:
        if photo.rating not in ("limited", "low"):
            continue
        is_cover = photo.placement == "Cover"
        blurry = photo.rating == "low"
        issues.append(
            BrochureIssue(
                code="cover_low_resolution" if is_cover else "photo_low_resolution",
                severity="warning" if blurry else "suggestion",
                message=(
                    f"{photo.placement}: {photo.width} x {photo.height} px prints at about "
                    f"{photo.effective_dpi} DPI after the crop. "
                    + (
                        "It will look soft in print. Use a larger photo."
                        if blurry
                        else "Fine on a phone, but soft on paper."
                    )
                ),
                section="cover" if is_cover else "photos",
            )
        )

    if any(batch.start_date < today for batch in options.custom_batch_dates):
        issues.append(
            BrochureIssue(
                code="proposed_departure_past",
                severity="warning",
                message="A proposed departure starts in the past. Update the date.",
                section="batches",
            )
        )

    if show["batches"] and not context["batches"]:
        issues.append(
            BrochureIssue(
                code="no_departures",
                severity="warning",
                message="Departures section is on, but there are no dates to print.",
                section="batches",
            )
        )

    if show["terms"] and not context["terms"] and not context["cancellation"]:
        issues.append(
            BrochureIssue(
                code="terms_missing",
                severity="warning",
                message="Terms section is on, but no terms or cancellation policy exist.",
                section="terms",
            )
        )

    if not context["booking_url"]:
        issues.append(
            BrochureIssue(
                code="page_not_public",
                severity="warning",
                message="Trip is not public yet, so the booking link and QR are left out.",
                section="booking",
            )
        )

    elif not context["booking_open"]:
        issues.append(
            BrochureIssue(
                code="not_bookable",
                severity="warning",
                message="Trip is not open for booking, so the button says View trip.",
                section="booking",
            )
        )

    # Suggestions
    if not (options.cover_tagline or trip.brochure_tagline):
        issues.append(
            BrochureIssue(
                code="tagline_missing",
                severity="suggestion",
                message="Add a cover tagline.",
                section="cover",
            )
        )
    if show["highlights"] and not trip_ctx["highlights"]:
        issues.append(
            BrochureIssue(
                code="highlights_missing",
                severity="suggestion",
                message="Add trip highlights to show key facts on the cover.",
                section="highlights",
            )
        )
    if context.get("is_magazine", False) and len(images.gallery) < MAGAZINE_GALLERY_SLOT_COUNT:
        issues.append(
            BrochureIssue(
                code="photos_repeat",
                severity="suggestion",
                message=(
                    f"Add up to {MAGAZINE_GALLERY_SLOT_COUNT} gallery photos so magazine "
                    "layouts do not reuse images."
                ),
                section="photos",
            )
        )

    return issues
