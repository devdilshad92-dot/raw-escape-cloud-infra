"""Planned costs, demand, sales, finance checks, leaders and content quality."""

import uuid
from datetime import UTC, date, datetime, timedelta
from types import SimpleNamespace
from typing import Any

import pytest
from httpx import AsyncClient
from pydantic import ValidationError
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.clock import today_ist
from app.models import (
    AdminRoleSlug,
    Batch,
    BatchWaitlistEntry,
    Booking,
    EnquiryLead,
    FinanceEntry,
    Payment,
    SiteSettings,
    StaffTimeOff,
    Trip,
    Vendor,
    VendorBill,
)
from app.schemas.insights import CostEstimateLine, InsightsConfig, resolve_insights_config
from app.services.insights.content import trip_gaps
from app.services.insights.demand import classify_pace, estimate_sell_out
from app.services.insights.money import _Money, build_projection
from app.services.insights.sales import rank_waitlist, score_lead_priority
from tests.test_booking_actions import _make_admin, _seed_booking
from tests.test_offline_bookings_and_exports import _seed_trip_and_batch

TODAY = date(2026, 12, 19)


async def _configure(db: AsyncSession, **values: Any) -> None:
    row = await db.scalar(select(SiteSettings).limit(1))
    if row is None:
        row = SiteSettings(site_title="Raw Escape", hero_headline="Trek")
        db.add(row)
    row.insights_config = values
    await db.commit()


def _batch(**values: Any) -> Any:
    base = {
        "id": uuid.uuid4(),
        "batch_code": "B1",
        "start_date": TODAY + timedelta(days=20),
        "price_inr": 3000,
        "total_seats": 10,
        "blocked_seats": 0,
    }
    return SimpleNamespace(**{**base, **values})


def _pnl(collected: int = 0, refunded: int = 0, **expenses: int) -> Any:
    return SimpleNamespace(
        collected_paise=collected,
        refunded_paise=refunded,
        moved_paise=0,
        margin_paise=0,
        tax_collected_paise=0,
        credit_used_paise=0,
        expense_by_category_paise=expenses,
    )


def _project(batch: Any, pnl: Any, lines: dict[str, list[dict[str, Any]]], **money: Any) -> Any:
    state = _Money(**money)
    for category, rows in lines.items():
        state.lines[category] = [CostEstimateLine(category=category, **r) for r in rows]
    return build_projection(batch, SimpleNamespace(title="Trek", packages=[]), pnl, state)


def test_break_even_counts_vehicles_in_steps_and_costs_once() -> None:
    plan = {
        "TAXI_JEEP": [{"basis": "PER_VEHICLE", "amount_inr": 6000, "seats_per_vehicle": 4}],
        "RESORT_FOOD": [{"basis": "PER_TRAVELLER", "amount_inr": 500}],
        "LOCAL_GUIDE": [{"basis": "FIXED", "amount_inr": 2000}],
    }
    # 2 travellers: income 6,000; cost 6,000 + 1,000 + 2,000.
    result = _project(_batch(), _pnl(600000), plan, seats=2)
    assert result.projected_profit_paise == -300000
    # 4 travellers: 12,000 income against 6,000 + 2,000 + 2,000.
    assert (result.break_even_status, result.break_even_seats, result.seats_needed) == (
        "SEATS_NEEDED",
        4,
        2,
    )
    # The real jeep bill replaces its plan instead of adding to it.
    paid = _project(_batch(), _pnl(600000, TAXI_JEEP=650000), plan, seats=2)
    assert paid.projected_cost_paise == 650000 + 100000 + 200000
    done = {**plan, "TAXI_JEEP": [{**plan["TAXI_JEEP"][0], "is_complete": True}]}
    cheaper = _project(_batch(), _pnl(600000, TAXI_JEEP=400000), done, seats=2)
    assert cheaper.projected_cost_paise == 400000 + 100000 + 200000


