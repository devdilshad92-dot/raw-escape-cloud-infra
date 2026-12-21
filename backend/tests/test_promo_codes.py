"""Promo codes and trip group discounts: pricing rules, admin CRUD, quotes, and reservations."""

from datetime import UTC, date, datetime, timedelta
from types import SimpleNamespace
from typing import Any

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.security import create_access_token, hash_password
from app.models import AdminRoleSlug, AdminUser, AuditLog, Batch, Booking, PromoCode, Trip
from app.services.admin_auth import ensure_default_roles
from app.services.pricing import PromoCodeError, calculate_price, normalize_promo_code
from tests.trail_details import TRAIL_DETAILS

PROMOS_URL = "/api/admin/promo-codes"
QUOTE_URL = "/api/public/pricing/quote"
BOOKINGS_URL = "/api/public/bookings"


# ---------------------------------------------------------------- fixtures


async def _auth_headers(
    db: AsyncSession, *, role_slug: AdminRoleSlug, can_view_devops: bool = False
) -> dict[str, str]:
    roles = await ensure_default_roles(db)
    role = roles[role_slug.value]
    suffix = "-devops" if can_view_devops else ""
    user = AdminUser(
        email=f"{role_slug.value}{suffix}@rawescape.in",
        full_name=role.name,
        password_hash=hash_password("AdminPass123!"),
        role_id=role.id,
        can_view_devops=can_view_devops,
    )
    db.add(user)
    await db.commit()
    token, _ = create_access_token(
        subject=str(user.id),
        role=role.slug,
        permissions=list(role.permissions or []),
    )
    return {"Authorization": f"Bearer {token}"}


async def _batch(
    db: AsyncSession,
    *,
    slug: str = "netravathi-peak",
    price: int = 2500,
    seats: int = 20,
    group_min: int | None = None,
    group_percent: int | None = None,
    published: bool = True,
) -> Batch:
    trip = Trip(
        slug=slug,
        title=slug.replace("-", " ").title(),
        location_summary="Western Ghats",
        duration_label="2D/1N",
        difficulty="Moderate",
        base_price_inr=price,
        cover_image_url="https://example.com/cover.jpg",
        cover_image_alt="Cover",
        group_discount_min_seats=group_min,
        group_discount_percent=group_percent,
        is_published=published,
    )
    batch = Batch(
        trip=trip,
        batch_code=f"{slug[:6].upper()}-01",
        start_date=date.today() + timedelta(days=10),
        end_date=date.today() + timedelta(days=11),
        price_inr=price,
        total_seats=seats,
        booked_seats=0,
        reserved_seats=0,
        status="OPEN",
        is_published=True,
    )
    db.add_all([trip, batch])
    await db.commit()
    await db.refresh(batch)
    return batch


async def _promo(db: AsyncSession, **overrides: Any) -> PromoCode:
    values: dict[str, Any] = {
        "code": "MONSOON10",
        "discount_type": "PERCENT",
        "discount_value": 10,
        "min_seats": 1,
        "is_active": True,
    }
    trips = overrides.pop("trips", [])
    values.update(overrides)
    promo = PromoCode(**values, trips=trips)
    db.add(promo)
    await db.commit()
    await db.refresh(promo)
    return promo


def _booking_payload(batch: Batch, **overrides: Any) -> dict[str, Any]:
    payload: dict[str, Any] = {
        "batchId": str(batch.id),
        "seatCount": 2,
        "leadName": "Asha Menon",
        "leadEmail": "asha@example.com",
        "leadPhone": "+919800000000",
    }
    payload.update(overrides)
    return payload


# ---------------------------------------------------------------- pure pricing rules


def _trip(group_min: int | None = None, group_percent: int | None = None) -> Any:
    return SimpleNamespace(group_discount_min_seats=group_min, group_discount_percent=group_percent)


def _promo_obj(**values: Any) -> Any:
    base = {"code": "X", "discount_type": "PERCENT", "discount_value": 10, "max_discount_inr": None}
    base.update(values)
    return SimpleNamespace(**base)


def test_price_without_discounts() -> None:
    price = calculate_price(unit_price_inr=2599, seat_count=3, trip=_trip())
    assert (price.subtotal_inr, price.group_discount_inr, price.promo_discount_inr) == (
        7797,
        0,
        0,
    )
    assert price.total_inr == 7797
    assert price.group_discount_percent is None


