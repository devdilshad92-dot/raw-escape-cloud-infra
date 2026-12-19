"""Tests for CMS Squad Referral settings, auto-generated codes, and checkout redemption."""

from datetime import date, timedelta

import pytest
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import AdminRoleSlug, Batch, SiteSettings, Trip
from tests.contacts import LEAD_CONTACT
from tests.test_promo_codes import _auth_headers


async def _seed_batch(db: AsyncSession, *, price_inr: int = 2500) -> Batch:
    trip = Trip(
        slug="squad-trek",
        title="Squad Summit Trek",
        location_summary="Wayanad",
        duration_label="2D/1N",
        difficulty="Moderate",
        base_price_inr=price_inr,
        cover_image_url="https://example.com/squad.jpg",
        cover_image_alt="Squad Trek",
        is_published=True,
    )
    db.add(trip)
    await db.flush()
    batch = Batch(
        trip_id=trip.id,
        batch_code="Batch #99",
        start_date=date.today() + timedelta(days=10),
        end_date=date.today() + timedelta(days=12),
        price_inr=price_inr,
        total_seats=20,
        status="OPEN",
        is_published=True,
    )
    db.add(batch)
    await db.commit()
    await db.refresh(batch)
    return batch


@pytest.mark.asyncio
async def test_squad_referral_settings_default_and_admin_update(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    db_session.add(SiteSettings(site_title="Raw Escape", tagline="", footer_summary=""))
    await db_session.commit()

    pub = (await client.get("/api/public/settings")).json()
    assert pub["enableSquadReferrals"] is True
    assert pub["referralDiscountInr"] == 250

    headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.CONTENT_MANAGER)
    upd = await client.put(
        "/api/admin/settings",
        json={
            "siteTitle": "Raw Escape",
            "enableSquadReferrals": True,
            "referralDiscountInr": 400,
        },
        headers=headers,
    )
    assert upd.status_code == 200
    assert upd.json()["referralDiscountInr"] == 400

    bad = await client.put(
        "/api/admin/settings",
        json={"siteTitle": "Raw Escape", "referralDiscountInr": -10},
        headers=headers,
    )
    assert bad.status_code == 422


@pytest.mark.asyncio
async def test_confirmed_booking_generates_squad_code_and_friend_redeems_discount(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    db_session.add(
        SiteSettings(
            site_title="Raw Escape",
            tagline="",
            footer_summary="",
            enable_squad_referrals=True,
            referral_discount_inr=300,
        )
    )
    batch = await _seed_batch(db_session, price_inr=2500)

    # First booking is RESERVED -> no squad referral code yet
    res1 = await client.post(
        "/api/public/bookings",
        json={
            "batchId": str(batch.id),
            "seatCount": 1,
            "leadName": "Aarav Menon",
            "leadEmail": "aarav@example.com",
            "leadPhone": "+919845000001",
            "travelers": [{"fullName": "Aarav Menon", **LEAD_CONTACT}],
        },
    )
    assert res1.status_code == 201, res1.text
    bk1 = res1.json()
    assert bk1["squadReferralCode"] is None

    # Admin confirms booking -> generates SQUAD-XXXXXX code automatically
    ops_headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.OPERATIONS_MANAGER)
    conf = await client.patch(
        f"/api/admin/bookings/{bk1['id']}/status",
        json={"status": "CONFIRMED", "reason": "Offline settlement verified"},
        headers=ops_headers,
    )
    assert conf.status_code == 200, conf.text

    lookup1 = await client.get(
        f"/api/public/bookings/{bk1['publicReference']}",
        params={"token": bk1["lookupToken"]},
    )
    assert lookup1.status_code == 200
    squad_code = lookup1.json()["squadReferralCode"]
    assert squad_code and squad_code.startswith("SQUAD-")

    # Friend quotes price using squad code (both explicit referralCode & promoCode work)
    quote = await client.post(
        "/api/public/pricing/quote",
        json={"batchId": str(batch.id), "seatCount": 1, "promoCode": squad_code},
    )
    assert quote.status_code == 200
    q_data = quote.json()
    assert q_data["referralCode"] == squad_code
    assert q_data["referralDiscountInr"] == 300
    assert q_data["totalInr"] == 2200

    # A promo code and a referral code together are rejected (one discount code per booking).
    stacked = await client.post(
        "/api/public/pricing/quote",
        json={
            "batchId": str(batch.id),
            "seatCount": 1,
            "promoCode": "MONSOON10",
            "referralCode": squad_code,
        },
    )
    assert stacked.status_code == 422
    assert stacked.json()["error"]["code"] == "discount_codes_conflict"

    # Self-referral attempt is blocked
    self_ref = await client.post(
        "/api/public/bookings",
        json={
            "batchId": str(batch.id),
            "seatCount": 1,
            "leadName": "Aarav Menon",
            "leadEmail": "aarav@example.com",
            "leadPhone": "+919845000001",
            "referralCode": squad_code,
            "travelers": [{"fullName": "Aarav Menon", **LEAD_CONTACT}],
        },
    )
    assert self_ref.status_code == 422

    # Friend applies referral code on reservation and saves ₹300
    res2 = await client.post(
        "/api/public/bookings",
        json={
            "batchId": str(batch.id),
            "seatCount": 1,
            "leadName": "Friend Trekker",
            "leadEmail": "friend@example.com",
            "leadPhone": "+919845000002",
            "referralCode": squad_code,
            "travelers": [{"fullName": "Friend Trekker", **LEAD_CONTACT}],
        },
    )
    assert res2.status_code == 201, res2.text
    bk2 = res2.json()
    assert bk2["referralCodeUsed"] == squad_code
    assert bk2["referralDiscountInr"] == 300
    assert bk2["totalAmountInr"] == 2200