def test_break_even_special_cases() -> None:
    none = _project(_batch(), _pnl(), {})
    assert (none.break_even_status, none.break_even_seats) == ("COSTS_MISSING", None)
    assert none.incomplete and "OTHER" not in none.missing_categories

    per_head = {"RESORT_FOOD": [{"basis": "PER_TRAVELLER", "amount_inr": 3200}]}
    assert _project(_batch(), _pnl(), per_head, seats=0).break_even_status == "LOSS_PER_SEAT"
    huge = {"OTHER": [{"basis": "FIXED", "amount_inr": 90000}]}
    assert _project(_batch(), _pnl(), huge, seats=0).break_even_status == "NOT_REACHABLE"
    small = {"OTHER": [{"basis": "FIXED", "amount_inr": 2000}]}
    reached = _project(_batch(), _pnl(300000), small, seats=1)
    assert (reached.break_even_status, reached.seats_needed) == ("REACHED", None)


def test_vehicle_cost_needs_seats_and_lead_points_add_to_100() -> None:
    with pytest.raises(ValidationError):
        CostEstimateLine(category="TAXI_JEEP", basis="PER_VEHICLE", amount_inr=10)
    with pytest.raises(ValidationError):
        CostEstimateLine(category="ROCKET", basis="FIXED", amount_inr=10)
    with pytest.raises(ValidationError):
        InsightsConfig.model_validate({"lead_weights": {"follow_up": 30}})
    # Damaged settings fall back to safe defaults with every new rule off.
    fallback = resolve_insights_config({"lead_high_from": "x"})
    assert not (fallback.lead_priority_enabled or fallback.demand_alerts_enabled)


def test_pace_and_sell_out_need_evidence() -> None:
    config = InsightsConfig()
    pace = {"days_to_start": 10, "seats_left": 8, "config": config}
    assert classify_pace(occupancy=20, new_7d=1, **pace)[0] == "SLOW"
    assert classify_pace(occupancy=20, new_7d=5, **pace)[0] == "FAST"
    assert classify_pace(occupancy=50, new_7d=1, **pace)[0] == "NORMAL"

    facts: dict[str, Any] = {
        "today": TODAY,
        "start": TODAY + timedelta(days=30),
        "seats_left": 6,
        "net_7d": 3,
        "net_14d": 4,
        "config": config,
    }
    assert estimate_sell_out(past=4, **facts) is None
    found = estimate_sell_out(past=5, **facts)
    assert found is not None
    assert (found.earliest - TODAY).days == 14 and (found.latest - TODAY).days == 21
    assert estimate_sell_out(past=5, **{**facts, "net_7d": 0}) is None


def test_waitlist_keeps_the_queue_unless_exact_fit_is_chosen() -> None:
    entries: Any = [SimpleNamespace(seats_requested=n) for n in (5, 1, 3)]
    assert [(p, e) for _, p, e in rank_waitlist(entries, 3, exact_first=False)] == [
        (2, False),
        (3, True),
    ]
    assert [p for _, p, _ in rank_waitlist(entries, 3, exact_first=True)] == [3, 2]


def test_lead_score_is_explained_and_bounded() -> None:
    lead: Any = SimpleNamespace(
        id=uuid.uuid4(),
        follow_up_on=TODAY,
        status="QUOTED",
        group_size="7+",
        interested_trip_slug="trek",
        preferred_month=12,
    )
    best = score_lead_priority(
        lead, config=InsightsConfig(), today=TODAY, days_to_departure=5, returning=True
    )
    assert (best.score, best.level) == (100, "HIGH")
    assert sum(p.points for p in best.parts) == 100
    empty: Any = SimpleNamespace(
        id=uuid.uuid4(),
        follow_up_on=TODAY + timedelta(days=9),
        status="NEW",
        group_size=None,
        interested_trip_slug=None,
        preferred_month=None,
    )
    low = score_lead_priority(
        empty, config=InsightsConfig(), today=TODAY, days_to_departure=None, returning=False
    )
    assert (low.score, low.level) == (5, "LOW")


