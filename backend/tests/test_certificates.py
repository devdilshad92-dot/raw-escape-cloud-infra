"""Trek completion: admin completion rules, certificate issue, PDF download, public verify."""

from datetime import date, timedelta
from typing import Any

import pytest
from httpx import AsyncClient
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.rate_limit import certificate_verify_rate_limiter
from app.models import AdminRoleSlug, AuditLog, Batch, Booking, BookingStatus, TrekCertificate
from app.services import certificates as certificate_service
from app.services.certificates import (
    format_altitude,
    format_date_range,
    generate_certificate_code,
    normalize_certificate_code,
    render_certificates_html,
)
from tests.contacts import LEAD_CONTACT
from tests.test_promo_codes import BOOKINGS_URL, _auth_headers, _batch, _booking_payload

COMPLETE = {"status": "COMPLETED", "reason": "Trek finished"}
TRAVELERS = [{"fullName": "Asha Menon", **LEAD_CONTACT}, {"fullName": "Rahul Nair"}]


def _status_url(booking: Booking) -> str:
    return f"/api/admin/bookings/{booking.id}/status"


async def _booking(
    client: AsyncClient,
    db: AsyncSession,
    *,
    status: BookingStatus = BookingStatus.CONFIRMED,
    ended: bool = True,
    **payload: Any,
) -> tuple[Booking, str]:
    """A booking (with lookup token) whose batch has ended unless `ended=False`."""
    batch = await _batch(db)
    res = await client.post(BOOKINGS_URL, json=_booking_payload(batch, **payload))
    assert res.status_code == 201, res.text
    token = res.json()["lookupToken"]
    booking = (await db.execute(select(Booking))).scalar_one()
    booking.status = status.value
    if ended:
        loaded = await db.get(Batch, batch.id)
        assert loaded is not None
        loaded.start_date = date.today() - timedelta(days=3)
        loaded.end_date = date.today() - timedelta(days=1)
    await db.commit()
    return booking, token


# ---------------------------------------------------------------- pure helpers


def test_generated_codes_are_well_formed_and_unique() -> None:
    codes = {generate_certificate_code() for _ in range(200)}
    assert len(codes) == 200
    assert all(normalize_certificate_code(code) == code for code in codes)


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        ("abcd-efgh-jkmn", "ABCD-EFGH-JKMN"),
        ("  ABCDEFGHJKMN ", "ABCD-EFGH-JKMN"),
        ("abcd efgh jkmn", "ABCD-EFGH-JKMN"),
        ("ABCD-EFGH-JKM", None),
        ("ABCD-EFGH-JKMO", None),  # O is outside the unambiguous alphabet
        ("ABCD-EFGH-JKM1", None),
        ("'; drop table--", None),
    ],
)
def test_normalize_certificate_code(raw: str, expected: str | None) -> None:
    assert normalize_certificate_code(raw) == expected


def test_display_formatting() -> None:
    assert format_altitude(3810) == "3,810 m"
    assert format_altitude(None) is None
    assert format_date_range(date(2026, 12, 4), date(2026, 12, 4)) == "4 December 2026"
    assert format_date_range(date(2026, 12, 4), date(2026, 12, 7)) == "4–7 December 2026"
    assert format_date_range(date(2026, 12, 30), date(2027, 1, 2)) == "30 Dec 2026 – 2 Jan 2027"


# ---------------------------------------------------------------- completion


@pytest.mark.asyncio
async def test_completion_issues_one_certificate_per_traveller(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.OPERATIONS_MANAGER)
    booking, _ = await _booking(client, db_session, travelers=TRAVELERS)

    res = await client.patch(_status_url(booking), json=COMPLETE, headers=headers)
    assert res.status_code == 200, res.text
    assert res.json()["status"] == "COMPLETED"

    certs = (
        (await db_session.execute(select(TrekCertificate).order_by(TrekCertificate.traveler_name)))
        .scalars()
        .all()
    )
    assert [c.traveler_name for c in certs] == ["Asha Menon", "Rahul Nair"]
    assert all(c.traveler_id is not None for c in certs)
    assert all(normalize_certificate_code(c.code) == c.code for c in certs)
    assert certs[0].trip_title == "Netravathi Peak"
    assert certs[0].duration_label == "2D/1N"

    audit = await db_session.scalar(
        select(AuditLog).where(AuditLog.action == "booking.status_updated")
    )
    assert audit is not None and audit.details["to"] == "COMPLETED"

    # COMPLETED is terminal.
    again = await client.patch(_status_url(booking), json=COMPLETE, headers=headers)
    assert again.status_code == 409
    cancel = await client.patch(
        _status_url(booking), json={"status": "CANCELLED", "reason": "Test"}, headers=headers
    )
    assert cancel.status_code == 409
    assert await db_session.scalar(select(func.count()).select_from(TrekCertificate)) == 2


@pytest.mark.asyncio
async def test_completion_without_participants_uses_the_lead_name(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.OPERATIONS_MANAGER)
    booking, _ = await _booking(client, db_session)

    res = await client.patch(_status_url(booking), json=COMPLETE, headers=headers)
    assert res.status_code == 200, res.text
    cert = (await db_session.execute(select(TrekCertificate))).scalar_one()
    assert cert.traveler_name == "Asha Menon"
    assert cert.traveler_id is None


