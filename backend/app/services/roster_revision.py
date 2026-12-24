"""Optimistic concurrency for booking rosters.

Every change to a booking's travellers bumps ``Booking.roster_revision`` while the
booking row is locked. Editors send the revision they loaded; a mismatch means
someone else saved first, so the save is refused instead of overwriting their work.
"""

from app.core.exceptions import ConflictError
from app.models import Booking

ROSTER_STALE_MESSAGE = (
    "Someone else changed this traveller list after you opened it. "
    "Reload to see the latest details, then make your change again."
)


def check_roster_revision(booking: Booking, expected: int | None) -> None:
    """Refuse a save based on an older roster. Call with the booking row locked."""
    if expected is not None and expected != (booking.roster_revision or 0):
        raise ConflictError(ROSTER_STALE_MESSAGE, code="roster_stale")


def bump_roster_revision(booking: Booking) -> None:
    """Record a roster change. Call with the booking row locked."""
    booking.roster_revision = (booking.roster_revision or 0) + 1
