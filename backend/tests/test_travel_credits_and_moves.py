"""Travel credit, moving seats between departures, and gear handover."""

import uuid
from datetime import date, timedelta
from typing import Any

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.clock import today_ist
from app.models import (
    AdminRoleSlug,
    Batch,
    Booking,
    SiteSettings,
    TravelCredit,
    Traveler,
    Trip,
)
from app.services.travel_credits import add_months
from tests.test_booking_actions import _make_admin, _seed_booking
from tests.test_cancellations import _cancel, _group


async def _switch_on(db: AsyncSession, months: int = 12) -> None:
    row = await db.scalar(select(SiteSettings).limit(1))
    if row is None:
        row = SiteSettings(site_title="Raw Escape", hero_headline="Trek")
        db.add(row)
    row.travel_credit_config = {"enabled": True, "valid_months": months}
    await db.commit()


def _key(headers: dict[str, str], key: str | None = None) -> dict[str, str]:
    return {**headers, "Idempotency-Key": key or uuid.uuid4().hex}


async def _issue(
    client: AsyncClient, headers: dict[str, str], booking: Booking, cancellation: str, paise: int
) -> Any:
    return await client.post(
        f"/api/admin/bookings/{booking.id}/travel-credits",
        headers=_key(headers),
        json={"cancellationId": cancellation, "amountPaise": paise},
    )


async def _another_batch(db: AsyncSession, batch: Batch, **overrides: Any) -> Batch:
    start = today_ist() + timedelta(days=40)
    values: dict[str, Any] = {
        "trip_id": batch.trip_id,
        "batch_code": f"B{uuid.uuid4().hex[:6]}",
        "start_date": start,
        "end_date": start + timedelta(days=1),
        "price_inr": 3500,
        "total_seats": 10,
        "booked_seats": 0,
        "status": "OPEN",
    }
    other = Batch(**{**values, **overrides})
    db.add(other)
    await db.commit()
    return other


def test_months_end_on_a_real_day() -> None:
    assert add_months(date(2027, 1, 31), 1) == date(2027, 2, 28)
    assert add_months(date(2026, 12, 19), 12) == date(2027, 12, 19)


@pytest.mark.asyncio
async def test_credit_is_off_until_a_super_admin_sets_it(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _, booking, people = await _group(db_session)
    _, ops = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)
    _, boss = await _make_admin(db_session, AdminRoleSlug.SUPER_ADMIN)
    done = await _cancel(client, booking.id, ops, {"travelerIds": [str(people[0])], "chargeInr": 0})
    cancellation = done.json()["cancellation"]["id"]
    assert (await _issue(client, boss, booking, cancellation, 350000)).status_code == 409

    url = "/api/admin/travel-credit-settings"
    assert (await client.put(url, headers=ops, json={"enabled": False})).status_code == 403
    assert (await client.put(url, headers=boss, json={"enabled": True})).status_code == 422


