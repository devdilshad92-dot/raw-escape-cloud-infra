"""Cancelling some or all seats: prices, seats, rosters, policy versions and permissions."""

import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.clock import today_ist
from app.integrations.razorpay.client import get_razorpay_gateway
from app.main import app
from app.models import (
    AdminRoleSlug,
    Batch,
    BillingDocument,
    Booking,
    BookingCancellation,
    BookingStatus,
    CancellationPolicy,
    Payment,
    PaymentPurpose,
    Traveler,
)
from app.schemas.cancellation import CancellationPreviewRequest
from app.services.cancellations import quote_cancellation
from tests.test_booking_actions import _make_admin, _seed_booking, _seed_trip_and_batch
from tests.test_refund_safety import RefundGateway

RULES = {
    "tiers": [
        {"min_days_before": 15, "refund_percent": 100},
        {"min_days_before": 4, "refund_percent": 50},
        {"min_days_before": 0, "refund_percent": 0},
    ],
    "operator_refund_percent": 100,
    "weather_refund_percent": 100,
    "no_show_refund_percent": 0,
}
SNAPSHOT = {
    "policy_id": str(uuid.uuid4()),
    "name": "Standard",
    "effective_from": "2026-01-01",
    "rules": RULES,
}


def _booking(**overrides: Any) -> Booking:
    values: dict[str, Any] = {
        "seat_count": 5,
        "unit_price_inr": 3500,
        "subtotal_inr": 17500,
        "group_discount_inr": 0,
        "promo_discount_inr": 0,
        "referral_discount_inr": 0,
        "manual_discount_inr": 0,
        "gear_addons": [],
        "addons_total_inr": 0,
        "cancellation_charges_inr": 0,
        "total_amount_inr": 17500,
    }
    paid = overrides.pop("paid", 0)
    booking = Booking(**{**values, **overrides})
    if paid:
        booking.payments.append(Payment(amount_paise=paid * 100, status="CAPTURED"))
    return booking


def _quote(
    booking: Booking,
    days: int = 10,
    gear_status: dict[tuple[str, str], str] | None = None,
    **request: Any,
) -> Any:
    return quote_cancellation(
        booking,
        CancellationPreviewRequest(**{"unnamed_seats": 2, **request}),
        days_before=days,
        gear_status=gear_status,
    )


def test_owner_example_deposit_is_not_refunded() -> None:
    quote = _quote(_booking(paid=5000), charge_inr=1400)
    assert quote.cancelled_value_inr == 7000
    assert quote.new_total_inr == 11900
    assert quote.balance_due_inr == 6900
    assert quote.refundable_paise == 0


def test_owner_example_fully_paid_gets_the_eligible_refund() -> None:
    quote = _quote(_booking(paid=17500), charge_inr=1400)
    assert (quote.refundable_paise, quote.balance_due_inr) == (560000, 0)


def test_discounts_are_shared_and_the_rest_is_not_repriced() -> None:
    booking = _booking(
        group_discount_inr=1750, promo_discount_inr=101, total_amount_inr=15649, paid=15649
    )
    quote = _quote(booking, unnamed_seats=2, charge_inr=0)
    left = quote.remaining_prices
    assert left["subtotal_inr"] == 10500
    assert (left["group_discount_inr"], left["promo_discount_inr"]) == (1050, 61)
    assert quote.cancelled_value_inr + quote.new_total_inr == 15649
    assert quote.refundable_paise == quote.cancelled_value_inr * 100


def test_policy_percent_by_days_and_by_cause() -> None:
    booking = _booking(paid=17500, cancellation_policy_snapshot=SNAPSHOT)
    assert _quote(booking, days=15).charge_inr == 0
    assert _quote(booking, days=14).charge_inr == 3500
    assert _quote(booking, days=3).charge_inr == 7000
    assert _quote(booking, days=0, kind="OPERATOR").charge_inr == 0
    assert _quote(booking, days=-1, kind="NO_SHOW").charge_inr == 7000


def test_earlier_refunds_reduce_what_is_owed() -> None:
    from app.models import Refund

    booking = _booking(paid=17500)
    for paise, status in ((100050, "PROCESSED"), (50000, "PENDING"), (900000, "FAILED")):
        booking.refunds.append(Refund(amount_paise=paise, status=status))
    quote = _quote(booking, charge_inr=1400)
    assert quote.refundable_paise == 560000 - 150050
    # Deposit customers owe the part-rupee as a whole one.
    owing = _booking(paid=5000)
    owing.refunds.append(Refund(amount_paise=50, status="PROCESSED"))
    assert _quote(owing, charge_inr=1400).balance_due_inr == 6901


