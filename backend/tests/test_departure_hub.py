"""Booking-pass departure hub: meeting point, emergency contacts and CMS settings."""

from datetime import date, timedelta
from typing import Any

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.models import AdminRoleSlug, Batch, Booking, BookingStatus, SiteSettings, Traveler, Trip
from app.schemas.public import DEFAULT_DEPARTURE_HUB, resolve_departure_hub
from tests.test_promo_codes import _auth_headers
from tests.trail_details import TRAIL_DETAILS

EMAIL = "asha@example.com"
REF = "RE-HUB00001"
PICKUPS = [
    {
        "name": "Bengaluru",
        "time": "9:00 PM",
        "location": "Majestic",
        "latitude": 12.97,
        "longitude": 77.57,
    },
    {"name": "Mysuru", "time": "11:30 PM", "location": None},
]


async def _booking(
    db: AsyncSession,
    *,
    status: str = BookingStatus.CONFIRMED.value,
    starts_in_days: int = 10,
    pickup_point: str | None = "Bengaluru • 9:00 PM",
) -> tuple[Booking, list[Traveler]]:
    trip = Trip(
        slug="hub-trek",
        title="Hub Trek",
        location_summary="Chikmagalur",
        duration_label="2D/1N",
        base_price_inr=2599,
        cover_image_url="https://example.com/c.jpg",
        cover_image_alt="Cover",
        pickup_points=PICKUPS,
    )
    start = date.today() + timedelta(days=starts_in_days)
    batch = Batch(
        trip=trip,
        batch_code="Batch #9",
        start_date=start,
        end_date=start + timedelta(days=1),
        price_inr=2599,
        total_seats=10,
        booked_seats=2,
        status="OPEN",
        is_published=True,
    )
    booking = Booking(
        public_reference=REF,
        batch=batch,
        status=status,
        seat_count=2,
        unit_price_inr=2599,
        subtotal_inr=5198,
        total_amount_inr=5198,
        upfront_amount_inr=5198,
        lead_name="Asha",
        lead_email=EMAIL,
        lead_phone="+919800000001",
        pickup_point=pickup_point,
    )
    travelers = [
        Traveler(booking=booking, full_name="Asha"),
        Traveler(
            booking=booking,
            full_name="Ravi",
            emergency_contact_name="Old Contact",
            emergency_contact_phone="+91 90000 00000",
        ),
    ]
    db.add_all([trip, batch, booking, *travelers])
    await db.commit()
    return booking, travelers


def _url(email: str | None = EMAIL) -> str:
    query = f"?email={email}" if email else ""
    return f"/api/public/bookings/{REF}/emergency-contacts{query}"


def _contacts(travelers: list[Traveler], **override: Any) -> dict[str, Any]:
    return {
        "contacts": [
            {
                "travelerId": str(travelers[0].id),
                "name": "  Meena   Rao ",
                "phone": "+91 98450 12345",
                "relationship": " Mother ",
            },
            {
                "travelerId": str(travelers[1].id),
                "name": "Kiran",
                "phone": "080-2222-3333",
                "relationship": "Friend",
                **override,
            },
        ]
    }