def test_group_discount_starts_at_threshold_and_rounds_down() -> None:
    trip = _trip(group_min=4, group_percent=7)
    assert calculate_price(unit_price_inr=2599, seat_count=3, trip=trip).group_discount_inr == 0
    price = calculate_price(unit_price_inr=2599, seat_count=4, trip=trip)
    assert price.subtotal_inr == 10396
    assert price.group_discount_percent == 7
    assert price.group_discount_inr == 727  # 727.72 rounded down
    assert price.total_inr == 9669


def test_promo_applies_after_group_discount() -> None:
    price = calculate_price(
        unit_price_inr=2500,
        seat_count=4,
        trip=_trip(group_min=4, group_percent=10),
        promo=_promo_obj(discount_value=10),
    )
    assert price.group_discount_inr == 1000
    assert price.promo_discount_inr == 900  # 10% of 9,000, not of 10,000
    assert price.total_inr == 8100


@pytest.mark.parametrize(
    ("promo", "expected_discount"),
    [
        (_promo_obj(discount_value=20, max_discount_inr=500), 500),
        (_promo_obj(discount_type="FLAT", discount_value=750), 750),
        (_promo_obj(discount_type="FLAT", discount_value=999_999), 4999),
        (_promo_obj(discount_value=90), 4500),
    ],
    ids=["percent-capped", "flat", "flat-never-below-1-rupee", "percent-max"],
)
def test_promo_discount_variants(promo: Any, expected_discount: int) -> None:
    price = calculate_price(unit_price_inr=2500, seat_count=2, trip=_trip(), promo=promo)
    assert price.promo_discount_inr == expected_discount
    assert price.total_inr == 5000 - expected_discount
    assert price.total_inr >= 1


@pytest.mark.parametrize("raw", ["", "ab", "has space", "emoji🙂", "X" * 33, "-LEADING"])
def test_malformed_codes_are_rejected(raw: str) -> None:
    with pytest.raises(PromoCodeError):
        normalize_promo_code(raw)


def test_codes_are_case_insensitive() -> None:
    assert normalize_promo_code("  monsoon-10 ") == "MONSOON-10"


# ---------------------------------------------------------------- admin CRUD


def _promo_body(**overrides: Any) -> dict[str, Any]:
    body: dict[str, Any] = {"code": "monsoon10", "discountType": "PERCENT", "discountValue": 10}
    body.update(overrides)
    return body


@pytest.mark.asyncio
async def test_promo_admin_requires_operations_or_finance(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    assert (await client.get(PROMOS_URL)).status_code == 401
    content = await _auth_headers(db_session, role_slug=AdminRoleSlug.CONTENT_MANAGER)
    assert (await client.get(PROMOS_URL, headers=content)).status_code == 403
    assert (await client.post(PROMOS_URL, headers=content, json=_promo_body())).status_code == 403

    for index, role in enumerate(
        (
            AdminRoleSlug.OPERATIONS_MANAGER,
            AdminRoleSlug.FINANCE_MANAGER,
            AdminRoleSlug.SUPER_ADMIN,
        )
    ):
        headers = await _auth_headers(db_session, role_slug=role)
        created = await client.post(
            PROMOS_URL, headers=headers, json=_promo_body(code=f"code-{index}")
        )
        assert created.status_code == 201, created.text
        assert (await client.get(PROMOS_URL, headers=headers)).status_code == 200


@pytest.mark.parametrize(
    "overrides",
    [
        {"code": "no spaces"},
        {"code": "ab"},
        {"discountType": "BOGO"},
        {"discountValue": 0},
        {"discountValue": 91},
        {"discountType": "FLAT", "discountValue": 500, "maxDiscountInr": 100},
        {"minSeats": 21},
        {"startsAt": "2027-01-10T00:00:00Z", "endsAt": "2027-01-09T00:00:00Z"},
        {"maxUses": 0},
    ],
)
@pytest.mark.asyncio
async def test_invalid_promo_codes_are_rejected(
    client: AsyncClient, db_session: AsyncSession, overrides: dict[str, Any]
) -> None:
    headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.FINANCE_MANAGER)
    res = await client.post(PROMOS_URL, headers=headers, json=_promo_body(**overrides))
    assert res.status_code == 422
    assert res.json()["error"]["code"] == "validation_error"