def test_only_chosen_gear_is_credited() -> None:
    gear = {
        "item_id": "boots",
        "name": "Boots",
        "mode": "RENT",
        "quantity": 3,
        "unit_price_inr": 200,
        "line_total_inr": 600,
    }
    booking = _booking(
        gear_addons=[gear], addons_total_inr=600, total_amount_inr=18100, paid=18100
    )
    quote = _quote(
        booking, charge_inr=0, gear=[{"item_id": "boots", "mode": "RENT", "quantity": 2}]
    )
    assert quote.cancelled_value_inr == 7400
    assert quote.remaining_gear[0]["line_total_inr"] == 200
    whole = _quote(booking, unnamed_seats=5, charge_inr=0)
    assert (whole.whole_booking, whole.new_total_inr) == (True, 600)


async def _group(
    db: AsyncSession, *, paid: int = 17500, snapshot: dict[str, Any] | None = None
) -> tuple[Batch, Booking, list[uuid.UUID]]:
    _trip, batch = await _seed_trip_and_batch(db, total_seats=5)
    booking = await _seed_booking(
        db,
        batch,
        seat_count=5,
        total_inr=17500,
        balance_due_inr=17500 - paid,
        travelers=[{"full_name": f"Trekker {i}", "position": i} for i in range(4)],
    )
    booking.cancellation_policy_snapshot = snapshot
    db.add(
        Payment(
            booking_id=booking.id,
            provider="razorpay",
            provider_order_id=f"order_{uuid.uuid4().hex}",
            provider_payment_id=f"pay_{uuid.uuid4().hex}",
            amount_paise=paid * 100,
            status="CAPTURED",
            purpose=PaymentPurpose.BOOKING.value,
            captured_at=datetime.now(UTC),
        )
    )
    await db.commit()
    ids = list(
        (
            await db.execute(
                select(Traveler.id)
                .where(Traveler.booking_id == booking.id)
                .order_by(Traveler.position)
            )
        ).scalars()
    )
    return batch, booking, ids


async def _cancel(
    client: AsyncClient,
    booking_id: uuid.UUID,
    headers: dict[str, str],
    body: dict[str, Any],
    *,
    key: str | None = None,
) -> Any:
    url = f"/api/admin/bookings/{booking_id}/cancellations"
    preview = await client.post(f"{url}/preview", headers=headers, json=body)
    assert preview.status_code == 200, preview.text
    quote = preview.json()
    return await client.post(
        url,
        headers={**headers, "Idempotency-Key": key or uuid.uuid4().hex},
        json={
            **body,
            "reason": "Two friends cannot come",
            "expectedTotalInr": quote["newTotalInr"],
            "expectedRefundablePaise": quote["refundablePaise"],
        },
    )


@pytest.mark.asyncio
async def test_partial_cancellation_keeps_the_rest_of_the_group(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    batch, booking, people = await _group(db_session, paid=5000)
    _, ops = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)
    assert batch.status == "FULL"
    body = {"travelerIds": [str(people[1])], "unnamedSeats": 1, "chargeInr": 1400}

    res = await _cancel(client, booking.id, ops, body, key="cancel-two-01")
    assert res.status_code == 200, res.text
    result = res.json()
    assert (result["totalAmountInr"], result["balanceDueInr"]) == (11900, 6900)
    assert result["cancellation"]["outstandingPaise"] == 0

    # Repeating the request changes nothing more.
    replay = await client.post(
        f"/api/admin/bookings/{booking.id}/cancellations",
        headers={**ops, "Idempotency-Key": "cancel-two-01"},
        json={
            **body,
            "reason": "Two friends cannot come",
            "expectedTotalInr": 11900,
            "expectedRefundablePaise": 0,
        },
    )
    assert replay.json()["idempotentReplay"] is True

    await db_session.refresh(batch)
    assert (batch.booked_seats, batch.status) == (3, "OPEN")
    listed = (await client.get("/api/admin/bookings", headers=ops)).json()
    row = next(b for b in listed if b["id"] == str(booking.id))
    assert (row["status"], row["seatCount"]) == (BookingStatus.CONFIRMED.value, 3)
    assert [t["fullName"] for t in row["travelers"]] == ["Trekker 0", "Trekker 2", "Trekker 3"]
    # The person's record is kept for accounts and audit.
    gone = await db_session.get(Traveler, people[1], populate_existing=True)
    assert gone is not None and gone.cancelled_at is not None

    # A cancelled person cannot be checked in.
    checkin = await client.patch(
        f"/api/admin/bookings/{booking.id}/check-in",
        headers=ops,
        json={"checkedIn": True, "travelerId": str(people[1])},
    )
    assert checkin.status_code == 404


