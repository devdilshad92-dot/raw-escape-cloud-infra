"""Tests for automation rules, RBAC, dry-run, idempotency, concurrency, retry, cap & backfill."""

import uuid
from datetime import UTC, datetime, timedelta

import pytest
from httpx import AsyncClient
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.clock import today_ist
from app.models import (
    AdminNotification,
    AdminRoleSlug,
    AutomationRule,
    AutomationRun,
    AutomationRunStatus,
    Booking,
    BookingStatus,
    BookingStatusHistory,
    Customer,
    EnquiryLead,
    LeadScore,
    LeadSourceChannel,
    LeadStatus,
    StaffTask,
)
from app.services.automations import run_automations_pass
from tests.test_offline_bookings_and_exports import _seed_trip_and_batch
from tests.test_rbac_team import _make_admin


@pytest.mark.asyncio
async def test_automations_rbac_and_forbidden_action(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _, super_h = await _make_admin(db_session, AdminRoleSlug.SUPER_ADMIN)
    _, ops_h = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)
    _, finance_h = await _make_admin(db_session, AdminRoleSlug.FINANCE_MANAGER)

    # Forbidden actions rejected with 422
    for bad_action in ("ISSUE_REFUND", "SEND_WHATSAPP", "CHANGE_ROLE", "ADJUST_PRICE"):
        res = await client.post(
            "/api/admin/automations/rules",
            headers=super_h,
            json={
                "name": "Bad rule",
                "trigger": "FOLLOWUP_OVERDUE",
                "conditions": {},
                "action": bad_action,
                "actionConfig": {"title": "Nope"},
            },
        )
        assert res.status_code == 422

    # Valid rule created inactive by default
    create_res = await client.post(
        "/api/admin/automations/rules",
        headers=super_h,
        json={
            "name": "Overdue follow-up task",
            "trigger": "FOLLOWUP_OVERDUE",
            "conditions": {},
            "action": "CREATE_TASK",
            "actionConfig": {"title": "Call overdue lead", "priority": "HIGH"},
        },
    )
    assert create_res.status_code == 201
    rule = create_res.json()
    assert rule["isActive"] is False
    rule_id = rule["id"]

    # Ops can read rules, meta, runs, and dry-run, but cannot mutate
    assert (await client.get("/api/admin/automations/meta", headers=ops_h)).status_code == 200
    assert len((await client.get("/api/admin/automations/rules", headers=ops_h)).json()) == 1
    assert (
        await client.post(f"/api/admin/automations/rules/{rule_id}/dry-run", headers=ops_h)
    ).status_code == 200
    assert (await client.get("/api/admin/automations/runs", headers=ops_h)).status_code == 200

    assert (
        await client.post(
            "/api/admin/automations/rules",
            headers=ops_h,
            json={
                "name": "Ops try",
                "trigger": "FOLLOWUP_OVERDUE",
                "action": "CREATE_TASK",
                "actionConfig": {"title": "Nope"},
            },
        )
    ).status_code == 403
    assert (
        await client.patch(
            f"/api/admin/automations/rules/{rule_id}",
            headers=ops_h,
            json={"isActive": True},
        )
    ).status_code == 403
    assert (
        await client.delete(f"/api/admin/automations/rules/{rule_id}", headers=ops_h)
    ).status_code == 403

    # Finance has no access
    assert (await client.get("/api/admin/automations/rules", headers=finance_h)).status_code == 403


