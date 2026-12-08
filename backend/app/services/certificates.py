"""Trek completion certificates: issue on completion, render as PDF, verify publicly.

* Certificates are issued when an admin marks a confirmed booking `COMPLETED` after the
  batch has ended: one per traveller (the lead traveller when no participant list exists).
* Each certificate snapshots the traveller name and trip details and gets an unguessable
  code, `XXXX-XXXX-XXXX` (about 60 bits), that the public verification page looks up.
* The PDF reuses the brochure engine (WeasyPrint, bundled fonts, segno QR codes).
"""

import re
import secrets
from datetime import UTC, date, datetime
from typing import Any

from markupsafe import Markup
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload
from starlette.concurrency import run_in_threadpool

from app.core.config import get_settings
from app.core.exceptions import ConflictError, NotFoundError
from app.core.rate_limit import certificate_verify_rate_limiter
from app.models import Batch, Booking, BookingStatus, SiteSettings, TrekCertificate
from app.schemas.certificate import CertificateVerificationResponse
from app.services.booking import _is_authorized_for_booking
from app.services.brochure.renderer import (
    _jinja_env,
    _read_css,
    booking_qr_data_uri,
    font_faces_css,
)
from app.services.brochure.service import _to_pdf

_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
_CODE_PATTERN = re.compile(r"^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$")


def generate_certificate_code() -> str:
    raw = "".join(secrets.choice(_CODE_ALPHABET) for _ in range(12))
    return f"{raw[:4]}-{raw[4:8]}-{raw[8:]}"


def normalize_certificate_code(raw: str) -> str | None:
    """Upper-case, add the dashes if omitted, and reject anything malformed."""
    compact = re.sub(r"[\s-]", "", raw.strip().upper())
    code = f"{compact[:4]}-{compact[4:8]}-{compact[8:]}" if len(compact) == 12 else compact
    return code if _CODE_PATTERN.fullmatch(code) else None


def format_altitude(metres: int | None) -> str | None:
    return f"{metres:,} m" if metres else None


def format_date_range(start: date, end: date) -> str:
    if start == end:
        return f"{start.day} {start:%B %Y}"
    if (start.year, start.month) == (end.year, end.month):
        return f"{start.day}–{end.day} {end:%B %Y}"
    return f"{start.day} {start:%b %Y} – {end.day} {end:%b %Y}"


def verify_url(code: str) -> str:
    return f"{get_settings().public_site_url.rstrip('/')}/verify-certificate/{code}"


async def issue_certificates(db: AsyncSession, booking: Booking) -> list[TrekCertificate]:
    """Create certificates for a booking being completed (idempotent; no commit)."""
    existing = (
        (await db.execute(select(TrekCertificate).where(TrekCertificate.booking_id == booking.id)))
        .scalars()
        .all()
    )
    if existing:
        return list(existing)

    loaded = (
        await db.execute(
            select(Booking)
            .options(
                selectinload(Booking.travelers),
                selectinload(Booking.batch).selectinload(Batch.trip),
            )
            .where(Booking.id == booking.id)
        )
    ).scalar_one()
    batch = loaded.batch
    trip = batch.trip
    people = [(t.id, t.full_name) for t in loaded.travelers] or [(None, loaded.lead_name)]
    certificates = [
        TrekCertificate(
            code=generate_certificate_code(),
            booking_id=loaded.id,
            traveler_id=traveler_id,
            traveler_name=name,
            trip_title=trip.title,
            batch_code=batch.batch_code,
            start_date=batch.start_date,
            end_date=batch.end_date,
            duration_label=trip.duration_label,
            max_altitude_m=trip.max_altitude_m,
            issued_at=datetime.now(UTC),
        )
        for traveler_id, name in people
    ]
    db.add_all(certificates)
    return certificates


async def _site_title(db: AsyncSession) -> str:
    row = (
        await db.execute(select(SiteSettings).order_by(SiteSettings.id.asc()).limit(1))
    ).scalar_one_or_none()
    return row.site_title if row else ""


def render_certificates_html(
    certificates: list[TrekCertificate], *, site_title: str, for_pdf: bool
) -> str:
    items: list[dict[str, Any]] = []
    for cert in certificates:
        url = verify_url(cert.code)
        issued = cert.issued_at
        items.append(
            {
                "code": cert.code,
                "traveler_name": cert.traveler_name,
                "trip_title": cert.trip_title,
                "batch_code": cert.batch_code,
                "duration_label": cert.duration_label,
                "max_altitude": format_altitude(cert.max_altitude_m),
                "dates": format_date_range(cert.start_date, cert.end_date),
                "issued_on": f"{issued.day} {issued:%B %Y}",
                "verify_url": url,
                "qr_svg": booking_qr_data_uri(url),
            }
        )
    return (
        _jinja_env()
        .get_template("certificate.html.j2")
        .render(
            certificates=items,
            site_title=site_title,
            font_faces_css=Markup(font_faces_css(inline=not for_pdf)),
            certificate_css=Markup(_read_css("certificate.css")),
        )
    )


def certificate_filename(reference: str) -> str:
    safe = re.sub(r"[^A-Za-z0-9-]", "", reference)[:40] or "booking"
    return f"{safe}-completion-certificate.pdf"


async def booking_certificate_pdf(
    db: AsyncSession,
    public_reference: str,
    *,
    email: str | None,
    lookup_token: str | None,
) -> tuple[bytes, str]:
    """Return (pdf, filename) with every traveller's certificate for a completed booking."""
    booking = (
        await db.execute(
            select(Booking).where(Booking.public_reference == public_reference.strip().upper())
        )
    ).scalar_one_or_none()
    if booking is None or not _is_authorized_for_booking(
        booking, email=email, lookup_token=lookup_token
    ):
        raise NotFoundError("Booking was not found.")
    if booking.status != BookingStatus.COMPLETED.value:
        raise ConflictError("Certificates are available once the trek is marked completed.")

    certificates = list(
        (
            await db.execute(
                select(TrekCertificate)
                .where(TrekCertificate.booking_id == booking.id)
                .order_by(TrekCertificate.traveler_name.asc())
            )
        )
        .scalars()
        .all()
    )
    if not certificates:
        raise NotFoundError("No certificates have been issued for this booking.")

    html = await run_in_threadpool(
        render_certificates_html,
        certificates,
        site_title=await _site_title(db),
        for_pdf=True,
    )
    return await _to_pdf(html), certificate_filename(booking.public_reference)


async def verify_certificate(
    db: AsyncSession, raw_code: str, *, client_ip: str | None
) -> CertificateVerificationResponse:
    settings = get_settings()
    certificate_verify_rate_limiter.check(
        f"certificate:{client_ip or 'unknown'}",
        max_attempts=settings.certificate_verify_rate_limit_max_attempts,
        window_seconds=settings.certificate_verify_rate_limit_window_seconds,
    )
    code = normalize_certificate_code(raw_code)
    cert = (
        await db.scalar(select(TrekCertificate).where(TrekCertificate.code == code))
        if code
        else None
    )
    if cert is None:
        raise NotFoundError("No certificate matches this code.")
    return CertificateVerificationResponse(
        code=cert.code,
        traveler_name=cert.traveler_name,
        trip_title=cert.trip_title,
        batch_code=cert.batch_code,
        start_date=cert.start_date,
        end_date=cert.end_date,
        duration_label=cert.duration_label,
        max_altitude_m=cert.max_altitude_m,
        issued_at=cert.issued_at,
    )