@pytest.mark.asyncio
async def test_refund_for_a_cancellation_is_capped_and_keeps_seats(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    gateway = RefundGateway()
    app.dependency_overrides[get_razorpay_gateway] = lambda: gateway
    batch, booking, people = await _group(db_session)
    _, ops = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)
    _, finance = await _make_admin(db_session, AdminRoleSlug.FINANCE_MANAGER)
    body = {"travelerIds": [str(p) for p in people[:2]], "chargeInr": 1400}
    done = (await _cancel(client, booking.id, ops, body)).json()["cancellation"]
    assert done["outstandingPaise"] == 560000

    async def alert() -> bool:
        items = (await client.get("/api/admin/attention", headers=finance)).json()
        return any(a["key"] == "cancellation_refunds_due" for a in items)

    assert await alert()

    offline = f"/api/admin/bookings/{booking.id}/offline-refund"
    money = {"method": "UPI", "reason": "Two cancelled", "cancellationId": done["id"]}
    over = await client.post(
        offline,
        headers={**finance, "Idempotency-Key": "over-the-cap-1"},
        json={**money, "amountInr": 5601},
    )
    assert over.status_code == 409
    part = await client.post(
        offline,
        headers={**finance, "Idempotency-Key": "part-by-upi-01"},
        json={**money, "amountInr": 2600},
    )
    assert part.status_code == 200, part.text

    # The rest goes back through Razorpay, capped at what this cancellation still owes.
    online = await client.post(
        f"/api/admin/bookings/{booking.id}/refund",
        headers={**finance, "Idempotency-Key": "rest-online-01"},
        json={"reason": "Two cancelled", "cancellationId": done["id"]},
    )
    assert online.status_code == 202, online.text
    assert online.json()["amountPaise"] == 300000

    (listed,) = (
        await client.get(f"/api/admin/bookings/{booking.id}/cancellations", headers=finance)
    ).json()
    assert (listed["refundedPaise"], listed["pendingPaise"], listed["outstandingPaise"]) == (
        260000,
        300000,
        0,
    )
    assert not await alert()
    await db_session.refresh(batch)
    assert batch.booked_seats == 3


@pytest.mark.asyncio
async def test_cancelling_everyone_closes_the_booking(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    batch, booking, people = await _group(db_session, snapshot=SNAPSHOT)
    _, ops = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)
    body = {"travelerIds": [str(p) for p in people], "unnamedSeats": 1, "kind": "WEATHER"}
    res = await _cancel(client, booking.id, ops, body)
    assert res.status_code == 200, res.text
    assert res.json()["bookingStatus"] == BookingStatus.CANCELLED.value
    assert res.json()["cancellation"]["refundablePaise"] == 1750000
    await db_session.refresh(batch)
    assert batch.booked_seats == 0
    again = await client.post(
        f"/api/admin/bookings/{booking.id}/cancellations/preview", headers=ops, json=body
    )
    assert again.status_code == 409


@pytest.mark.asyncio
async def test_two_cancellations_in_a_row_stay_consistent(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _batch, booking, people = await _group(db_session)
    _, ops = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)
    first = await _cancel(
        client, booking.id, ops, {"travelerIds": [str(people[0])], "chargeInr": 500}
    )
    assert first.json()["totalAmountInr"] == 14500
    second = await _cancel(
        client, booking.id, ops, {"travelerIds": [str(people[1])], "chargeInr": 1000}
    )
    assert second.status_code == 200, second.text
    assert second.json()["totalAmountInr"] == 12000
    # ₹17,500 paid, ₹12,000 now due: ₹5,500 in all, not ₹3,000 + ₹5,500.
    assert second.json()["cancellation"]["outstandingPaise"] == 550000
    await db_session.refresh(booking)
    assert booking.cancellation_charges_inr == 1500


