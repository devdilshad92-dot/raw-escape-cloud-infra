"""Seasonal trip availability rules shared by booking, pricing, waitlist and listings."""

from app.core.exceptions import ConflictError, NotFoundError
from app.models import Trip, TripAvailability


def ensure_trip_open_for_booking(trip: Trip) -> None:
    """Refuse new reservations, quotes and waitlist sign-ups unless the trip is ACTIVE.

    HIDDEN trips look like they do not exist (404); SEASONALLY_CLOSED trips stay visible,
    so the refusal is a 409 that carries the reopening note when one is set.
    """
    if trip.availability_status == TripAvailability.HIDDEN.value:
        raise NotFoundError("Departure batch was not found.")
    if trip.availability_status == TripAvailability.SEASONALLY_CLOSED.value:
        note = f" {trip.reopens_label}." if trip.reopens_label else ""
        raise ConflictError(f"{trip.title} is closed for the season.{note}")