@pytest.mark.asyncio
async def test_completion_rules(client: AsyncClient, db_session: AsyncSession) -> None:
    headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.OPERATIONS_MANAGER)

    upcoming, _ = await _booking(client, db_session, ended=False)
    res = await client.patch(_status_url(upcoming), json=COMPLETE, headers=headers)
    assert res.status_code == 409
    assert "ended" in res.json()["error"]["message"]

    upcoming.status = BookingStatus.RESERVED.value
    loaded = await db_session.get(Batch, upcoming.batch_id)
    assert loaded is not None
    loaded.end_date = date.today()  # completing on the last day is allowed...
    loaded.start_date = date.today() - timedelta(days=1)
    await db_session.commit()
    # ...but only from CONFIRMED.
    res = await client.patch(_status_url(upcoming), json=COMPLETE, headers=headers)
    assert res.status_code == 409
    assert await db_session.scalar(select(func.count()).select_from(TrekCertificate)) == 0

    upcoming.status = BookingStatus.CONFIRMED.value
    await db_session.commit()
    res = await client.patch(_status_url(upcoming), json=COMPLETE, headers=headers)
    assert res.status_code == 200, res.text


@pytest.mark.asyncio
async def test_completion_requires_operations_role(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.CONTENT_MANAGER)
    booking, _ = await _booking(client, db_session)
    res = await client.patch(_status_url(booking), json=COMPLETE, headers=headers)
    assert res.status_code == 403


# ---------------------------------------------------------------- PDF download


@pytest.mark.asyncio
async def test_certificate_pdf_download(client: AsyncClient, db_session: AsyncSession) -> None:
    headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.OPERATIONS_MANAGER)
    booking, token = await _booking(client, db_session, travelers=TRAVELERS)
    url = f"/api/public/bookings/{booking.public_reference}/certificate.pdf"

    not_yet = await client.get(url, params={"token": token})
    assert not_yet.status_code == 409

    await client.patch(_status_url(booking), json=COMPLETE, headers=headers)

    assert (await client.get(url)).status_code == 404
    assert (await client.get(url, params={"email": "someone@example.com"})).status_code == 404

    res = await client.get(url, params={"token": token})
    assert res.status_code == 200, res.text
    assert res.headers["content-type"] == "application/pdf"
    assert res.content.startswith(b"%PDF-")
    assert "completion-certificate.pdf" in res.headers["content-disposition"]
    assert res.headers["cache-control"] == "private, no-store"

    by_email = await client.get(
        url.replace(booking.public_reference, booking.public_reference.lower()),
        params={"email": "ASHA@example.com"},
    )
    assert by_email.status_code == 200


@pytest.mark.asyncio
async def test_certificate_html_contains_details_and_verify_link(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.OPERATIONS_MANAGER)
    booking, _ = await _booking(client, db_session, travelers=TRAVELERS)
    await client.patch(_status_url(booking), json=COMPLETE, headers=headers)
    certs = list((await db_session.execute(select(TrekCertificate))).scalars().all())
    certs[0].max_altitude_m = 1850

    html = render_certificates_html(certs, site_title="Raw Escape", for_pdf=False)
    assert "Asha Menon" in html and "Rahul Nair" in html
    assert "Netravathi Peak" in html
    assert "1,850 m" in html
    assert f"/verify-certificate/{certs[0].code}" in html
    assert "data:image/svg+xml" in html  # QR code


# ---------------------------------------------------------------- public verification


@pytest.mark.asyncio
async def test_public_verification(client: AsyncClient, db_session: AsyncSession) -> None:
    headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.OPERATIONS_MANAGER)
    booking, _ = await _booking(client, db_session)
    await client.patch(_status_url(booking), json=COMPLETE, headers=headers)
    cert = (await db_session.execute(select(TrekCertificate))).scalar_one()

    res = await client.get(f"/api/public/certificates/{cert.code.lower()}")
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["code"] == cert.code
    assert body["travelerName"] == "Asha Menon"
    assert body["tripTitle"] == "Netravathi Peak"
    assert body["durationLabel"] == "2D/1N"
    # No booking or contact details leak through verification.
    assert not {"leadEmail", "leadPhone", "bookingId", "publicReference"} & body.keys()
    assert "asha@example.com" not in res.text

    assert (await client.get("/api/public/certificates/ABCD-EFGH-JKMN")).status_code == 404
    assert (await client.get("/api/public/certificates/not-a-code")).status_code == 404


@pytest.mark.asyncio
async def test_public_verification_is_rate_limited(
    client: AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    settings = certificate_service.get_settings()
    monkeypatch.setattr(settings, "certificate_verify_rate_limit_max_attempts", 2)
    certificate_verify_rate_limiter.reset()
    for _ in range(2):
        assert (await client.get("/api/public/certificates/ABCD-EFGH-JKMN")).status_code == 404
    res = await client.get("/api/public/certificates/ABCD-EFGH-JKMN")
    assert res.status_code == 429


# ---------------------------------------------------------------- trip altitude


@pytest.mark.asyncio
async def test_trip_max_altitude_is_managed_and_public(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.CONTENT_MANAGER)
    batch = await _batch(db_session)
    url = f"/api/admin/trips/{batch.trip_id}"

    bad = await client.patch(url, json={"maxAltitudeM": 9001}, headers=headers)
    assert bad.status_code == 422
    res = await client.patch(url, json={"maxAltitudeM": 3810}, headers=headers)
    assert res.status_code == 200, res.text
    assert res.json()["maxAltitudeM"] == 3810

    detail = (await client.get("/api/public/trips/netravathi-peak")).json()
    assert detail["maxAltitudeM"] == 3810

    cleared = await client.patch(url, json={"maxAltitudeM": None}, headers=headers)
    assert cleared.json()["maxAltitudeM"] is None