@pytest.mark.asyncio
async def test_cancellation_guards(client: AsyncClient, db_session: AsyncSession) -> None:
    batch, booking, people = await _group(db_session, snapshot=SNAPSHOT)
    _, ops = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)
    _, finance = await _make_admin(db_session, AdminRoleSlug.FINANCE_MANAGER)
    _, boss = await _make_admin(db_session, AdminRoleSlug.SUPER_ADMIN)
    leader_user, leader = await _make_admin(db_session, AdminRoleSlug.TREK_LEADER)
    batch.coordinator_admin_id = leader_user.id
    await db_session.commit()
    url = f"/api/admin/bookings/{booking.id}/cancellations"
    one = {"travelerIds": [str(people[0])]}

    assert (await client.post(f"{url}/preview", headers=leader, json=one)).status_code == 403
    assert (await _cancel(client, booking.id, finance, one)).status_code == 403
    assert (await client.post(f"{url}/preview", headers=ops, json={})).status_code == 422
    assert (
        await client.post(f"{url}/preview", headers=ops, json={"unnamedSeats": 2})
    ).status_code == 409
    assert (
        await client.post(
            f"{url}/preview", headers=ops, json={"travelerIds": [str(uuid.uuid4())]}
        )
    ).status_code == 404
    assert (
        await client.post(f"{url}/preview", headers=ops, json={**one, "kind": "NO_SHOW"})
    ).status_code == 409
    # Replacing the policy's charge needs refund permission.
    assert (await _cancel(client, booking.id, ops, {**one, "chargeInr": 0})).status_code == 403

    # The figures must still be the ones that were shown.
    stale = await client.post(
        url,
        headers={**ops, "Idempotency-Key": "stale-figures1"},
        json={**one, "reason": "Stale", "expectedTotalInr": 1, "expectedRefundablePaise": 1},
    )
    assert stale.status_code == 409
    assert await db_session.scalar(select(BookingCancellation.id)) is None
    assert (await _cancel(client, booking.id, boss, {**one, "chargeInr": 0})).status_code == 200


@pytest.mark.asyncio
async def test_old_booking_needs_a_charge_entered_by_hand(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _batch, booking, people = await _group(db_session)
    _, ops = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)
    one = {"travelerIds": [str(people[0])]}
    preview = await client.post(
        f"/api/admin/bookings/{booking.id}/cancellations/preview", headers=ops, json=one
    )
    assert preview.json()["needsManualCharge"] is True
    assert (await _cancel(client, booking.id, ops, one)).status_code == 409