def test_content_check_flags_copied_places_and_altitude_mismatch() -> None:
    def trip(**values: Any) -> Trip:
        return Trip(
            id=uuid.uuid4(),
            title="Wayanad",
            region="Kerala",
            latitude=31.08,
            longitude=78.12,
            max_altitude_m=3810,
            itinerary=[{"day": 1, "title": "Walk", "altitude_ft": 3000}],
            **values,
        )

    ours = trip(base_price_inr=0, packages=[])
    theirs = trip(base_price_inr=100, packages=[])
    theirs.title, theirs.region = "Kedarkantha", "Uttarakhand"
    messages = " ".join(g.message for g in trip_gaps(ours, [ours, theirs]))
    assert "Kedarkantha" in messages and "do not agree" in messages
    assert "Set a price above zero." in messages


@pytest.mark.asyncio
async def test_settings_are_for_super_admins(client: AsyncClient, db_session: AsyncSession) -> None:
    await _configure(db_session)
    _, boss = await _make_admin(db_session, AdminRoleSlug.SUPER_ADMIN)
    _, ops = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)
    url = "/api/admin/insights-settings"
    current = (await client.get(url, headers=boss)).json()
    assert current["leadPriorityEnabled"] is False
    assert (await client.put(url, headers=ops, json=current)).status_code == 403
    bad = {**current, "leadHighFrom": 20}
    assert (await client.put(url, headers=boss, json=bad)).status_code == 422
    good = {**current, "leadPriorityEnabled": True}
    assert (await client.put(url, headers=boss, json=good)).status_code == 200
    assert (await client.get(url, headers=boss)).json()["leadPriorityEnabled"] is True


