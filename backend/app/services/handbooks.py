"""Travel handbook for a confirmed booking: what to bring, where to be, who to call.

Made fresh on every download, so it follows later changes to the trip. It prints no prices, ID
details or medical notes, and stays only as far as they are approved for customers.
"""

import re
import uuid
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.clock import today_ist
from app.core.exceptions import ConflictError, NotFoundError
from app.models import TRAVELLING_STATUSES, Batch, Booking, SiteSettings, Trip
from app.schemas.brochure import resolve_handbook_copy
from app.schemas.public import compact_how_to_reach
from app.services.booking import _is_authorized_for_booking, _meeting_point
from app.services.brochure.quotation import long_date
from app.services.brochure.service import handbook_pdf

_WAYS = {"air": "By air", "train": "By train", "bus": "By bus", "road": "By road"}


def _pickup(booking: Booking) -> str | None:
    """The chosen pickup point with its time and landmark, when the trip still lists it."""
    point = _meeting_point(booking, booking.batch.trip.pickup_points)
    if point is not None:
        return ", ".join(part for part in (point.name, point.time, point.location) if part)
    return booking.package_pickup_location or booking.pickup_point


def build_handbook(booking: Booking, settings_row: SiteSettings | None) -> dict[str, Any]:
    batch = booking.batch
    copy = resolve_handbook_copy(settings_row.handbook_copy if settings_row else None)
    start, end = long_date(batch.start_date), long_date(batch.end_date)
    travellers = sorted(
        (t for t in booking.travelers if t.cancelled_at is None), key=lambda t: t.position
    )
    ways = compact_how_to_reach(batch.trip.how_to_reach) or {}
    return {
        "wording": copy.model_dump(),
        "intro_paragraphs": [p.strip() for p in copy.intro.splitlines() if p.strip()],
        "safety_notes": copy.safety_notes,
        "emergency_contacts": [row.model_dump() for row in copy.emergency_contacts],
        "reference": booking.public_reference,
        "lead_name": booking.lead_name,
        "dates": start if start == end else f"{start} to {end}",
        "package_name": booking.package_name,
        "pickup": _pickup(booking),
        "travellers": [t.full_name for t in travellers],
        "reach": [
            {"label": label, "text": ways[key]} for key, label in _WAYS.items() if key in ways
        ],
        "generated_on": long_date(today_ist()),
    }


def handbook_filename(reference: str) -> str:
    safe = re.sub(r"[^A-Za-z0-9-]", "", reference)[:40] or "booking"
    return f"{safe}-travel-handbook.pdf"


async def _booking_handbook(db: AsyncSession, booking: Booking | None) -> tuple[bytes, str]:
    if booking is None:
        raise NotFoundError("Booking was not found.")
    if booking.status not in TRAVELLING_STATUSES:
        raise ConflictError("The travel handbook is available once the booking is confirmed.")
    settings_row = await db.scalar(select(SiteSettings).order_by(SiteSettings.id.asc()).limit(1))
    pdf = await handbook_pdf(db, booking.batch.trip, build_handbook(booking, settings_row))
    return pdf, handbook_filename(booking.public_reference)


def _with_trip():  # type: ignore[no-untyped-def]
    return select(Booking).options(
        selectinload(Booking.travelers),
        selectinload(Booking.batch)
        .selectinload(Batch.trip)
        .selectinload(Trip.batches),
    )


async def customer_handbook(
    db: AsyncSession, public_reference: str, *, email: str | None, lookup_token: str | None
) -> tuple[bytes, str]:
    """For the booking holder, who proves it the same way as for the booking page."""
    booking = await db.scalar(
        _with_trip().where(Booking.public_reference == public_reference.strip().upper())
    )
    if booking is not None and not _is_authorized_for_booking(
        booking, email=email, lookup_token=lookup_token
    ):
        booking = None
    return await _booking_handbook(db, booking)


async def admin_handbook(db: AsyncSession, booking_id: uuid.UUID) -> tuple[bytes, str]:
    return await _booking_handbook(
        db, await db.scalar(_with_trip().where(Booking.id == booking_id))
    )