@pytest.mark.asyncio
async def test_promo_crud_lifecycle_and_audit(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.OPERATIONS_MANAGER)
    batch = await _batch(db_session)

    created = await client.post(
        PROMOS_URL,
        headers=headers,
        json=_promo_body(
            description="  Monsoon campaign ",
            maxDiscountInr=800,
            tripIds=[str(batch.trip_id)],
            endsAt="2099-01-01T00:00:00",
        ),
    )
    assert created.status_code == 201
    promo = created.json()
    assert promo["code"] == "MONSOON10"
    assert promo["description"] == "Monsoon campaign"
    assert promo["tripIds"] == [str(batch.trip_id)]
    assert promo["endsAt"].startswith("2099-01-01T00:00:00")
    assert promo["uses"] == 0

    duplicate = await client.post(PROMOS_URL, headers=headers, json=_promo_body(code="Monsoon10"))
    assert duplicate.status_code == 409

    # Merged state: switching to FLAT while maxDiscountInr is still set is a conflict.
    conflict = await client.patch(
        f"{PROMOS_URL}/{promo['id']}", headers=headers, json={"discountType": "FLAT"}
    )
    assert conflict.status_code == 409

    updated = await client.patch(
        f"{PROMOS_URL}/{promo['id']}",
        headers=headers,
        json={"discountType": "FLAT", "discountValue": 500, "maxDiscountInr": None, "tripIds": []},
    )
    assert updated.status_code == 200
    assert updated.json()["discountType"] == "FLAT"
    assert updated.json()["tripIds"] == []

    assert (
        await client.patch(f"{PROMOS_URL}/{promo['id']}", headers=headers, json={"minSeats": None})
    ).status_code == 422

    deleted = await client.delete(f"{PROMOS_URL}/{promo['id']}", headers=headers)
    assert deleted.status_code == 204

    actions = (
        (
            await db_session.execute(
                select(AuditLog.action).where(AuditLog.resource_type == "promo_code")
            )
        )
        .scalars()
        .all()
    )
    assert sorted(actions) == ["promo_code.created", "promo_code.deleted", "promo_code.updated"]


@pytest.mark.asyncio
async def test_used_promo_cannot_be_deleted_and_uses_are_counted(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.FINANCE_MANAGER)
    batch = await _batch(db_session)
    promo = await _promo(db_session)

    reserved = await client.post(BOOKINGS_URL, json=_booking_payload(batch, promoCode="monsoon10"))
    assert reserved.status_code == 201

    listed = (await client.get(PROMOS_URL, headers=headers)).json()
    assert listed[0]["uses"] == 1

    res = await client.delete(f"{PROMOS_URL}/{promo.id}", headers=headers)
    assert res.status_code == 409
    assert "Deactivate" in res.json()["error"]["message"]


# ---------------------------------------------------------------- public quote