@pytest.mark.asyncio
async def test_each_role_sees_only_its_own_insights(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    await _configure(db_session)
    _, batch = await _seed_trip_and_batch(db_session)
    ops, finance, content, leader = (
        AdminRoleSlug.OPERATIONS_MANAGER,
        AdminRoleSlug.FINANCE_MANAGER,
        AdminRoleSlug.CONTENT_MANAGER,
        AdminRoleSlug.TREK_LEADER,
    )
    headers = {r: (await _make_admin(db_session, r))[1] for r in (ops, finance, content, leader)}
    allowed = {
        "/insights/projections": {ops, finance},
        f"/batches/{batch.id}/cost-estimates": {ops, finance},
        "/insights/demand": {ops, finance},
        "/insights/waitlist-matches": {ops},
        "/insights/lead-priorities": {ops},
        "/insights/follow-ups": {ops},
        "/finance/review": {finance},
        "/finance/cash-flow": {finance},
        f"/batches/{batch.id}/leader-suggestions": {ops},
        "/data-quality": {ops, content},
        "/insights-settings": set(),
    }
    for path, roles in allowed.items():
        for role, auth in headers.items():
            status = (await client.get(f"/api/admin{path}", headers=auth)).status_code
            assert status == (200 if role in roles else 403), (path, role)


@pytest.mark.asyncio
async def test_cost_plan_matches_the_money_tab(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _, batch = await _seed_trip_and_batch(db_session)
    booking = await _seed_booking(db_session, batch, total_inr=6000, balance_due_inr=2000)
    vendor = Vendor(name="Jeeps", category="TRANSPORT")
    db_session.add_all(
        [
            vendor,
            Payment(
                booking_id=booking.id,
                provider="razorpay",
                provider_order_id="order_1",
                amount_paise=400000,
                status="CAPTURED",
                captured_at=datetime.now(UTC),
            ),
        ]
    )
    await db_session.flush()
    for status, amount in (("APPROVED", 100000), ("PENDING", 50000), ("REJECTED", 900000)):
        db_session.add(
            FinanceEntry(
                batch_id=batch.id,
                kind="EXPENSE",
                category="RESORT_FOOD",
                amount_paise=amount,
                entry_date=today_ist(),
                approval_status=status,
            )
        )
    db_session.add(
        VendorBill(
            vendor_id=vendor.id,
            batch_id=batch.id,
            description="Two jeeps",
            amount_paise=120000,
            bill_date=today_ist(),
        )
    )
    await db_session.commit()
    _, ops = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)
    url = f"/api/admin/batches/{batch.id}/cost-estimates"
    lines = [{"category": "RESORT_FOOD", "basis": "PER_TRAVELLER", "amountInr": 1000}]
    saved = await client.put(url, headers=ops, json={"lines": lines})
    assert saved.status_code == 200, saved.text
    body = saved.json()["projection"]
    assert body["projectedIncomePaise"] == 600000
    # Food: 1,500 real against 2,000 planned. Transport: the 1,200 bill.
    assert body["projectedCostPaise"] == 200000 + 120000
    food = next(c for c in body["categories"] if c["category"] == "RESORT_FOOD")
    assert (food["actualPaise"], food["committedPaise"], food["stillExpectedPaise"]) == (
        100000,
        50000,
        50000,
    )
    listed = (await client.get("/api/admin/insights/projections", headers=ops)).json()
    assert listed[0]["projectedProfitPaise"] == body["projectedProfitPaise"] == 280000
    missing = f"/api/admin/batches/{uuid.uuid4()}/cost-estimates"
    assert (await client.put(missing, headers=ops, json={"lines": []})).status_code == 404


@pytest.mark.asyncio
async def test_demand_waitlist_and_leads(client: AsyncClient, db_session: AsyncSession) -> None:
    await _configure(db_session, lead_priority_enabled=True)
    trip, batch = await _seed_trip_and_batch(db_session, total_seats=5)
    await _seed_booking(db_session, batch, seat_count=2)
    for name, seats, phone in (
        ("Big Group", 5, "+919800000001"),
        ("Two Friends", 2, "+919800000002"),
        ("Asha Menon", 1, "+919845012345"),  # already booked
    ):
        db_session.add(
            BatchWaitlistEntry(
                batch_id=batch.id,
                name=name,
                email=f"{seats}@example.com",
                phone=phone,
                seats_requested=seats,
            )
        )
        await db_session.commit()
    far = (batch.start_date.month + 5) % 12 + 1
    db_session.add(
        EnquiryLead(
            full_name="Ravi",
            phone="+919800000009",
            source_channel="WHATSAPP",
            lead_score="WARM",
            interested_trip_slug=trip.slug,
            preferred_month=far,
        )
    )
    await db_session.commit()
    _, ops = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)

    demand = (await client.get("/api/admin/insights/demand", headers=ops)).json()
    row = demand["departures"][0]
    assert (row["travellingSeats"], row["newSeats7D"], row["occupancyPercent"]) == (2, 2, 40)
    assert row["sellOut"] is None and row["historyNote"]
    assert demand["unmet"][0]["leadMonthsWithoutDeparture"] == {str(far): 1}

    matches = (await client.get("/api/admin/insights/waitlist-matches", headers=ops)).json()
    assert [m["name"] for m in matches] == ["Two Friends"]
    assert matches[0]["position"] == 2 and "Two" in matches[0]["message"]

    leads = (await client.get("/api/admin/insights/lead-priorities", headers=ops)).json()
    assert leads["enabled"] and len(leads["items"]) == 1
    # No phone or name travels with the score.
    assert set(leads["items"][0]) == {"leadId", "score", "level", "parts"}


