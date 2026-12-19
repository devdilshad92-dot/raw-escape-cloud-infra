"""Refund rules at checkout, seat and bed checks, opt-in alerts, and the newer triggers."""

import uuid
from datetime import UTC, date, datetime, timedelta
from typing import Any

import pytest
from httpx import AsyncClient
from sqlalchemy import event, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.clock import today_ist
from app.models import (
    AdminRoleSlug,
    Batch,
    BatchCostEstimate,
    BatchRoom,
    BatchVehicle,
    Booking,
    CancellationPolicy,
    Quotation,
    StaffTask,
    Trip,
)
from app.services.automations import run_automations_pass
from tests.test_automations import _rule
from tests.test_booking_actions import _make_admin, _seed_booking
from tests.test_cancellations import RULES, _cancel, _group
from tests.test_insights import _configure
from tests.test_offline_bookings_and_exports import _seed_trip_and_batch


async def _publish(db: AsyncSession, starts: date, name: str = "Standard") -> CancellationPolicy:
    policy = CancellationPolicy(
        name=name,
        rules=RULES,
        status="PUBLISHED",
        effective_from=starts,
        published_at=datetime.now(UTC),
    )
    db.add(policy)
    await db.commit()
    return policy


@pytest.mark.asyncio
async def test_customer_accepts_the_rules_in_force(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    await _configure(db_session)
    trip, batch = await _seed_trip_and_batch(db_session)
    trip.packages = []
    await db_session.commit()
    url = f"/api/public/trips/{trip.slug}/refund-rules"
    body: dict[str, Any] = {
        "batchId": str(batch.id),
        "seatCount": 1,
        "leadName": "Asha Menon",
        "leadEmail": "asha@example.com",
        "leadPhone": "+919845012345",
    }

    # Nothing published: nothing to accept.
    assert (await client.get(url)).json() is None
    first = await client.post("/api/public/bookings", json=body)
    assert first.status_code == 201, first.text

    policy = await _publish(db_session, today_ist())
    shown = (await client.get(url)).json()
    assert shown["policyId"] == str(policy.id)
    assert shown["rules"]["tiers"][0] == {"minDaysBefore": 15, "refundPercent": 100}

    body["leadEmail"], body["leadPhone"] = "ravi@example.com", "+919845099999"
    for wrong in (None, str(uuid.uuid4())):
        refused = await client.post(
            "/api/public/bookings", json={**body, "acceptedPolicyId": wrong}
        )
        assert refused.status_code == 409
        assert refused.json()["error"]["code"] == "refund_policy_not_accepted"
    done = await client.post(
        "/api/public/bookings", json={**body, "acceptedPolicyId": shown["policyId"]}
    )
    assert done.status_code == 201, done.text
    saved = await db_session.scalar(select(Booking).where(Booking.lead_phone == "+919845099999"))
    assert saved is not None and saved.cancellation_policy_accepted_at is not None
    assert saved.cancellation_policy_snapshot["policy_id"] == str(policy.id)

    trip.is_published = False
    await db_session.commit()
    assert (await client.get(url)).status_code == 404


@pytest.mark.asyncio
async def test_too_few_vehicle_seats_and_beds_are_raised(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _, batch = await _seed_trip_and_batch(db_session)
    batch.start_date = today_ist() + timedelta(days=2)
    batch.end_date = batch.start_date
    await _seed_booking(db_session, batch, seat_count=5)
    _, ops = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)
    url = f"/api/admin/departures/{batch.id}"

    async def checks() -> dict[str, Any]:
        found = (await client.get(url, headers=ops)).json()["checks"]
        return {c["key"]: c for c in found}

    assert "vehicle_seats" not in await checks()
    jeep = BatchVehicle(batch_id=batch.id, label="Jeep", capacity=4)
    db_session.add_all([jeep, BatchRoom(batch_id=batch.id, label="Dorm", capacity=6)])
    await db_session.commit()
    now = await checks()
    assert (now["vehicle_seats"]["done"], now["vehicle_seats"]["fix"]) == (False, "logistics")
    assert now["vehicle_seats"]["mandatory"] is False
    assert now["room_beds"]["done"] is True

    async def raised() -> list[str]:
        found = (await client.get("/api/admin/attention", headers=ops)).json()
        return [f for i in found if i["key"] == "resource_shortfall" for f in i["figures"]]

    assert await raised() == ["4 seats for 5 travellers"]
    jeep.capacity = 7
    await db_session.commit()
    assert await raised() == []


@pytest.mark.asyncio
async def test_break_even_and_slow_sales_alerts_follow_settings_and_roles(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    await _configure(
        db_session,
        break_even_alerts_enabled=True,
        demand_alerts_enabled=True,
        break_even_alert_days=30,
    )
    trip, batch = await _seed_trip_and_batch(db_session)
    db_session.add(
        BatchCostEstimate(batch_id=batch.id, category="OTHER", basis="FIXED", amount_inr=8000)
    )
    await db_session.commit()
    _, ops = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)
    leader, leader_h = await _make_admin(db_session, AdminRoleSlug.TREK_LEADER)
    batch.coordinator_admin_id = leader.id
    await db_session.commit()

    items = (await client.get("/api/admin/attention", headers=ops)).json()
    found = {i["key"]: i for i in items}
    assert "needs 3 more seat(s) to break even" in found["below_break_even"]["title"]
    assert found["demand_slow"]["tab"] == "demand"
    # Money and sales stay off a trek leader's list.
    leader_items = (await client.get("/api/admin/attention", headers=leader_h)).json()
    assert not {"below_break_even", "demand_slow"} & {i["key"] for i in leader_items}

    # The number of queries must not grow with the number of departures.
    bind = db_session.get_bind()
    counted = [0]

    def count(*_: Any) -> None:
        counted[0] += 1

    async def measure(first: int) -> int:
        for n in range(first, first + 3):
            start = today_ist() + timedelta(days=3 + n)
            db_session.add(
                Batch(
                    trip_id=trip_id,
                    batch_code=f"Q{n}",
                    start_date=start,
                    end_date=start,
                    price_inr=3000,
                    total_seats=10,
                )
            )
        await db_session.commit()
        db_session.expunge_all()
        counted[0] = 0
        res = await client.get("/api/admin/attention", headers=ops)
        assert res.status_code == 200
        return counted[0]

    trip_id = trip.id
    event.listen(bind, "before_cursor_execute", count)
    try:
        assert await measure(0) == await measure(3)
    finally:
        event.remove(bind, "before_cursor_execute", count)


@pytest.mark.asyncio
async def test_new_triggers_act_once_and_stop_when_solved(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    batch, booking, people = await _group(db_session)
    _, ops = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)
    done = await _cancel(client, booking.id, ops, {"travelerIds": [str(people[0])], "chargeInr": 0})
    assert done.status_code == 200, done.text
    trip = await db_session.get(Trip, batch.trip_id)
    assert trip is not None
    db_session.add_all(
        [
            Quotation(
                reference="Q-1",
                customer_name="Ravi",
                trip_id=trip.id,
                seat_count=4,
                status="SENT",
                valid_until=today_ist() + timedelta(days=2),
            ),
            _rule("QUOTATION_EXPIRING", "CREATE_TASK", {"title": "Quote"}, days=3),
            _rule("DEPARTURE_NOT_READY", "CREATE_TASK", {"title": "Ready"}, days=90),
            _rule("CANCELLATION_REFUND_DUE", "CREATE_TASK", {"title": "Refund"}, hours=24),
        ]
    )
    await db_session.commit()
    now = datetime.now(UTC)
    # The refund is not a day old yet.
    assert (await run_automations_pass(db_session, now=now))["done"] == 2
    assert (await run_automations_pass(db_session, now=now + timedelta(hours=25)))["done"] == 1
    assert (await run_automations_pass(db_session, now=now + timedelta(hours=49)))["done"] == 0
    assert await db_session.scalar(select(func.count(StaffTask.id))) == 3
    details = list(await db_session.scalars(select(StaffTask.details)))
    assert not any("Ravi" in (d or "") for d in details)


@pytest.mark.asyncio
async def test_new_triggers_need_their_limits(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _, boss = await _make_admin(db_session, AdminRoleSlug.SUPER_ADMIN)
    for trigger, field in (
        ("QUOTATION_EXPIRING", "days"),
        ("DEPARTURE_NOT_READY", "days"),
        ("CANCELLATION_REFUND_DUE", "hours"),
    ):
        body = {
            "name": trigger,
            "trigger": trigger,
            "conditions": {},
            "action": "CREATE_TASK",
            "actionConfig": {"title": "Look"},
        }
        url = "/api/admin/automations/rules"
        assert (await client.post(url, headers=boss, json=body)).status_code == 422
        body["conditions"] = {field: 3}
        made = await client.post(url, headers=boss, json=body)
        assert made.status_code == 201, made.text
