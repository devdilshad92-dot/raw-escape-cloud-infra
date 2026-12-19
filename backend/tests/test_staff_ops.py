"""Tests for staff availability, reimbursements, and notification preferences."""

import re
from datetime import timedelta
from pathlib import Path

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.clock import today_ist
from app.core.security import hash_password
from app.models import (
    AdminNotification,
    AdminNotificationPref,
    AdminRoleSlug,
    AdminUser,
    AuditLog,
    Batch,
    FinanceApprovalStatus,
    FinanceEntry,
    FinanceEntryKind,
    Trip,
)
from app.services.admin_auth import ensure_default_roles
from app.services.notifications import NOTIFICATION_KIND_MAP, load_muted_kinds, notify


async def _make_user(
    db: AsyncSession,
    email: str,
    name: str,
    role_slug: AdminRoleSlug,
    password: str = "TestPass123!",
) -> AdminUser:
    roles = await ensure_default_roles(db)
    user = AdminUser(
        email=email,
        full_name=name,
        password_hash=hash_password(password),
        role_id=roles[role_slug.value].id,
        is_active=True,
    )
    db.add(user)
    await db.commit()
    await db.refresh(user)
    return user


async def _login(client: AsyncClient, email: str, password: str = "TestPass123!") -> dict[str, str]:
    resp = await client.post("/api/admin/auth/login", json={"email": email, "password": password})
    assert resp.status_code == 200, resp.text
    token = resp.json()["accessToken"]
    return {"Authorization": f"Bearer {token}"}


async def _make_trip_and_batch(
    db: AsyncSession,
    *,
    code: str = "T22-B1",
    slug: str = "task22-trek",
    start_offset: int = 3,
    duration_days: int = 2,
    coordinator_id=None,
) -> tuple[Trip, Batch]:
    trip = Trip(
        slug=slug,
        title="Task 22 Trek",
        location_summary="Wayanad",
        duration_label="3D / 2N",
        difficulty="Moderate",
        base_price_inr=5000,
        cover_image_url="https://example.com/trek.jpg",
        cover_image_alt="Trek",
        is_published=True,
    )
    db.add(trip)
    await db.flush()
    start = today_ist() + timedelta(days=start_offset)
    end = start + timedelta(days=duration_days)
    batch = Batch(
        trip_id=trip.id,
        batch_code=code,
        start_date=start,
        end_date=end,
        price_inr=5000,
        total_seats=20,
        status="OPEN",
        is_published=True,
        coordinator_admin_id=coordinator_id,
    )
    db.add(batch)
    await db.commit()
    await db.refresh(trip)
    await db.refresh(batch)
    return trip, batch