@pytest.mark.asyncio
async def test_finance_review_asks_to_check_and_cash_flow_adds_up(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _, batch = await _seed_trip_and_batch(db_session)
    await _seed_booking(db_session, batch, total_inr=6000, balance_due_inr=2000)
    vendor = Vendor(name="Homestay", category="STAY")
    db_session.add(vendor)
    await db_session.flush()
    today = today_ist()
    for gap in (0, 3):
        db_session.add(
            VendorBill(
                vendor_id=vendor.id,
                description=f"Stay {gap}",
                amount_paise=100000,
                bill_date=today - timedelta(days=gap + 10),
                due_date=today - timedelta(days=2) if gap else None,
            )
        )
        db_session.add(
            FinanceEntry(
                batch_id=batch.id,
                kind="EXPENSE",
                category="TAXI_JEEP",
                amount_paise=300000,
                entry_date=today - timedelta(days=gap),
                approval_status="APPROVED",
            )
        )
    await db_session.commit()
    _, finance = await _make_admin(db_session, AdminRoleSlug.FINANCE_MANAGER)
    review = (await client.get("/api/admin/finance/review", headers=finance)).json()["items"]
    found = [i["check"] for i in review]
    assert sorted(found) == [
        "BILL_OVERDUE",
        "NO_RECEIPT",
        "NO_RECEIPT",
        "POSSIBLE_DUPLICATE_BILL",
        "POSSIBLE_DUPLICATE_EXPENSE",
    ]
    assert not any("fraud" in (i["title"] + i["why"]).lower() for i in review)

    flow = (await client.get("/api/admin/finance/cash-flow", headers=finance)).json()
    sixty = flow["periods"][-1]
    assert (sixty["inPaise"], sixty["outPaise"], sixty["netPaise"]) == (200000, 100000, 100000)
    assert [u["amountPaise"] for u in flow["undated"]] == [-100000]


@pytest.mark.asyncio
async def test_leader_suggestions_explain_conflicts(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    trip, batch = await _seed_trip_and_batch(db_session)
    _, ops = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)
    away, _ = await _make_admin(db_session, AdminRoleSlug.TREK_LEADER)
    busy, _ = await _make_admin(db_session, AdminRoleSlug.TREK_LEADER)
    free, _ = await _make_admin(db_session, AdminRoleSlug.TREK_LEADER)
    db_session.add(
        StaffTimeOff(admin_user_id=away.id, start_date=batch.end_date, end_date=batch.end_date)
    )
    past = today_ist() - timedelta(days=30)
    for leader, start in ((busy, batch.start_date), (free, past)):
        db_session.add(
            Batch(
                trip_id=trip.id,
                batch_code=f"B{uuid.uuid4().hex[:6]}",
                start_date=start,
                end_date=start + timedelta(days=1),
                price_inr=3000,
                total_seats=5,
                coordinator_admin_id=leader.id,
            )
        )
    await db_session.commit()
    url = f"/api/admin/batches/{batch.id}/leader-suggestions"
    rows = (await client.get(url, headers=ops)).json()
    assert rows[0]["adminId"] == str(free.id) and rows[0]["ledThisTrek"] == 1
    assert {r["adminId"] for r in rows if not r["available"]} == {str(away.id), str(busy.id)}
    await db_session.refresh(batch)
    assert batch.coordinator_admin_id is None  # a suggestion never assigns anyone


@pytest.mark.asyncio
async def test_follow_ups_respect_consent(client: AsyncClient, db_session: AsyncSession) -> None:
    trip, batch = await _seed_trip_and_batch(db_session)
    dropped = await _seed_booking(db_session, batch, status="EXPIRED", lead_name="Nila Roy")
    dropped.lead_phone = "+919800000011"
    start = today_ist() - timedelta(days=5)
    done = Batch(
        trip_id=trip.id,
        batch_code="DONE1",
        start_date=start,
        end_date=start + timedelta(days=1),
        price_inr=3000,
        total_seats=10,
    )
    db_session.add(done)
    await db_session.commit()
    silent: Booking = await _seed_booking(db_session, done)
    _, ops = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)
    url = "/api/admin/insights/follow-ups"
    kinds = [i["kind"] for i in (await client.get(url, headers=ops)).json()]
    assert kinds == ["ABANDONED_CHECKOUT"]
    silent.whatsapp_opt_in = True
    await db_session.commit()
    kinds = [i["kind"] for i in (await client.get(url, headers=ops)).json()]
    assert kinds == ["ABANDONED_CHECKOUT", "REVIEW_REQUEST"]