@pytest.mark.asyncio
async def test_credit_is_issued_used_restored_and_cancelled(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    await _switch_on(db_session)
    batch, booking, people = await _group(db_session)
    _, ops = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)
    _, finance = await _make_admin(db_session, AdminRoleSlug.FINANCE_MANAGER)
    done = await _cancel(
        client, booking.id, ops, {"travelerIds": [str(people[0])], "chargeInr": 500}
    )
    cancellation = done.json()["cancellation"]["id"]
    assert done.json()["cancellation"]["outstandingPaise"] == 300000

    assert (await _issue(client, ops, booking, cancellation, 200000)).status_code == 403
    assert (await _issue(client, finance, booking, cancellation, 300001)).status_code == 409
    issued = await _issue(client, finance, booking, cancellation, 200000)
    assert issued.status_code == 200, issued.text
    credit = issued.json()["issued"][0]
    assert (credit["status"], credit["availablePaise"]) == ("ACTIVE", 200000)

    # The same rupee can never be both credited and refunded.
    listed = await client.get(f"/api/admin/bookings/{booking.id}/cancellations", headers=ops)
    assert listed.json()[0]["outstandingPaise"] == 100000
    refund = {"amountInr": 1001, "method": "UPI", "reason": "Back", "cancellationId": cancellation}
    url = f"/api/admin/bookings/{booking.id}/offline-refund"
    assert (await client.post(url, headers=_key(finance), json=refund)).status_code == 409

    # Use it on the same customer's next booking.
    later = await _another_batch(db_session, batch)
    next_trip = await _seed_booking(db_session, later, total_inr=6000, balance_due_inr=6000)
    other = await _seed_booking(db_session, later, total_inr=6000, balance_due_inr=6000)
    next_trip.customer_id = uuid.UUID(credit["customerId"])
    await db_session.commit()
    redeem = f"/api/admin/bookings/{next_trip.id}/travel-credits/redeem"
    body = {"creditId": credit["id"], "amountInr": 1500}
    wrong = await client.post(
        redeem.replace(str(next_trip.id), str(other.id)), headers=_key(ops), json=body
    )
    assert wrong.status_code == 409
    for _ in range(2):
        used = await client.post(redeem, headers=_key(ops, "use-credit-01"), json=body)
        assert used.status_code == 200, used.text
    assert (used.json()["balanceDueInr"], used.json()["appliedPaise"]) == (4500, 150000)
    too_much = await client.post(
        redeem, headers=_key(ops), json={"creditId": credit["id"], "amountInr": 501}
    )
    assert too_much.status_code == 409

    # Credit is not income: the trek shows it on its own line.
    pnl = await client.get(f"/api/admin/finance/batches/{later.id}", headers=finance)
    assert pnl.json()["pnl"]["collectedPaise"] == 0
    assert pnl.json()["pnl"]["creditUsedPaise"] == 150000

    totals = (await client.get("/api/admin/travel-credits", headers=finance)).json()
    assert (totals["liabilityPaise"], totals["redeemedPaise"]) == (50000, 150000)

    back = await client.post(
        f"/api/admin/bookings/{next_trip.id}/travel-credits/restore",
        headers=ops,
        json={"creditId": credit["id"]},
    )
    assert (back.json()["balanceDueInr"], back.json()["usable"][0]["availablePaise"]) == (
        6000,
        200000,
    )

    # Withdrawing unused credit puts the money back on the list to refund.
    gone = await client.post(
        f"/api/admin/travel-credits/{credit['id']}/cancel",
        headers=finance,
        json={"reason": "Customer prefers a refund"},
    )
    assert (gone.json()["status"], gone.json()["availablePaise"]) == ("CANCELLED", 0)
    listed = await client.get(f"/api/admin/bookings/{booking.id}/cancellations", headers=ops)
    assert listed.json()[0]["outstandingPaise"] == 300000
    assert (await client.post(redeem, headers=_key(ops), json=body)).status_code == 409


@pytest.mark.asyncio
async def test_expired_credit_cannot_be_used(client: AsyncClient, db_session: AsyncSession) -> None:
    await _switch_on(db_session)
    batch, booking, people = await _group(db_session)
    _, boss = await _make_admin(db_session, AdminRoleSlug.SUPER_ADMIN)
    done = await _cancel(
        client, booking.id, boss, {"travelerIds": [str(people[0])], "chargeInr": 0}
    )
    issued = await _issue(client, boss, booking, done.json()["cancellation"]["id"], 350000)
    credit = await db_session.get(TravelCredit, uuid.UUID(issued.json()["issued"][0]["id"]))
    assert credit is not None
    credit.expires_on = today_ist() - timedelta(days=1)
    later = await _seed_booking(
        db_session, await _another_batch(db_session, batch), balance_due_inr=6000
    )
    later.customer_id = credit.customer_id
    await db_session.commit()
    res = await client.post(
        f"/api/admin/bookings/{later.id}/travel-credits/redeem",
        headers=_key(boss),
        json={"creditId": str(credit.id), "amountInr": 100},
    )
    assert res.status_code == 409
    totals = (await client.get("/api/admin/travel-credits", headers=boss)).json()
    assert (totals["liabilityPaise"], totals["expiredPaise"]) == (0, 350000)