@pytest.mark.asyncio
async def test_availability_mine_crud_validation_and_overlap(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    leader = await _make_user(
        db_session, "lead22@example.com", "Leader A", AdminRoleSlug.TREK_LEADER
    )
    other = await _make_user(
        db_session, "other22@example.com", "Leader B", AdminRoleSlug.TREK_LEADER
    )
    lead_hdr = await _login(client, leader.email)
    other_hdr = await _login(client, other.email)

    today = today_ist()
    start = (today + timedelta(days=5)).isoformat()
    end = (today + timedelta(days=8)).isoformat()

    created = await client.post(
        "/api/admin/availability/mine",
        json={"startDate": start, "endDate": end, "note": "Family wedding"},
        headers=lead_hdr,
    )
    assert created.status_code == 201, created.text
    entry_id = created.json()["id"]
    assert created.json()["note"] == "Family wedding"

    # Overlapping entry returns 409
    overlap = await client.post(
        "/api/admin/availability/mine",
        json={
            "startDate": (today + timedelta(days=7)).isoformat(),
            "endDate": (today + timedelta(days=10)).isoformat(),
        },
        headers=lead_hdr,
    )
    assert overlap.status_code == 409

    # Over 60 days returns 422
    too_long = await client.post(
        "/api/admin/availability/mine",
        json={
            "startDate": (today + timedelta(days=20)).isoformat(),
            "endDate": (today + timedelta(days=90)).isoformat(),
        },
        headers=lead_hdr,
    )
    assert too_long.status_code == 422

    # More than a year ahead returns 422
    too_far = await client.post(
        "/api/admin/availability/mine",
        json={
            "startDate": (today + timedelta(days=370)).isoformat(),
            "endDate": (today + timedelta(days=372)).isoformat(),
        },
        headers=lead_hdr,
    )
    assert too_far.status_code == 422

    # Non-manager cannot view team board or other people's notes
    board_forbidden = await client.get("/api/admin/availability", headers=lead_hdr)
    assert board_forbidden.status_code == 403

    other_mine = await client.get("/api/admin/availability/mine", headers=other_hdr)
    assert other_mine.status_code == 200
    assert other_mine.json() == []

    # Update & delete own entry
    patched = await client.patch(
        f"/api/admin/availability/mine/{entry_id}",
        json={"note": "Updated note"},
        headers=lead_hdr,
    )
    assert patched.status_code == 200
    assert patched.json()["note"] == "Updated note"

    deleted = await client.delete(f"/api/admin/availability/mine/{entry_id}", headers=lead_hdr)
    assert deleted.status_code == 204


@pytest.mark.asyncio
async def test_availability_board_coordinator_warnings_and_attention(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    ops = await _make_user(
        db_session, "ops22@example.com", "Ops Boss", AdminRoleSlug.OPERATIONS_MANAGER
    )
    leader = await _make_user(db_session, "leadw22@example.com", "Arun", AdminRoleSlug.TREK_LEADER)
    ops_hdr = await _login(client, ops.email)

    trip, batch1 = await _make_trip_and_batch(
        db_session, code="T22-1", slug="t22-w1", start_offset=2, duration_days=3
    )
    batch2 = Batch(
        trip_id=trip.id,
        batch_code="T22-2",
        start_date=batch1.start_date + timedelta(days=1),
        end_date=batch1.end_date + timedelta(days=1),
        price_inr=5000,
        total_seats=15,
        status="OPEN",
        is_published=True,
        coordinator_admin_id=leader.id,
    )
    db_session.add(batch2)
    await db_session.commit()

    # Manager adds time off for leader
    leave_resp = await client.post(
        "/api/admin/availability",
        json={
            "adminUserId": str(leader.id),
            "startDate": batch1.start_date.isoformat(),
            "endDate": batch1.start_date.isoformat(),
            "note": "Medical checkup",
        },
        headers=ops_hdr,
    )
    assert leave_resp.status_code == 201, leave_resp.text

    # Board shows both time off and departures; range > 62 days is 422
    too_wide = await client.get(
        f"/api/admin/availability?from={today_ist().isoformat()}"
        f"&to={(today_ist() + timedelta(days=70)).isoformat()}",
        headers=ops_hdr,
    )
    assert too_wide.status_code == 422

    board = await client.get(
        f"/api/admin/availability?from={today_ist().isoformat()}"
        f"&to={(today_ist() + timedelta(days=13)).isoformat()}",
        headers=ops_hdr,
    )
    assert board.status_code == 200, board.text
    leader_row = next(s for s in board.json()["staff"] if s["adminUserId"] == str(leader.id))
    assert len(leader_row["timeOff"]) == 1
    assert leader_row["timeOff"][0]["note"] == "Medical checkup"
    assert len(leader_row["departures"]) == 1

    # Pre-check returns both typed warnings
    check = await client.get(
        f"/api/admin/batches/{batch1.id}/coordinator/check?coordinatorId={leader.id}",
        headers=ops_hdr,
    )
    assert check.status_code == 200, check.text
    kinds = {w["kind"] for w in check.json()}
    assert kinds == {"overlap_batch", "time_off"}

    # Assign WARNS and still saves
    assign = await client.put(
        f"/api/admin/batches/{batch1.id}/coordinator",
        json={"coordinatorAdminId": str(leader.id)},
        headers=ops_hdr,
    )
    assert assign.status_code == 200, assign.text
    assert assign.json()["batch"]["coordinatorAdminId"] == str(leader.id)
    assert {w["kind"] for w in assign.json()["warningItems"]} == {"overlap_batch", "time_off"}

    # Attention list flags coordinator_on_leave for departure in next 7 days
    att = await client.get("/api/admin/attention", headers=ops_hdr)
    assert att.status_code == 200, att.text
    assert any(item["key"] == "coordinator_on_leave" for item in att.json())


@pytest.mark.asyncio
async def test_reimbursements_lifecycle_and_pnl_unchanged(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    super_admin = await _make_user(
        db_session, "super22@example.com", "Super", AdminRoleSlug.SUPER_ADMIN
    )
    fin = await _make_user(
        db_session, "fin22@example.com", "Finance", AdminRoleSlug.FINANCE_MANAGER
    )
    ops = await _make_user(
        db_session, "opsr22@example.com", "Ops", AdminRoleSlug.OPERATIONS_MANAGER
    )
    super_hdr = await _login(client, super_admin.email)
    fin_hdr = await _login(client, fin.email)
    ops_hdr = await _login(client, ops.email)

    _, batch = await _make_trip_and_batch(
        db_session, code="T22-R1", slug="t22-r1", start_offset=1, duration_days=2
    )
    month_str = batch.start_date.strftime("%Y-%m")

    # Ops cannot set paidByAdminId to someone else
    forbidden = await client.post(
        "/api/admin/finance/entries",
        json={
            "kind": "EXPENSE",
            "category": "TAXI_JEEP",
            "batchId": str(batch.id),
            "amountInr": "500.00",
            "entryDate": batch.start_date.isoformat(),
            "paidByAdminId": str(fin.id),
        },
        headers=ops_hdr,
    )
    assert forbidden.status_code == 403

    # MARGIN cannot be personal
    margin_err = await client.post(
        "/api/admin/finance/entries",
        json={
            "kind": "MARGIN",
            "category": "OTHER_MARGIN",
            "amountInr": "100.00",
            "paidByAdminId": str(fin.id),
        },
        headers=fin_hdr,
    )
    assert margin_err.status_code == 422

    # Ops logs own expense (approved directly if no threshold)
    e1_resp = await client.post(
        "/api/admin/finance/entries",
        json={
            "kind": "EXPENSE",
            "category": "TAXI_JEEP",
            "batchId": str(batch.id),
            "amountInr": "1200.00",
            "entryDate": batch.start_date.isoformat(),
            "paidByAdminId": str(ops.id),
            "note": "Jeep fuel",
        },
        headers=ops_hdr,
    )
    assert e1_resp.status_code == 201, e1_resp.text
    e1_id = e1_resp.json()["id"]

    # Ops may edit an entry whose payer is unchanged, but not take over someone else's.
    fin_paid = await client.post(
        "/api/admin/finance/entries",
        json={
            "kind": "EXPENSE",
            "category": "OTHER",
            "batchId": str(batch.id),
            "amountInr": "50.00",
            "entryDate": batch.start_date.isoformat(),
            "paidByAdminId": str(fin.id),
        },
        headers=fin_hdr,
    )
    fin_paid_url = f"/api/admin/finance/entries/{fin_paid.json()['id']}"
    same = await client.patch(
        fin_paid_url, json={"note": "Tea", "paidByAdminId": str(fin.id)}, headers=ops_hdr
    )
    assert same.status_code == 200, same.text
    assert same.json()["paidByAdminId"] == str(fin.id)
    for payer in (None, str(ops.id)):
        taken = await client.patch(fin_paid_url, json={"paidByAdminId": payer}, headers=ops_hdr)
        assert taken.status_code == 403
    assert (await client.delete(fin_paid_url, headers=fin_hdr)).status_code == 204

    # Finance logs an expense paid by finance (to test self-pay guard)
    e_fin = await client.post(
        "/api/admin/finance/entries",
        json={
            "kind": "EXPENSE",
            "category": "OTHER",
            "batchId": str(batch.id),
            "amountInr": "300.00",
            "entryDate": batch.start_date.isoformat(),
            "paidByAdminId": str(fin.id),
        },
        headers=fin_hdr,
    )
    assert e_fin.status_code == 201
    e_fin_id = e_fin.json()["id"]

    # Rejected entry directly in DB is never owed
    db_session.add(
        FinanceEntry(
            kind=FinanceEntryKind.EXPENSE.value,
            category="OTHER",
            batch_id=batch.id,
            amount_paise=99900,
            entry_date=batch.start_date,
            approval_status=FinanceApprovalStatus.REJECTED.value,
            paid_by_admin_id=ops.id,
        )
    )
    await db_session.commit()

    # Record P&L before reimbursement
    pnl_before = await client.get(f"/api/admin/finance/pnl?month={month_str}", headers=fin_hdr)
    assert pnl_before.status_code == 200
    expense_before = pnl_before.json()["summary"]["expensePaise"]
    profit_before = pnl_before.json()["summary"]["netProfitPaise"]

    # Ops sees only their own open reimbursements (and rejected entry is excluded)
    ops_list = await client.get("/api/admin/reimbursements?state=open", headers=ops_hdr)
    assert ops_list.status_code == 200
    assert not ops_list.json()["canManageAll"]
    assert len(ops_list.json()["items"]) == 1
    assert ops_list.json()["totalsByPerson"][0]["openPaise"] == 120000

    # Mixed people rejected (422)
    mixed = await client.post(
        "/api/admin/reimbursements/pay",
        json={"entryIds": [e1_id, e_fin_id], "method": "UPI"},
        headers=fin_hdr,
    )
    assert mixed.status_code == 422

    # Finance cannot mark own reimbursement as paid (409)
    self_pay = await client.post(
        "/api/admin/reimbursements/pay",
        json={"entryIds": [e_fin_id], "method": "CASH"},
        headers=fin_hdr,
    )
    assert self_pay.status_code == 409

    # Finance marks ops expense as paid
    paid = await client.post(
        "/api/admin/reimbursements/pay",
        json={"entryIds": [e1_id], "method": "UPI", "reference": "UTR-9988"},
        headers=fin_hdr,
    )
    assert paid.status_code == 200, paid.text
    assert paid.json()["totalPaise"] == 120000

    # Already paid -> 409
    paid_again = await client.post(
        "/api/admin/reimbursements/pay",
        json={"entryIds": [e1_id], "method": "UPI"},
        headers=fin_hdr,
    )
    assert paid_again.status_code == 409

    # Reimbursed entry cannot be edited or deleted (409)
    edit_paid = await client.patch(
        f"/api/admin/finance/entries/{e1_id}",
        json={"note": "Changed"},
        headers=fin_hdr,
    )
    assert edit_paid.status_code == 409
    del_paid = await client.delete(f"/api/admin/finance/entries/{e1_id}", headers=fin_hdr)
    assert del_paid.status_code == 409

    # Super admin CAN pay their own reimbursement
    e_sup = await client.post(
        "/api/admin/finance/entries",
        json={
            "kind": "EXPENSE",
            "category": "OTHER",
            "batchId": str(batch.id),
            "amountInr": "200.00",
            "entryDate": batch.start_date.isoformat(),
            "paidByAdminId": str(super_admin.id),
        },
        headers=super_hdr,
    )
    assert e_sup.status_code == 201
    sup_paid = await client.post(
        "/api/admin/reimbursements/pay",
        json={"entryIds": [e_sup.json()["id"]], "method": "CASH"},
        headers=super_hdr,
    )
    assert sup_paid.status_code == 200

    # P&L expense totals and net profit do NOT change when reimbursed
    pnl_after = await client.get(f"/api/admin/finance/pnl?month={month_str}", headers=fin_hdr)
    assert pnl_after.status_code == 200
    assert pnl_after.json()["summary"]["expensePaise"] == expense_before + 20000
    assert pnl_after.json()["summary"]["netProfitPaise"] == profit_before - 20000

    # Audit log and locked notification created for ops
    note = await db_session.scalar(
        select(AdminNotification).where(
            AdminNotification.admin_user_id == ops.id,
            AdminNotification.kind == "reimbursement.paid",
        )
    )
    assert note is not None
    audit = await db_session.scalar(
        select(AuditLog).where(AuditLog.action == "reimbursement.paid")
    )
    assert audit is not None


@pytest.mark.asyncio
async def test_notification_preferences_and_locked_kinds(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    content = await _make_user(
        db_session, "content22@example.com", "Content", AdminRoleSlug.CONTENT_MANAGER
    )
    leader = await _make_user(
        db_session, "leadp22@example.com", "Leader P", AdminRoleSlug.TREK_LEADER
    )
    content_hdr = await _login(client, content.email)
    leader_hdr = await _login(client, leader.email)

    # Content manager does not see incident.reported or lead.assigned
    c_prefs = await client.get("/api/admin/notifications/preferences", headers=content_hdr)
    assert c_prefs.status_code == 200
    c_kinds = {item["kind"] for item in c_prefs.json()["items"]}
    assert "incident.reported" not in c_kinds
    assert "lead.assigned" not in c_kinds
    assert {"task.assigned", "reimbursement.paid", "security"}.issubset(c_kinds)

    # PUT ignores unknown kinds and refuses to mute locked kinds
    upd = await client.put(
        "/api/admin/notifications/preferences",
        json={"mutedKinds": ["expense_approved", "task.assigned", "unknown.kind"]},
        headers=leader_hdr,
    )
    assert upd.status_code == 200, upd.text
    by_kind = {item["kind"]: item for item in upd.json()["items"]}
    assert by_kind["expense_approved"]["enabled"] is False
    assert by_kind["task.assigned"]["enabled"] is True
    assert by_kind["task.assigned"]["locked"] is True

    # Verify DB stored only expense_approved
    pref = await db_session.get(AdminNotificationPref, leader.id)
    assert pref is not None
    assert pref.muted_kinds == ["expense_approved"]

    # Force a locked kind into muted_kinds in DB: notify() must still deliver it
    pref.muted_kinds = ["expense_approved", "task.assigned", "reimbursement.paid", "security"]
    await db_session.commit()
    muted = await load_muted_kinds(db_session, [leader.id])
    assert "expense_approved" in muted[leader.id]
    assert "task.assigned" not in muted[leader.id]

    skipped = notify(
        db_session, leader.id, "expense_approved", "Approved", "departures", muted_by_admin=muted
    )
    delivered = notify(
        db_session, leader.id, "task.assigned", "Task", "tasks", muted_by_admin=muted
    )
    assert skipped is None
    assert delivered is not None
    await db_session.commit()


def test_every_notification_kind_sent_by_the_app_has_a_preference() -> None:
    sources = "\n".join(
        path.read_text() for path in (Path(__file__).parents[1] / "app/services").glob("*.py")
    )
    sent = set(re.findall(r"""notify\(\s*db,\s*[\w.]+,\s*(?:kind=)?"([\w.]+)\"""", sources))
    assert {"change_request", "task.assigned", "security", "lead.assigned"} <= sent
    assert sent <= set(NOTIFICATION_KIND_MAP)
