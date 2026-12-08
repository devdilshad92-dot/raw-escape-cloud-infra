from datetime import date, datetime

from app.schemas.public import CamelModel


class CertificateVerificationResponse(CamelModel):
    """Public proof that a completion certificate is genuine. No contact or booking data."""

    code: str
    traveler_name: str
    trip_title: str
    batch_code: str
    start_date: date
    end_date: date
    duration_label: str
    max_altitude_m: int | None = None
    issued_at: datetime
