"""Customer proof of ownership (lookup token or lead email) for one booking.

Clients send it in headers so it never reaches access logs. The query string still works for
links and older clients.
"""

from typing import Annotated

from fastapi import Depends, Header, Query


def _booking_token(
    header: Annotated[str | None, Header(alias="X-Booking-Token", max_length=1024)] = None,
    token: Annotated[str | None, Query(max_length=1024)] = None,
) -> str | None:
    return header or token


def _booking_email(
    header: Annotated[str | None, Header(alias="X-Booking-Email", max_length=255)] = None,
    email: Annotated[str | None, Query(max_length=255)] = None,
) -> str | None:
    return header or email


BookingToken = Annotated[str | None, Depends(_booking_token)]
BookingEmail = Annotated[str | None, Depends(_booking_email)]
