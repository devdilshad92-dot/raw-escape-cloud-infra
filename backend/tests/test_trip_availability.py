"""Seasonal trip availability: ACTIVE, SEASONALLY_CLOSED (browsable, not bookable), HIDDEN."""

from datetime import date, timedelta

import pytest
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import AdminRoleSlug, Batch, Booking, BookingStatus, SiteSettings, Trip
from tests.contacts import LEAD_CONTACT
from tests.test_promo_codes import _auth_headers

BOOKING_BODY = {
    "seatCount": 1,
    "leadName": "Asha Nair",
    "leadEmail": "asha@example.com",
    "leadPhone": "+919845000011",
    "travelers": [{"fullName": "Asha Nair", **LEAD_CONTACT}],
}


async def _seed(db: AsyncSession, status: str = "ACTIVE", **trip_fields: object) -> Batch:
    db.add(SiteSettings(site_title="Raw Escape", tagline="", footer_summary=""))
    trip = Trip(
        slug="season-trek",
        title="Season Trek",
        location_summary="Munnar",
        duration_label="2D/1N",
        difficulty="Easy",
        base_price_inr=3000,
        cover_image_url="https://example.com/s.jpg",
        cover_image_alt="Season",
        availability_status=status,
        **trip_fields,
    )
    batch = Batch(
        trip=trip,
        batch_code="Batch #1",
        start_date=date.today() + timedelta(days=20),
        end_date=date.today() + timedelta(days=21),
        price_inr=3000,
        total_seats=10,
        status="OPEN",
        is_published=True,
    )
    db.add_all([trip, batch])
    await db.commit()
    await db.refresh(batch)
    return batch


@pytest.mark.asyncio
async def test_seasonally_closed_trip_is_browsable_but_refuses_bookings(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    batch = await _seed(
        db_session,
        "SEASONALLY_CLOSED",
        reopens_label="Reopens October 2027",
        seasonal_notice="Monsoon closure.",
    )

    listed = (await client.get("/api/public/trips")).json()
    assert [t["slug"] for t in listed] == ["season-trek"]
    assert listed[0]["availabilityStatus"] == "SEASONALLY_CLOSED"
    assert listed[0]["upcomingBatchesCount"] == 0

    detail = await client.get("/api/public/trips/season-trek")
    assert detail.status_code == 200
    body = detail.json()
    assert body["reopensLabel"] == "Reopens October 2027"
    assert body["seasonalNotice"] == "Monsoon closure."
    assert body["batches"] == []

    landing = (await client.get("/api/public/batches")).json()
    assert landing == []

    reserve = await client.post(
        "/api/public/bookings", json={**BOOKING_BODY, "batchId": str(batch.id)}
    )
    assert reserve.status_code == 409
    assert "Reopens October 2027" in reserve.json()["error"]["message"]

    quote = await client.post(
        "/api/public/pricing/quote", json={"batchId": str(batch.id), "seatCount": 1}
    )
    assert quote.status_code == 409

    waitlist = await client.post(
        f"/api/public/batches/{batch.id}/waitlist",
        json={"name": "Asha", "email": "asha@example.com", "seatsRequested": 1},
    )
    assert waitlist.status_code in {409, 422}


@pytest.mark.asyncio
async def test_hidden_trip_disappears_but_existing_bookings_still_resolve(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    batch = await _seed(db_session)
    db_session.add(
        Booking(
            public_reference="RE-HIDE0001",
            batch_id=batch.id,
            status=BookingStatus.CONFIRMED.value,
            seat_count=1,
            unit_price_inr=3000,
            subtotal_inr=3000,
            total_amount_inr=3000,
            upfront_amount_inr=3000,
            lead_name="Asha Nair",
            lead_email="asha@example.com",
            lead_phone="+919845000011",
        )
    )
    await db_session.commit()

    headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.CONTENT_MANAGER)
    trip_id = (await client.get("/api/admin/trips", headers=headers)).json()[0]["id"]
    hide = await client.patch(
        f"/api/admin/trips/{trip_id}",
        json={"availabilityStatus": "HIDDEN"},
        headers=headers,
    )
    assert hide.status_code == 200, hide.text
    assert hide.json()["availabilityStatus"] == "HIDDEN"

    assert (await client.get("/api/public/trips")).json() == []
    assert (await client.get("/api/public/trips", params={"search": "Season"})).json() == []
    assert (await client.get("/api/public/trips/season-trek")).status_code == 404
    assert "season-trek" not in (await client.get("/sitemap.xml")).text
    reserve = await client.post(
        "/api/public/bookings", json={**BOOKING_BODY, "batchId": str(batch.id)}
    )
    assert reserve.status_code == 404

    # The traveller's pass still loads for a hidden trip.
    pass_res = await client.get(
        "/api/public/bookings/RE-HIDE0001", params={"email": "asha@example.com"}
    )
    assert pass_res.status_code == 200
    assert pass_res.json()["batch"]["tripTitle"] == "Season Trek"


@pytest.mark.asyncio
async def test_admin_season_fields_are_validated_and_cleared(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    await _seed(db_session)
    headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.CONTENT_MANAGER)
    trip_id = (await client.get("/api/admin/trips", headers=headers)).json()[0]["id"]
    url = f"/api/admin/trips/{trip_id}"

    closed = await client.patch(
        url,
        json={
            "availabilityStatus": "SEASONALLY_CLOSED",
            "reopensLabel": "  Reopens   Oct 2027 ",
            "seasonalNotice": "",
        },
        headers=headers,
    )
    assert closed.status_code == 200, closed.text
    assert closed.json()["reopensLabel"] == "Reopens Oct 2027"
    assert closed.json()["seasonalNotice"] is None

    assert (
        await client.patch(url, json={"availabilityStatus": "PAUSED"}, headers=headers)
    ).status_code == 422
    assert (
        await client.patch(url, json={"reopensLabel": "x" * 81}, headers=headers)
    ).status_code == 422

    reopened = await client.patch(
        url, json={"availabilityStatus": "ACTIVE", "reopensLabel": None}, headers=headers
    )
    assert reopened.json()["availabilityStatus"] == "ACTIVE"
    assert reopened.json()["reopensLabel"] is None


@pytest.mark.asyncio
async def test_admin_trip_response_includes_gallery_for_editing(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    gallery = [{"url": "/media/carousel/a.webp", "alt": "Ridge", "caption": None}]
    await _seed(db_session, gallery_images=gallery)
    headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.CONTENT_MANAGER)
    trip = (await client.get("/api/admin/trips", headers=headers)).json()[0]
    assert trip["galleryImages"] == gallery

    reordered = [{"url": "https://example.com/b.jpg", "alt": "Camp", "caption": "Day 1"}, *gallery]
    res = await client.patch(
        f"/api/admin/trips/{trip['id']}", json={"galleryImages": reordered}, headers=headers
    )
    assert res.status_code == 200, res.text
    assert [img["alt"] for img in res.json()["galleryImages"]] == ["Camp", "Ridge"]