@pytest.mark.asyncio
async def test_inactive_rule_dry_run_and_once_per_subject(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _, super_h = await _make_admin(db_session, AdminRoleSlug.SUPER_ADMIN)
    old_time = datetime.now(UTC) - timedelta(hours=48)
    lead = EnquiryLead(
        full_name="Stale Lead",
        phone="+919800001111",
        source_channel=LeadSourceChannel.INSTAGRAM.value,
        lead_score=LeadScore.HOT.value,
        status=LeadStatus.NEW.value,
        created_at=old_time,
        updated_at=old_time,
    )
    db_session.add(lead)
    await db_session.commit()

    create_res = await client.post(
        "/api/admin/automations/rules",
        headers=super_h,
        json={
            "name": "Stale lead alert",
            "trigger": "LEAD_STALE",
            "conditions": {"hours": 24},
            "action": "CREATE_TASK",
            "actionConfig": {"title": "Follow up stale lead", "priority": "HIGH"},
            "isActive": False,
        },
    )
    rule_id = create_res.json()["id"]

    # Dry run shows matching lead without writing runs or tasks
    dry_res = await client.post(
        f"/api/admin/automations/rules/{rule_id}/dry-run", headers=super_h
    )
    assert dry_res.status_code == 200
    assert dry_res.json()["count"] == 1
    assert await db_session.scalar(select(func.count(AutomationRun.id))) == 0
    assert await db_session.scalar(select(func.count(StaffTask.id))) == 0

    # Inactive rule does nothing
    stats_inactive = await run_automations_pass(db_session)
    assert stats_inactive["claimed"] == 0
    assert await db_session.scalar(select(func.count(StaffTask.id))) == 0

    # Activate rule
    act_res = await client.patch(
        f"/api/admin/automations/rules/{rule_id}",
        headers=super_h,
        json={"isActive": True},
    )
    assert act_res.status_code == 200

    # First pass creates task once; second pass does nothing (once per subject)
    stats1 = await run_automations_pass(db_session)
    assert stats1["done"] == 1
    stats2 = await run_automations_pass(db_session)
    assert stats2["claimed"] == 0
    assert stats2["done"] == 0
    assert await db_session.scalar(select(func.count(StaffTask.id))) == 1


@pytest.mark.asyncio
async def test_booking_confirmed_does_not_backfill_and_adds_customer_tag(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _, super_h = await _make_admin(db_session, AdminRoleSlug.SUPER_ADMIN)
    _, batch = await _seed_trip_and_batch(db_session)

    old_cust = Customer(phone="+919800002221", full_name="Old Trekker", tags=[])
    new_cust = Customer(phone="+919800002222", full_name="New Trekker", tags=[])
    db_session.add_all([old_cust, new_cust])
    await db_session.flush()

    old_booking = Booking(
        public_reference="RE-OLD1",
        batch_id=batch.id,
        status=BookingStatus.CONFIRMED.value,
        seat_count=1,
        unit_price_inr=2000,
        subtotal_inr=2000,
        total_amount_inr=2000,
        upfront_amount_inr=2000,
        balance_due_inr=0,
        lead_name="Old Trekker",
        lead_email="old@example.com",
        lead_phone=old_cust.phone,
        customer_id=old_cust.id,
    )
    new_booking = Booking(
        public_reference="RE-NEW1",
        batch_id=batch.id,
        status=BookingStatus.CONFIRMED.value,
        seat_count=1,
        unit_price_inr=2000,
        subtotal_inr=2000,
        total_amount_inr=2000,
        upfront_amount_inr=2000,
        balance_due_inr=0,
        lead_name="New Trekker",
        lead_email="new@example.com",
        lead_phone=new_cust.phone,
        customer_id=new_cust.id,
    )
    db_session.add_all([old_booking, new_booking])
    await db_session.flush()

    # Confirmation BEFORE rule activation
    db_session.add(
        BookingStatusHistory(
            booking_id=old_booking.id,
            from_status=BookingStatus.RESERVED.value,
            to_status=BookingStatus.CONFIRMED.value,
            created_at=datetime.now(UTC) - timedelta(hours=2),
        )
    )
    await db_session.commit()

    res = await client.post(
        "/api/admin/automations/rules",
        headers=super_h,
        json={
            "name": "Tag confirmed trekkers",
            "trigger": "BOOKING_CONFIRMED",
            "action": "ADD_CUSTOMER_TAG",
            "actionConfig": {"tag": "confirmed-auto"},
            "isActive": True,
        },
    )
    assert res.status_code == 201

    # Confirmation AFTER rule activation
    db_session.add(
        BookingStatusHistory(
            booking_id=new_booking.id,
            from_status=BookingStatus.RESERVED.value,
            to_status=BookingStatus.CONFIRMED.value,
            created_at=datetime.now(UTC) + timedelta(seconds=1),
        )
    )
    await db_session.commit()

    stats = await run_automations_pass(
        db_session, now=datetime.now(UTC) + timedelta(seconds=5)
    )
    assert stats["done"] == 1

    await db_session.refresh(old_cust)
    await db_session.refresh(new_cust)
    assert old_cust.tags == []
    assert new_cust.tags == ["confirmed-auto"]


@pytest.mark.asyncio
async def test_retry_backoff_and_pass_cap(
    db_session: AsyncSession,
) -> None:
    admin, _ = await _make_admin(db_session, AdminRoleSlug.SUPER_ADMIN)
    old_time = datetime.now(UTC) - timedelta(hours=48)
    leads = [
        EnquiryLead(
            full_name=f"Lead {i}",
            phone=f"+91981111{i:04d}",
            source_channel=LeadSourceChannel.WHATSAPP.value,
            lead_score=LeadScore.WARM.value,
            status=LeadStatus.NEW.value,
            created_at=old_time,
            updated_at=old_time,
        )
        for i in range(4)
    ]
    db_session.add_all(leads)
    rule = AutomationRule(
        name="Retry test rule",
        trigger="LEAD_STALE",
        conditions={"hours": 24},
        action="CREATE_TASK",
        action_config={"title": "Check lead"},
        is_active=True,
        activated_at=old_time,
        created_by=admin.id,
    )
    db_session.add(rule)
    await db_session.commit()

    calls = 0

    async def failing_executor(*_args: object, **_kwargs: object) -> str:
        nonlocal calls
        calls += 1
        raise RuntimeError("boom")

    t0 = datetime.now(UTC)
    # Cap of 2 actions per pass
    stats1 = await run_automations_pass(
        db_session, now=t0, max_actions=2, action_executor=failing_executor
    )
    assert stats1["failed"] == 2
    assert calls == 2

    # Immediate rerun before backoff does not retry failed ones, but claims remaining 2
    stats2 = await run_automations_pass(
        db_session, now=t0 + timedelta(seconds=10), max_actions=10, action_executor=failing_executor
    )
    assert stats2["claimed"] == 2
    assert stats2["failed"] == 2

    # After 6 minutes, all 4 are retried (attempt 2)
    stats3 = await run_automations_pass(
        db_session, now=t0 + timedelta(minutes=6), max_actions=10, action_executor=failing_executor
    )
    assert stats3["failed"] == 4

    # After 30 more minutes, attempt 3 fails and next_retry_at becomes None (stops retrying)
    stats4 = await run_automations_pass(
        db_session, now=t0 + timedelta(minutes=36), max_actions=10, action_executor=failing_executor
    )
    assert stats4["failed"] == 4

    runs = (await db_session.execute(select(AutomationRun))).scalars().all()
    assert len(runs) == 4
    assert all(r.status == AutomationRunStatus.FAILED.value for r in runs)
    assert all(r.attempts == 3 for r in runs)
    assert all(r.next_retry_at is None for r in runs)

    # No more retries even far in the future
    stats5 = await run_automations_pass(
        db_session, now=t0 + timedelta(days=2), max_actions=10, action_executor=failing_executor
    )
    assert stats5["failed"] == 0
    assert stats5["claimed"] == 0
    assert uuid.UUID(str(rule.id)) is not None


def _stale_lead(index: int, when: datetime) -> EnquiryLead:
    return EnquiryLead(
        full_name=f"Private Name {index}",
        phone=f"+91982222{index:04d}",
        source_channel=LeadSourceChannel.WHATSAPP.value,
        lead_score=LeadScore.WARM.value,
        status=LeadStatus.NEW.value,
        created_at=when,
        updated_at=when,
    )


def _rule(
    trigger: str, action: str, config: dict[str, object], **conditions: int
) -> AutomationRule:
    return AutomationRule(
        name=f"{trigger} rule",
        trigger=trigger,
        conditions=conditions,
        action=action,
        action_config=config,
        is_active=True,
        activated_at=datetime.now(UTC) - timedelta(days=5),
    )


@pytest.mark.asyncio
async def test_handled_history_never_hides_newer_matches(db_session: AsyncSession) -> None:
    old = datetime.now(UTC) - timedelta(hours=60)
    db_session.add_all([_stale_lead(i, old + timedelta(minutes=i)) for i in range(205)])
    db_session.add(_rule("LEAD_STALE", "CREATE_TASK", {"title": "Call"}, hours=24))
    await db_session.commit()

    assert (await run_automations_pass(db_session))["done"] == 200
    # The remaining five sit behind 200 handled ones.
    assert (await run_automations_pass(db_session))["done"] == 5
    assert (await run_automations_pass(db_session))["claimed"] == 0


@pytest.mark.asyncio
async def test_lead_going_quiet_again_is_a_new_occurrence(db_session: AsyncSession) -> None:
    now = datetime.now(UTC)
    lead = _stale_lead(1, now - timedelta(hours=48))
    db_session.add_all([lead, _rule("LEAD_STALE", "CREATE_TASK", {"title": "Call"}, hours=24)])
    await db_session.commit()
    assert (await run_automations_pass(db_session, now=now))["done"] == 1

    lead.updated_at = now
    await db_session.commit()
    assert (await run_automations_pass(db_session, now=now + timedelta(hours=1)))["done"] == 0
    assert (await run_automations_pass(db_session, now=now + timedelta(hours=25)))["done"] == 1


@pytest.mark.asyncio
async def test_retry_is_skipped_once_the_lead_is_converted(db_session: AsyncSession) -> None:
    now = datetime.now(UTC)
    lead = _stale_lead(1, now - timedelta(hours=48))
    db_session.add_all([lead, _rule("LEAD_STALE", "CREATE_TASK", {"title": "Call"}, hours=24)])
    await db_session.commit()

    async def failing(*_args: object) -> str:
        raise RuntimeError("boom")

    await run_automations_pass(db_session, now=now, action_executor=failing)
    lead.status = LeadStatus.CONVERTED.value
    await db_session.commit()
    stats = await run_automations_pass(db_session, now=now + timedelta(minutes=6))
    assert stats == {"done": 0, "skipped": 1, "failed": 0, "claimed": 0}
    assert await db_session.scalar(select(func.count(StaffTask.id))) == 0


@pytest.mark.asyncio
async def test_broken_rule_does_not_stop_others_and_worker_check_is_recorded(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _, super_h = await _make_admin(db_session, AdminRoleSlug.SUPER_ADMIN)
    broken = _rule("LEAD_STALE", "CREATE_TASK", {"title": "Never"})
    broken.conditions = {"hours": "not a number"}
    broken.created_at = datetime.now(UTC) - timedelta(days=1)
    good = _rule("LEAD_STALE", "CREATE_TASK", {"title": "Call"}, hours=24)
    db_session.add_all([broken, good, _stale_lead(1, datetime.now(UTC) - timedelta(hours=48))])
    await db_session.commit()
    edited_at = good.updated_at

    meta = await client.get("/api/admin/automations/meta", headers=super_h)
    assert meta.json()["lastRunAt"] is None
    stats = await run_automations_pass(db_session)
    assert (stats["done"], stats["failed"]) == (1, 1)

    # A pass with nothing to do still counts as the worker having run.
    later = datetime.now(UTC) + timedelta(minutes=10)
    await run_automations_pass(db_session, now=later)
    meta = await client.get("/api/admin/automations/meta", headers=super_h)
    assert meta.json()["lastRunAt"].startswith(later.strftime("%Y-%m-%dT%H:%M:%S"))
    await db_session.refresh(good)
    assert good.updated_at == edited_at


@pytest.mark.asyncio
async def test_notifications_hide_names_and_respect_access(db_session: AsyncSession) -> None:
    ops, _ = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)
    content, _ = await _make_admin(db_session, AdminRoleSlug.CONTENT_MANAGER)
    leader, _ = await _make_admin(db_session, AdminRoleSlug.TREK_LEADER)
    other_leader, _ = await _make_admin(db_session, AdminRoleSlug.TREK_LEADER)
    _, batch = await _seed_trip_and_batch(db_session)
    batch.start_date = today_ist() + timedelta(days=3)
    batch.end_date = batch.start_date + timedelta(days=1)
    batch.coordinator_admin_id = leader.id
    db_session.add_all(
        [
            _stale_lead(7, datetime.now(UTC) - timedelta(hours=48)),
            _rule(
                "LEAD_STALE",
                "NOTIFY_STAFF",
                {"title": "Lead waiting", "target_role": "operations_manager"},
                hours=24,
            ),
            _rule(
                "LEAD_STALE",
                "NOTIFY_STAFF",
                {"title": "Lead waiting", "assignee_admin_id": str(content.id)},
                hours=24,
            ),
            _rule(
                "LEAD_STALE",
                "CREATE_TASK",
                {"title": "Call", "assignee_admin_id": str(content.id)},
                hours=24,
            ),
            _rule(
                "DEPARTURE_IN_DAYS",
                "NOTIFY_STAFF",
                {"title": "Leaving soon", "target_role": "trek_leader"},
                days=3,
            ),
        ]
    )
    await db_session.commit()
    assert (await run_automations_pass(db_session))["done"] == 4

    notes = (await db_session.execute(select(AdminNotification))).scalars().all()
    by_admin = {note.admin_user_id: note for note in notes}
    assert set(by_admin) == {ops.id, content.id, leader.id}
    assert other_leader.id not in by_admin
    assert by_admin[ops.id].tab == "leads"
    assert by_admin[content.id].tab == "tasks"
    assert by_admin[leader.id].tab == "departures"
    assert batch.batch_code in by_admin[leader.id].title
    assert not any("Private Name" in note.title for note in notes)
    task = (await db_session.execute(select(StaffTask))).scalar_one()
    assert task.details is not None and "Private Name" not in task.details


@pytest.mark.asyncio
async def test_suspended_assignee_and_rule_settings_round_trip(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _, super_h = await _make_admin(db_session, AdminRoleSlug.SUPER_ADMIN)
    gone, _ = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)
    body = {
        "name": "Stale",
        "trigger": "LEAD_STALE",
        "conditions": {"hours": 24},
        "action": "CREATE_TASK",
        "actionConfig": {"title": "Call", "assigneeAdminId": str(gone.id)},
        "isActive": True,
    }
    created = (
        await client.post("/api/admin/automations/rules", headers=super_h, json=body)
    ).json()
    # The edit form reads these names; anything else would silently reset the rule.
    assert created["actionConfig"]["assigneeAdminId"] == str(gone.id)
    gone.is_active = False
    db_session.add(_stale_lead(1, datetime.now(UTC) - timedelta(hours=48)))
    await db_session.commit()

    assert (await run_automations_pass(db_session))["done"] == 1
    task = (await db_session.execute(select(StaffTask))).scalar_one()
    assert task.assignee_admin_id is None

    url = f"/api/admin/automations/rules/{created['id']}"
    assert (
        await client.patch(url, headers=super_h, json={"isActive": False})
    ).status_code == 200
    assert (
        await client.patch(url, headers=super_h, json={"isActive": True})
    ).status_code == 404


@pytest.mark.asyncio
async def test_customer_tag_rules_are_limited(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _, super_h = await _make_admin(db_session, AdminRoleSlug.SUPER_ADMIN)
    for trigger, conditions, tag in (
        ("DEPARTURE_IN_DAYS", {"days": 3}, "ok"),
        ("WAITLIST_SEATS_FREE", {}, "ok"),
        ("BOOKING_CONFIRMED", {}, "x" * 25),
    ):
        res = await client.post(
            "/api/admin/automations/rules",
            headers=super_h,
            json={
                "name": "Tag",
                "trigger": trigger,
                "conditions": conditions,
                "action": "ADD_CUSTOMER_TAG",
                "actionConfig": {"tag": tag},
            },
        )
        assert res.status_code == 422


@pytest.mark.asyncio
async def test_switching_to_booking_confirmed_starts_from_now(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _, super_h = await _make_admin(db_session, AdminRoleSlug.SUPER_ADMIN)
    rule = _rule("LEAD_STALE", "CREATE_TASK", {"title": "Call"}, hours=24)
    db_session.add(rule)
    await db_session.commit()
    before = datetime.now(UTC)
    res = await client.patch(
        f"/api/admin/automations/rules/{rule.id}",
        headers=super_h,
        json={"trigger": "BOOKING_CONFIRMED", "conditions": {}},
    )
    assert res.status_code == 200
    activated = datetime.fromisoformat(res.json()["activatedAt"])
    assert activated.replace(tzinfo=activated.tzinfo or UTC) >= before