@pytest.mark.asyncio
async def test_cancelling_a_booking_paid_with_credit_gives_credit_not_cash(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    await _switch_on(db_session)
    batch, booking, people = await _group(db_session)
    _, boss = await _make_admin(db_session, AdminRoleSlug.SUPER_ADMIN)
    done = await _cancel(
        client, booking.id, boss, {"travelerIds": [str(people[0])], "chargeInr": 0}
    )
    issued = await _issue(client, boss, booking, done.json()["cancellation"]["id"], 350000)
    credit = issued.json()["issued"][0]
    later = await _seed_booking(
        db_session,
        await _another_batch(db_session, batch),
        total_inr=3500,
        balance_due_inr=3500,
        seat_count=1,
    )
    later.customer_id = uuid.UUID(credit["customerId"])
    await db_session.commit()
    person = await db_session.scalar(select(Traveler.id).where(Traveler.booking_id == later.id))
    used = await client.post(
        f"/api/admin/bookings/{later.id}/travel-credits/redeem",
        headers=_key(boss),
        json={"creditId": credit["id"], "amountInr": 3500},
    )
    assert used.json()["balanceDueInr"] == 0
    # The plain status change would lose track of the credit.
    plain = await client.patch(
        f"/api/admin/bookings/{later.id}/status",
        headers=boss,
        json={"status": "CANCELLED", "reason": "Customer called"},
    )
    assert plain.status_code == 409
    closed = await _cancel(client, later.id, boss, {"travelerIds": [str(person)], "chargeInr": 0})
    assert closed.json()["cancellation"]["outstandingPaise"] == 350000
    cash = await client.post(
        f"/api/admin/bookings/{later.id}/offline-refund",
        headers=_key(boss),
        json={"amountInr": 3500, "method": "CASH", "reason": "Try cash"},
    )
    assert cash.status_code == 409
    again = await _issue(client, boss, later, closed.json()["cancellation"]["id"], 350000)
    assert again.status_code == 200, again.text


async def _move(
    client: AsyncClient,
    booking: Booking,
    headers: dict[str, str],
    body: dict[str, Any],
    key: str | None = None,
) -> tuple[dict[str, Any], Any]:
    url = f"/api/admin/bookings/{booking.id}/moves"
    preview = await client.post(f"{url}/preview", headers=headers, json=body)
    assert preview.status_code == 200, preview.text
    quote = preview.json()
    res = await client.post(
        url,
        headers=_key(headers, key),
        json={
            **body,
            "reason": "Dates changed",
            "expectedNewFareInr": quote["newFareInr"],
            "expectedMovedPaise": quote["movedPaise"],
        },
    )
    return quote, res


@pytest.mark.asyncio
async def test_part_of_a_group_moves_with_its_share_of_the_deposit(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    batch, booking, people = await _group(db_session, paid=5000)
    target = await _another_batch(db_session, batch, total_seats=2)
    _, ops = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)
    _, finance = await _make_admin(db_session, AdminRoleSlug.FINANCE_MANAGER)
    body = {"targetBatchId": str(target.id), "travelerIds": [str(people[3])], "unnamedSeats": 1}
    quote, res = await _move(client, booking, ops, body, key="move-two-01")
    assert res.status_code == 200, res.text
    assert (quote["movedPaise"], quote["movedBalanceDueInr"]) == (200000, 5000)
    assert (quote["remainingTotalInr"], quote["remainingBalanceDueInr"]) == (10500, 7500)

    replay = await client.post(
        f"/api/admin/bookings/{booking.id}/moves",
        headers=_key(ops, "move-two-01"),
        json={
            **body,
            "reason": "Dates changed",
            "expectedNewFareInr": 7000,
            "expectedMovedPaise": 200000,
        },
    )
    assert replay.json()["idempotentReplay"] is True
    assert replay.json()["newBookingId"] == res.json()["newBookingId"]

    for row in (batch, target, booking):
        await db_session.refresh(row)
    assert (batch.booked_seats, batch.status) == (3, "OPEN")
    assert (target.booked_seats, target.status) == (2, "FULL")
    new = await db_session.get(Booking, uuid.UUID(res.json()["newBookingId"]))
    assert new is not None
    assert (new.seat_count, new.balance_due_inr, new.moved_in_paise) == (2, 5000, 200000)
    moved = await db_session.get(Traveler, people[3], populate_existing=True)
    assert moved is not None and moved.booking_id == new.id

    # Money follows the seats in each trek's profit, and adds up to what was really paid.
    rows = [
        (await client.get(f"/api/admin/finance/batches/{b.id}", headers=finance)).json()["pnl"]
        for b in (batch, target)
    ]
    assert [r["netProfitPaise"] for r in rows] == [300000, 200000]


@pytest.mark.asyncio
async def test_a_kept_charge_does_not_leave_with_the_moved_seats(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    batch, booking, people = await _group(db_session)
    target = await _another_batch(db_session, batch)
    _, boss = await _make_admin(db_session, AdminRoleSlug.SUPER_ADMIN)
    closed = await _cancel(
        client, booking.id, boss, {"travelerIds": [str(people[2])], "chargeInr": 1000}
    )
    paid = await client.post(
        f"/api/admin/bookings/{booking.id}/offline-refund",
        headers=_key(boss),
        json={
            "method": "CASH",
            "reason": "Refund",
            "amountInr": 2500,
            "cancellationId": closed.json()["cancellation"]["id"],
        },
    )
    assert paid.status_code == 200, paid.text
    body = {"targetBatchId": str(target.id), "travelerIds": [str(people[3])]}
    quote, _ = await _move(client, booking, boss, body)
    # The group had paid in full, so neither side owes anything afterwards.
    assert quote["movedPaise"] == quote["oldFareInr"] * 100
    assert (quote["movedBalanceDueInr"], quote["remainingBalanceDueInr"]) == (0, 0)


@pytest.mark.asyncio
async def test_moved_money_is_refunded_where_it_was_paid(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    batch, booking, people = await _group(db_session)
    target = await _another_batch(db_session, batch)
    _, boss = await _make_admin(db_session, AdminRoleSlug.SUPER_ADMIN)
    _, res = await _move(
        client, booking, boss, {"targetBatchId": str(target.id), "travelerIds": [str(people[3])]}
    )
    new_id = uuid.UUID(res.json()["newBookingId"])
    # The payment can no longer be refunded in full from the first booking.
    refund = f"/api/admin/bookings/{booking.id}/offline-refund"
    body = {"method": "CASH", "reason": "Refund", "keepSeats": True}
    over = await client.post(refund, headers=_key(boss), json={**body, "amountInr": 14001})
    assert over.status_code == 409

    closed = await _cancel(
        client, new_id, boss, {"travelerIds": [str(people[3])], "chargeInr": 500}
    )
    cancellation = closed.json()["cancellation"]
    assert cancellation["outstandingPaise"] == 300000
    url = f"/api/admin/bookings/{new_id}/cancellations/{cancellation['id']}/return-moved-money"
    back = await client.post(url, headers=boss)
    assert back.json()["returnedPaise"] == 300000
    assert back.json()["sourceBookingId"] == str(booking.id)
    assert (await client.post(url, headers=boss)).status_code == 409
    paid = await client.post(refund, headers=_key(boss), json={**body, "amountInr": 3000})
    assert paid.status_code == 200, paid.text


@pytest.mark.asyncio
async def test_whole_booking_moves_to_a_dearer_or_cheaper_trek(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    batch, booking, people = await _group(db_session)
    trip = await db_session.get(Trip, batch.trip_id)
    assert trip is not None
    other = Trip(
        slug="other-trek",
        title="Other Trek",
        location_summary="Hills",
        duration_label="2D/1N",
        difficulty="Easy",
        base_price_inr=3000,
        cover_image_url="https://example.com/a.jpg",
        cover_image_alt="Hills",
    )
    db_session.add(other)
    await db_session.commit()
    _, ops = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)
    everyone = {"travelerIds": [str(p) for p in people], "unnamedSeats": 1}
    dear = await _another_batch(db_session, batch, trip_id=other.id, price_inr=4000)
    quote, res = await _move(client, booking, ops, {**everyone, "targetBatchId": str(dear.id)})
    assert res.status_code == 200, res.text
    assert quote["wholeBooking"] is True and quote["sameTrip"] is False
    assert (quote["fareDifferenceInr"], quote["movedBalanceDueInr"]) == (2500, 2500)
    await db_session.refresh(booking)
    assert (booking.batch_id, booking.total_amount_inr) == (dear.id, 20000)

    cheap = await _another_batch(db_session, batch, price_inr=3000)
    back = {**everyone, "targetBatchId": str(cheap.id)}
    # The first trek is sold by package, so there is no single price to assume.
    unpriced = await client.post(
        f"/api/admin/bookings/{booking.id}/moves/preview", headers=ops, json=back
    )
    assert unpriced.status_code == 409
    quote, res = await _move(client, booking, ops, {**back, "newFareInr": 15000})
    assert (quote["overpaidPaise"], quote["movedBalanceDueInr"]) == (250000, 0)
    assert res.json()["newBookingId"] is None

    small = await _another_batch(db_session, batch, total_seats=4)
    full = await client.post(
        f"/api/admin/bookings/{booking.id}/moves/preview",
        headers=ops,
        json={**everyone, "targetBatchId": str(small.id)},
    )
    assert full.status_code == 409
    _, leader = await _make_admin(db_session, AdminRoleSlug.TREK_LEADER)
    denied = await client.post(
        f"/api/admin/bookings/{booking.id}/moves/preview",
        headers=leader,
        json={**everyone, "targetBatchId": str(small.id)},
    )
    assert denied.status_code == 403


@pytest.mark.asyncio
async def test_handed_over_gear_cannot_be_cancelled(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    batch, booking, people = await _group(db_session)
    _, ops = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)
    _, leader = await _make_admin(db_session, AdminRoleSlug.TREK_LEADER)
    booking.gear_addons = [
        {
            "item_id": "boots",
            "name": "Boots",
            "mode": "RENT",
            "quantity": 2,
            "unit_price_inr": 200,
            "line_total_inr": 400,
        }
    ]
    booking.addons_total_inr = 400
    booking.total_amount_inr += 400
    booking.balance_due_inr += 400
    await db_session.commit()
    url = f"/api/admin/bookings/{booking.id}/gear"
    assert (await client.get(url, headers=ops)).json()[0]["status"] is None
    assert (await client.get(url, headers=leader)).status_code == 404
    body = {
        "travelerIds": [str(people[0])],
        "chargeInr": 0,
        "gear": [{"itemId": "boots", "mode": "RENT", "quantity": 1}],
    }
    preview = f"/api/admin/bookings/{booking.id}/cancellations/preview"
    assert (await client.post(preview, headers=ops, json=body)).status_code == 200
    line = {"itemId": "boots", "mode": "RENT", "status": "ISSUED"}
    assert (await client.put(url, headers=ops, json=line)).json()[0]["status"] == "ISSUED"
    assert (await client.post(preview, headers=ops, json=body)).status_code == 409
    missing = await client.put(url, headers=ops, json={**line, "itemId": "tent"})
    assert missing.status_code == 404