@pytest.mark.asyncio
async def test_booking_returns_the_matching_meeting_point(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    await _booking(db_session)
    body = (await client.get(f"/api/public/bookings/{REF}?email={EMAIL}")).json()
    assert body["meetingPoint"] == {
        "name": "Bengaluru",
        "time": "9:00 PM",
        "location": "Majestic",
        "latitude": 12.97,
        "longitude": 77.57,
    }


@pytest.mark.asyncio
async def test_meeting_point_is_null_without_a_match(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    await _booking(db_session, pickup_point="Somewhere else")
    body = (await client.get(f"/api/public/bookings/{REF}?email={EMAIL}")).json()
    assert body["meetingPoint"] is None


@pytest.mark.asyncio
async def test_owner_adds_emergency_contacts(client: AsyncClient, db_session: AsyncSession) -> None:
    _, travelers = await _booking(db_session)
    res = await client.put(_url(), json=_contacts(travelers))
    assert res.status_code == 200, res.text
    by_name = {t["fullName"]: t for t in res.json()["travelers"]}
    assert by_name["Asha"]["emergencyContactName"] == "Meena Rao"
    assert by_name["Asha"]["emergencyContactPhone"] == "+91 98450 12345"
    assert by_name["Asha"]["emergencyContactRelationship"] == "Mother"
    assert by_name["Ravi"]["emergencyContactName"] == "Kiran"

    ravi_id = travelers[1].id
    db_session.expire_all()
    stored = await db_session.scalar(select(Traveler).where(Traveler.id == ravi_id))
    assert stored is not None and stored.emergency_contact_phone == "080-2222-3333"


@pytest.mark.asyncio
async def test_strangers_cannot_change_contacts(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _, travelers = await _booking(db_session)
    assert (await client.put(_url(None), json=_contacts(travelers))).status_code == 404
    assert (
        await client.put(_url("someone@example.com"), json=_contacts(travelers))
    ).status_code == 404
    other = await client.put(
        _url(),
        json={
            "contacts": [
                {
                    "travelerId": "00000000-0000-0000-0000-000000000001",
                    "name": "Kiran",
                    "phone": "9845012345",
                    "relationship": "Friend",
                }
            ]
        },
    )
    assert other.status_code == 404


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("status", "starts_in_days"),
    [
        (BookingStatus.PAYMENT_PENDING.value, 10),
        (BookingStatus.CANCELLED.value, 10),
        (BookingStatus.CONFIRMED.value, 0),
        (BookingStatus.CONFIRMED.value, -2),
    ],
)
async def test_contacts_need_a_confirmed_booking_before_departure(
    client: AsyncClient, db_session: AsyncSession, status: str, starts_in_days: int
) -> None:
    _, travelers = await _booking(db_session, status=status, starts_in_days=starts_in_days)
    assert (await client.put(_url(), json=_contacts(travelers))).status_code == 409


@pytest.mark.asyncio
async def test_invalid_contacts_are_rejected(client: AsyncClient, db_session: AsyncSession) -> None:
    _, travelers = await _booking(db_session)
    one = str(travelers[0].id)
    bad_bodies = (
        _contacts(travelers, phone="call me"),
        _contacts(travelers, phone="12345"),
        _contacts(travelers, name="K"),
        _contacts(travelers, relationship=" "),
        {"contacts": []},
        {
            "contacts": [
                {"travelerId": one, "name": "Kiran", "phone": "9845012345", "relationship": "Aunt"},
                {"travelerId": one, "name": "Kiran", "phone": "9845012345", "relationship": "Aunt"},
            ]
        },
    )
    for body in bad_bodies:
        assert (await client.put(_url(), json=body)).status_code == 422, body


@pytest.mark.asyncio
async def test_contact_updates_are_rate_limited(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _, travelers = await _booking(db_session)
    limit = get_settings().booking_update_rate_limit_max_attempts
    for _ in range(limit):
        assert (await client.put(_url(), json=_contacts(travelers))).status_code == 200
    assert (await client.put(_url(), json=_contacts(travelers))).status_code == 429


@pytest.mark.asyncio
async def test_admin_trip_pickups_validate_coordinates(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.SUPER_ADMIN)
    trip = {
        "slug": "pickup-trek",
        "title": "Pickup Trek",
        "locationSummary": "Coorg",
        "durationLabel": "2D/1N",
        "basePriceInr": 2599,
        "coverImageUrl": "https://example.com/c.jpg",
        "coverImageAlt": "Cover",
        **TRAIL_DETAILS,
    }
    half = {**trip, "pickupPoints": [{"name": "A", "time": "9 PM", "latitude": 12.9}]}
    assert (await client.post("/api/admin/trips", json=half, headers=headers)).status_code == 422
    full = {
        **trip,
        "pickupPoints": [{"name": "A", "time": "9 PM", "latitude": 12.9, "longitude": 77.5}],
    }
    assert (await client.post("/api/admin/trips", json=full, headers=headers)).status_code == 201
    detail = (await client.get("/api/public/trips/pickup-trek")).json()
    assert detail["pickupPoints"][0]["longitude"] == 77.5


@pytest.mark.asyncio
async def test_hub_settings_default_and_admin_edits(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    db_session.add(SiteSettings(site_title="Raw Escape", tagline="", footer_summary=""))
    await db_session.commit()
    hub = (await client.get("/api/public/settings")).json()["departureHub"]
    assert hub["enabled"] is True
    assert hub["countdownHeading"] == "Countdown to departure"

    headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.CONTENT_MANAGER)
    edited = {
        **{
            key: value
            for key, value in resolve_departure_hub(None).model_dump(by_alias=True).items()
        },
        "enabled": False,
        "icsLabel": "  Get   the invite ",
    }
    res = await client.put(
        "/api/admin/settings",
        json={"siteTitle": "Raw Escape", "departureHub": edited},
        headers=headers,
    )
    assert res.status_code == 200, res.text
    assert res.json()["departureHub"]["icsLabel"] == "Get the invite"
    assert res.json()["departureHub"]["enabled"] is False

    res = await client.put(
        "/api/admin/settings",
        json={"siteTitle": "Raw Escape", "departureHub": {**edited, "contactsSaveLabel": ""}},
        headers=headers,
    )
    assert res.status_code == 422


def test_invalid_stored_hub_falls_back_to_defaults() -> None:
    assert resolve_departure_hub({"enabled": False}).ics_label == DEFAULT_DEPARTURE_HUB["ics_label"]