@pytest.mark.asyncio
async def test_policy_versions_and_booking_snapshots(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    trip, batch = await _seed_trip_and_batch(db_session, total_seats=10)
    trip.packages = []
    await db_session.commit()
    _, boss = await _make_admin(db_session, AdminRoleSlug.SUPER_ADMIN)
    _, finance = await _make_admin(db_session, AdminRoleSlug.FINANCE_MANAGER)
    base = "/api/admin/cancellation-policies"

    async def desk_booking() -> Booking:
        res = await client.post(
            "/api/admin/bookings/offline",
            headers=boss,
            json={
                "batchId": str(batch.id),
                "leadName": "Asha",
                "leadPhone": "+919845012345",
                "leadEmail": "asha@example.com",
                "seatCount": 1,
                "amountPaidInr": 0,
                "paymentMethod": "CASH",
                "bookingSource": "PHONE",
            },
        )
        assert res.status_code == 201, res.text
        found = await db_session.get(Booking, uuid.UUID(res.json()["id"]))
        assert found is not None
        return found

    rules = {
        "tiers": [
            {"minDaysBefore": 0, "refundPercent": 10},
            {"minDaysBefore": 7, "refundPercent": 90},
        ],
        "operatorRefundPercent": 100,
        "weatherRefundPercent": 100,
        "noShowRefundPercent": 0,
    }
    bad = {**rules, "tiers": [{"minDaysBefore": 3, "refundPercent": 50}]}
    assert (
        await client.post(base, headers=boss, json={"name": "Bad", "rules": bad})
    ).status_code == 422
    assert (
        await client.post(base, headers=finance, json={"name": "Mine", "rules": rules})
    ).status_code == 403
    draft = (await client.post(base, headers=boss, json={"name": "First", "rules": rules})).json()
    assert (draft["status"], draft["inForce"]) == ("DRAFT", False)
    before = await desk_booking()
    assert before.cancellation_policy_snapshot is None

    today = today_ist()
    publish = f"{base}/{draft['id']}/publish"
    past = {"effectiveFrom": (today - timedelta(days=1)).isoformat()}
    assert (await client.post(publish, headers=boss, json=past)).status_code == 422
    live = await client.post(publish, headers=boss, json={"effectiveFrom": today.isoformat()})
    assert live.json()["inForce"] is True
    assert (
        await client.put(
            f"{base}/{draft['id']}", headers=boss, json={"name": "Edited", "rules": rules}
        )
    ).status_code == 409

    # A version starting later does not apply yet.
    later = (await client.post(base, headers=boss, json={"name": "Later", "rules": rules})).json()
    await client.post(
        f"{base}/{later['id']}/publish",
        headers=boss,
        json={"effectiveFrom": (today + timedelta(days=5)).isoformat()},
    )
    booked = await desk_booking()
    assert booked.cancellation_policy_snapshot is not None
    assert booked.cancellation_policy_snapshot["name"] == "First"
    await db_session.refresh(before)
    assert before.cancellation_policy_snapshot is None

    # Retiring stops it for new bookings only.
    assert (await client.post(f"{base}/{draft['id']}/retire", headers=boss)).status_code == 200
    assert (await desk_booking()).cancellation_policy_snapshot is None
    await db_session.refresh(booked)
    assert booked.cancellation_policy_snapshot is not None
    assert len(list((await db_session.execute(select(CancellationPolicy))).scalars())) == 2


@pytest.mark.asyncio
async def test_invoice_correction_shows_the_charge_and_keeps_the_old_one(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _batch, booking, people = await _group(db_session)
    _, boss = await _make_admin(db_session, AdminRoleSlug.SUPER_ADMIN)
    issued = await client.post(
        f"/api/admin/billing/bookings/{booking.id}/invoice", headers=boss, json={}
    )
    assert issued.status_code in {200, 201}, issued.text
    body = {"travelerIds": [str(people[0])], "chargeInr": 700}
    res = await _cancel(client, booking.id, boss, body)
    assert res.json()["invoiceNeedsCorrection"] is True

    old = await db_session.get(BillingDocument, uuid.UUID(issued.json()["id"]))
    assert old is not None
    await db_session.refresh(old)
    assert (old.state, old.amount_paise) == ("ISSUED", 1750000)
    fixed = await client.post(
        f"/api/admin/billing/documents/{old.id}/correct",
        headers=boss,
        json={"reason": "One traveller cancelled"},
    )
    assert fixed.status_code in {200, 201}, fixed.text
    new = await db_session.get(BillingDocument, uuid.UUID(fixed.json()["id"]))
    assert new is not None and new.snapshot is not None
    assert new.amount_paise == 1470000
    assert [line["amount_paise"] for line in new.snapshot["lines"]] == [1400000, 70000]


def _gear(item_id: str, quantity: int = 1, price: int = 200) -> dict[str, Any]:
    return {
        "item_id": item_id,
        "name": item_id.title(),
        "mode": "RENT",
        "quantity": quantity,
        "unit_price_inr": price,
        "line_total_inr": price * quantity,
    }


def test_uncollected_gear_is_refunded_in_full_when_everyone_cancels() -> None:
    booking = _booking(
        gear_addons=[_gear("boots", 2), _gear("poles"), _gear("jacket", price=400)],
        addons_total_inr=1000,
        total_amount_inr=18500,
        paid=18500,
        cancellation_policy_snapshot=SNAPSHOT,
    )
    status = {("boots", "RENT"): "NOT_ISSUED", ("jacket", "RENT"): "ISSUED"}
    # 10 days before: half the fare is kept, but none of the uncollected gear. The jacket has
    # gone out, so it stays charged.
    quote = _quote(booking, unnamed_seats=5, gear_status=status)
    assert (quote.gear_value_inr, quote.gear_charge_inr, quote.charge_inr) == (600, 0, 8750)
    assert [g["item_id"] for g in quote.remaining_gear] == ["jacket"]
    assert quote.refundable_paise == (8750 + 600) * 100
    # Naming a line staff also ticked never counts it twice.
    ticked = _quote(
        booking,
        unnamed_seats=5,
        gear_status=status,
        gear=[{"item_id": "boots", "mode": "RENT", "quantity": 2}],
    )
    assert ticked.refundable_paise == quote.refundable_paise
    # From the start date, gear nobody recorded may already be in use.
    late = _quote(booking, days=0, unnamed_seats=5, gear_status=status)
    assert [g["item_id"] for g in late.cancelled_gear] == ["boots"]
    # Some seats leaving does not say whose gear it is, so staff choose.
    assert _quote(booking, gear_status=status).cancelled_gear == []
    # A no-show keeps to the policy.
    no_show = _quote(booking, days=0, kind="NO_SHOW", unnamed_seats=5, gear_status=status)
    assert (no_show.gear_value_inr, no_show.refundable_paise) == (0, 0)