@pytest.mark.asyncio
async def test_quote_shows_group_discount_and_promo(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    batch = await _batch(db_session, price=2500, group_min=4, group_percent=10)
    await _promo(db_session, discount_type="FLAT", discount_value=1000)

    plain = (await client.post(QUOTE_URL, json={"batchId": str(batch.id), "seatCount": 3})).json()
    assert plain["subtotalInr"] == 7500
    assert plain["groupDiscountInr"] == 0
    assert plain["groupDiscountMinSeats"] == 4
    assert plain["totalInr"] == 7500

    quote = await client.post(
        QUOTE_URL, json={"batchId": str(batch.id), "seatCount": 4, "promoCode": " monsoon10 "}
    )
    assert quote.status_code == 200
    body = quote.json()
    assert body["groupDiscountPercent"] == 10
    assert body["groupDiscountInr"] == 1000
    assert body["promoCode"] == "MONSOON10"
    assert body["promoDiscountInr"] == 1000
    assert body["promoError"] is None
    assert body["totalInr"] == 8000
    assert body["totalFormatted"] == "₹8,000"


@pytest.mark.asyncio
async def test_quote_reports_inapplicable_codes_without_failing(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    batch = await _batch(db_session)
    other = await _batch(db_session, slug="kodachadri-trek")
    await _promo(db_session, code="GROUP4", min_seats=4)
    await _promo(db_session, code="BIGSPEND", min_subtotal_inr=20000)
    await _promo(db_session, code="PAUSED", is_active=False)
    await _promo(db_session, code="OLDCODE", ends_at=datetime.now(UTC) - timedelta(days=1))
    await _promo(db_session, code="LATER", starts_at=datetime.now(UTC) + timedelta(days=1))
    await _promo(db_session, code="ONLYKODA", trips=[await db_session.get(Trip, other.trip_id)])

    async def promo_error(code: str) -> str | None:
        res = await client.post(
            QUOTE_URL, json={"batchId": str(batch.id), "seatCount": 2, "promoCode": code}
        )
        assert res.status_code == 200
        assert res.json()["promoDiscountInr"] == 0
        assert res.json()["totalInr"] == 5000
        return res.json()["promoError"]

    generic = "This promo code is not valid for this booking."
    for code in ("NOSUCHCODE", "PAUSED", "OLDCODE", "LATER", "ONLYKODA", "bad code!"):
        assert await promo_error(code) == generic, code
    assert await promo_error("GROUP4") == "This promo code needs at least 4 travellers."
    assert await promo_error("BIGSPEND") == (
        "This promo code applies to bookings of ₹20,000 or more."
    )


@pytest.mark.asyncio
async def test_quote_hides_unpublished_trips_and_is_rate_limited(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    hidden = await _batch(db_session, slug="draft-trek", published=False)
    res = await client.post(QUOTE_URL, json={"batchId": str(hidden.id), "seatCount": 1})
    assert res.status_code == 404

    batch = await _batch(db_session)
    limit = get_settings().pricing_quote_rate_limit_max_attempts
    for _ in range(limit - 1):  # the 404 above counted too
        assert (
            await client.post(QUOTE_URL, json={"batchId": str(batch.id), "seatCount": 1})
        ).status_code == 200
    blocked = await client.post(QUOTE_URL, json={"batchId": str(batch.id), "seatCount": 1})
    assert blocked.status_code == 429


# ---------------------------------------------------------------- reservations


@pytest.mark.asyncio
async def test_reservation_stores_breakdown_and_charges_discounted_total(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    batch = await _batch(db_session, price=2500, group_min=2, group_percent=5)
    promo = await _promo(db_session, discount_value=10, max_discount_inr=300)

    res = await client.post(BOOKINGS_URL, json=_booking_payload(batch, promoCode="Monsoon10"))

    assert res.status_code == 201, res.text
    body = res.json()
    assert body["unitPriceInr"] == 2500
    assert body["subtotalInr"] == 5000
    assert body["groupDiscountPercent"] == 5
    assert body["groupDiscountInr"] == 250
    assert body["promoCode"] == "MONSOON10"
    assert body["promoDiscountInr"] == 300  # 10% of 4,750 = 475, capped at 300
    assert body["totalAmountInr"] == 4450
    assert body["totalFormatted"] == "₹4,450"

    booking = (await db_session.execute(select(Booking))).scalar_one()
    assert booking.promo_code_id == promo.id
    assert booking.total_amount_inr == 4450


@pytest.mark.asyncio
async def test_invalid_promo_fails_reservation_without_holding_seats(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    batch = await _batch(db_session, seats=10)

    res = await client.post(BOOKINGS_URL, json=_booking_payload(batch, promoCode="NOSUCHCODE"))

    assert res.status_code == 422
    assert res.json()["error"]["code"] == "invalid_promo_code"
    await db_session.refresh(batch)
    assert batch.reserved_seats == 0
    assert (await db_session.execute(select(Booking))).scalars().all() == []


@pytest.mark.asyncio
async def test_usage_limit_counts_live_holds_and_frees_expired_ones(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    batch = await _batch(db_session)
    await _promo(db_session, code="FIRST1", max_uses=1)

    first = await client.post(BOOKINGS_URL, json=_booking_payload(batch, promoCode="FIRST1"))
    assert first.status_code == 201

    second = await client.post(
        BOOKINGS_URL,
        json=_booking_payload(batch, promoCode="FIRST1", leadEmail="ravi@example.com"),
    )
    assert second.status_code == 422
    assert second.json()["error"]["message"] == "This promo code has reached its usage limit."

    # The first customer never pays: once the hold lapses the use is free again.
    booking = (await db_session.execute(select(Booking))).scalar_one()
    booking.reserved_until = datetime.now(UTC) - timedelta(minutes=1)
    await db_session.commit()

    third = await client.post(
        BOOKINGS_URL,
        json=_booking_payload(batch, promoCode="FIRST1", leadEmail="ravi@example.com"),
    )
    assert third.status_code == 201


@pytest.mark.asyncio
async def test_confirmed_bookings_keep_counting_after_cancellation(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    batch = await _batch(db_session)
    await _promo(db_session, code="ONCE", max_uses=1)
    first = await client.post(BOOKINGS_URL, json=_booking_payload(batch, promoCode="ONCE"))
    assert first.status_code == 201

    booking = (await db_session.execute(select(Booking))).scalar_one()
    booking.status = "CANCELLED"
    booking.confirmed_at = datetime.now(UTC)
    await db_session.commit()

    again = await client.post(
        BOOKINGS_URL, json=_booking_payload(batch, promoCode="ONCE", leadEmail="b@example.com")
    )
    assert again.status_code == 422


@pytest.mark.asyncio
async def test_per_email_limit_is_case_insensitive(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    batch = await _batch(db_session)
    await _promo(db_session, code="WELCOME", max_uses_per_email=1)

    assert (
        await client.post(BOOKINGS_URL, json=_booking_payload(batch, promoCode="WELCOME"))
    ).status_code == 201
    # A new phone keeps this from being a duplicate hold on the same departure (409),
    # so the per-email promo limit is what refuses it.
    repeat = await client.post(
        BOOKINGS_URL,
        json=_booking_payload(
            batch, promoCode="welcome", leadEmail="ASHA@example.com", leadPhone="+919800000001"
        ),
    )
    assert repeat.status_code == 422
    assert "already been used with this email" in repeat.json()["error"]["message"]

    other = await client.post(
        BOOKINGS_URL,
        json=_booking_payload(batch, promoCode="WELCOME", leadEmail="ravi@example.com"),
    )
    assert other.status_code == 201


@pytest.mark.asyncio
async def test_idempotent_replay_must_match_promo_code(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    batch = await _batch(db_session)
    await _promo(db_session)
    headers = {"Idempotency-Key": "promo-idem-0001"}

    first = await client.post(
        BOOKINGS_URL, headers=headers, json=_booking_payload(batch, promoCode="MONSOON10")
    )
    assert first.status_code == 201
    replay = await client.post(
        BOOKINGS_URL, headers=headers, json=_booking_payload(batch, promoCode="monsoon10")
    )
    assert replay.status_code == 200
    assert replay.json()["publicReference"] == first.json()["publicReference"]

    changed = await client.post(BOOKINGS_URL, headers=headers, json=_booking_payload(batch))
    assert changed.status_code == 409


# ---------------------------------------------------------------- trip group discount admin


@pytest.mark.asyncio
async def test_trip_group_discount_admin_rules(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.CONTENT_MANAGER)
    trip_body = {
        "slug": "kedarkantha",
        "title": "Kedarkantha",
        "locationSummary": "Uttarakhand",
        "durationLabel": "6D/5N",
        "basePriceInr": 12000,
        "coverImageUrl": "https://example.com/k.jpg",
        "coverImageAlt": "Kedarkantha",
        **TRAIL_DETAILS,
    }

    for bad in (
        {"groupDiscountMinSeats": 4},
        {"groupDiscountPercent": 10},
        {"groupDiscountMinSeats": 1, "groupDiscountPercent": 10},
        {"groupDiscountMinSeats": 4, "groupDiscountPercent": 51},
    ):
        res = await client.post("/api/admin/trips", headers=headers, json={**trip_body, **bad})
        assert res.status_code == 422, bad

    created = await client.post(
        "/api/admin/trips",
        headers=headers,
        json={**trip_body, "groupDiscountMinSeats": 4, "groupDiscountPercent": 10},
    )
    assert created.status_code == 201
    trip_id = created.json()["id"]
    assert created.json()["groupDiscountMinSeats"] == 4

    half = await client.patch(
        f"/api/admin/trips/{trip_id}", headers=headers, json={"groupDiscountPercent": None}
    )
    assert half.status_code == 409

    cleared = await client.patch(
        f"/api/admin/trips/{trip_id}",
        headers=headers,
        json={"groupDiscountMinSeats": None, "groupDiscountPercent": None},
    )
    assert cleared.status_code == 200
    assert cleared.json()["groupDiscountPercent"] is None

    await client.patch(
        f"/api/admin/trips/{trip_id}",
        headers=headers,
        json={"groupDiscountMinSeats": 6, "groupDiscountPercent": 8},
    )
    public = (await client.get("/api/public/trips/kedarkantha")).json()
    assert (public["groupDiscountMinSeats"], public["groupDiscountPercent"]) == (6, 8)
