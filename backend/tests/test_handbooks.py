"""Travel handbook: who may download it, what it says and what it must never say."""

import pytest
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import AdminRoleSlug, Batch, Booking, BookingStatus, SiteSettings, Trip
from app.schemas.brochure import HandbookCopySchema, resolve_handbook_copy
from app.services.brochure import service as brochure_service
from tests.test_certificates import TRAVELERS, _booking
from tests.test_promo_codes import _auth_headers

SECRET = "Supplier Contact Inn"


def _url(reference: str) -> str:
    return f"/api/public/bookings/{reference}/handbook.pdf"


@pytest.fixture
def printed(monkeypatch: pytest.MonkeyPatch) -> list[str]:
    """The HTML of every document, in place of a real PDF render."""
    pages: list[str] = []

    async def capture(html: str, profile: str = "standard") -> bytes:
        pages.append(html)
        return b"%PDF-test"

    monkeypatch.setattr(brochure_service, "_to_pdf", capture)
    return pages


async def _prepare(db: AsyncSession, booking: Booking) -> None:
    batch = await db.get(Batch, booking.batch_id)
    assert batch is not None
    trip = await db.get(Trip, batch.trip_id)
    assert trip is not None
    trip.pickup_points = [{"name": "Kozhikode", "time": "9:00 PM", "location": "KSRTC stand"}]
    trip.packing_list = [{"category": "Clothing", "items": ["Rain jacket"]}]
    trip.how_to_reach = {"train": "Kozhikode station is 2 km away."}
    trip.hotel_details = [
        {"city": "Kudremukh", "nights": 1, "propertyName": SECRET, "propertyCategory": "Homestay"}
    ]
    booking.pickup_point = "Kozhikode • 9:00 PM"
    booking.notes = "Internal: difficult customer"
    booking.medical_notes = "Asthma"
    db.add(
        SiteSettings(
            site_title="Raw Escape",
            handbook_copy={
                "title": "Trail notes",
                "safetyNotes": ["Walk with the group."],
                "emergencyContacts": [{"label": "Base camp", "phone": "+91 98000 00000"}],
            },
        )
    )
    await db.commit()


def test_handbook_copy_has_no_made_up_safety_details() -> None:
    copy = resolve_handbook_copy(None)
    assert copy.safety_notes == [] and copy.emergency_contacts == []
    assert resolve_handbook_copy({"title": " "}).title == copy.title
    assert resolve_handbook_copy({"emergencyContacts": [{"label": "x"}]}) == HandbookCopySchema()
    stored = HandbookCopySchema(
        emergency_contacts=[{"label": "Base", "phone": "112"}],  # type: ignore[list-item]
    )
    assert resolve_handbook_copy(stored.model_dump()) == stored
    assert resolve_handbook_copy(stored.model_dump(by_alias=True)) == stored


@pytest.mark.asyncio
async def test_handbook_content(
    client: AsyncClient, db_session: AsyncSession, printed: list[str]
) -> None:
    booking, token = await _booking(client, db_session, ended=False, travelers=TRAVELERS)
    await _prepare(db_session, booking)
    res = await client.get(_url(booking.public_reference), headers={"X-Booking-Token": token})
    assert res.status_code == 200, res.text
    assert res.headers["cache-control"] == "private, no-store"
    html = printed[-1]
    for wanted in (
        "Trail notes for Asha Menon",
        "Rahul Nair",
        "Kozhikode, 9:00 PM, KSRTC stand",
        "Rain jacket",
        "Kozhikode station is 2 km away.",
        "Walk with the group.",
        "+91 98000 00000",
        "Homestay",
        booking.public_reference,
    ):
        assert wanted in html, wanted
    for secret in ("₹", SECRET, "Internal:", "Asthma", booking.lead_email, booking.lead_phone):
        assert secret not in html, secret


@pytest.mark.asyncio
async def test_handbook_is_for_the_holder_of_a_confirmed_booking(
    client: AsyncClient, db_session: AsyncSession, printed: list[str]
) -> None:
    booking, token = await _booking(
        client, db_session, ended=False, status=BookingStatus.PAYMENT_PENDING
    )
    url = _url(booking.public_reference)
    assert (await client.get(url)).status_code == 404
    assert (await client.get(url, headers={"X-Booking-Token": "wrong"})).status_code == 404
    assert (await client.get(_url("RE-NOPE"))).status_code == 404
    assert (await client.get(url, headers={"X-Booking-Token": token})).status_code == 409
    for status in (BookingStatus.CANCELLED, BookingStatus.REFUNDED, BookingStatus.EXPIRED):
        booking.status = status.value
        await db_session.commit()
        assert (await client.get(url, headers={"X-Booking-Token": token})).status_code == 409
    assert printed == []

    booking.status = BookingStatus.PARTIALLY_REFUNDED.value
    await db_session.commit()
    assert (await client.get(url, headers={"X-Booking-Token": token})).status_code == 200


@pytest.mark.asyncio
async def test_admin_handbook_permissions_and_real_render(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    booking, _ = await _booking(client, db_session, ended=False)
    url = f"/api/admin/bookings/{booking.id}/handbook.pdf"
    assert (await client.get(url)).status_code == 401
    content = await _auth_headers(db_session, role_slug=AdminRoleSlug.CONTENT_MANAGER)
    assert (await client.get(url, headers=content)).status_code == 403
    ops = await _auth_headers(db_session, role_slug=AdminRoleSlug.OPERATIONS_MANAGER)
    res = await client.get(url, headers=ops)
    assert res.status_code == 200, res.text
    assert res.content.startswith(b"%PDF")
    assert "travel-handbook.pdf" in res.headers["content-disposition"]
