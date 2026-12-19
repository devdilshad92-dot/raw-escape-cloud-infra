"""Pure preflight checks for brochure content before export (no I/O)."""

from datetime import date
from typing import Any

from app.models import Trip
from app.schemas.brochure import AdminBrochureRequest, BrochureIssue
from app.services.brochure.context import BrochureImages

MIN_COVER_WIDTH_PX = 1200
MAGAZINE_GALLERY_SLOT_COUNT = 7


def check_brochure(
    *,
    trip: Trip,
    context: dict[str, Any],
    images: BrochureImages,
    options: AdminBrochureRequest,
    today: date,
    image_widths: dict[str, int] | None = None,
) -> list[BrochureIssue]:
    """Return blocking, warning, and suggestion issues for the resolved brochure."""
    issues: list[BrochureIssue] = []
    show = context["show"]
    trip_ctx = context["trip"]
    contact = context["contact"]
    widths = image_widths or {}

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
    elif show["hotels"] and itinerary:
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
    else:
        cover_width = widths.get(images.cover)
        if cover_width is not None and cover_width < MIN_COVER_WIDTH_PX:
            issues.append(
                BrochureIssue(
                    code="cover_low_resolution",
                    severity="warning",
                    message=(
                        f"Cover image is {cover_width}px wide. Upload one at least "
                        f"{MIN_COVER_WIDTH_PX}px wide."
                    ),
                    section="cover",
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
