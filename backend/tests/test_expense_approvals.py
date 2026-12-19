"""Tests for expense approval threshold, queue, self-approval block, and P&L exclusion."""

import uuid

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.clock import today_ist
from app.models import AdminNotification, AdminRoleSlug, SiteSettings
from tests.test_offline_bookings_and_exports import _seed_trip_and_batch
from tests.test_rbac_team import _make_admin


@pytest.mark.asyncio
async def test_approvals_off_by_default_and_ops_cannot_change_threshold(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _, super_headers = await _make_admin(db_session, AdminRoleSlug.SUPER_ADMIN)
    _, ops_headers = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)
    _, batch = await _seed_trip_and_batch(db_session, total_seats=10)
    db_session.add(SiteSettings(site_title="Raw Escape"))
    await db_session.commit()

    # Approvals OFF by default: even huge ops expense is immediately APPROVED.
    res = await client.post(
        "/api/admin/finance/entries",
        headers=ops_headers,
        json={
            "kind": "EXPENSE",
            "category": "TAXI_JEEP",
            "batchId": str(batch.id),
            "amountInr": "50000.00",
        },
    )
    assert res.status_code == 201
    assert res.json()["approvalStatus"] == "APPROVED"

    # Ops cannot set expenseApprovalThresholdInr (403).
    ops_put = await client.put(
        "/api/admin/operations-settings",
        headers=ops_headers,
        json={"expenseApprovalThresholdInr": 5000},
    )
    assert ops_put.status_code == 403

    # Super admin can set expenseApprovalThresholdInr.
    super_put = await client.put(
        "/api/admin/operations-settings",
        headers=super_headers,
        json={"expenseApprovalThresholdInr": 5000},
    )
    assert super_put.status_code == 200
    assert super_put.json()["expenseApprovalThresholdInr"] == 5000

    # An ops save that leaves the field out still works and keeps the owner's limit.
    ops_save = await client.put(
        "/api/admin/operations-settings", headers=ops_headers, json={"leadStaleHours": 12}
    )
    assert ops_save.status_code == 200
    assert ops_save.json()["leadStaleHours"] == 12
    assert ops_save.json()["expenseApprovalThresholdInr"] == 5000


@pytest.mark.asyncio
async def test_expense_approval_lifecycle_exclusion_resubmit_and_self_approval_block(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _, super_headers = await _make_admin(db_session, AdminRoleSlug.SUPER_ADMIN)
    finance, finance_headers = await _make_admin(db_session, AdminRoleSlug.FINANCE_MANAGER)
    ops, ops_headers = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)
    _, batch = await _seed_trip_and_batch(db_session, total_seats=10)
    today = today_ist()
    month = f"{today.year:04d}-{today.month:02d}"

    db_session.add(
        SiteSettings(
            site_title="Raw Escape",
            operations_config={"expense_approval_threshold_inr": 2000},
        )
    )
    await db_session.commit()

    # Ops logs expense at/below threshold -> APPROVED.
    low = (
        await client.post(
            "/api/admin/finance/entries",
            headers=ops_headers,
            json={
                "kind": "EXPENSE",
                "category": "OTHER",
                "batchId": str(batch.id),
                "amountInr": "2000.00",
                "entryDate": today.isoformat(),
            },
        )
    ).json()
    assert low["approvalStatus"] == "APPROVED"

    # Ops logs expense above threshold -> PENDING.
    high = (
        await client.post(
            "/api/admin/finance/entries",
            headers=ops_headers,
            json={
                "kind": "EXPENSE",
                "category": "RESORT_FOOD",
                "batchId": str(batch.id),
                "amountInr": "4500.00",
                "entryDate": today.isoformat(),
            },
        )
    ).json()
    assert high["approvalStatus"] == "PENDING"
    high_id = high["id"]

    # Finance logging above threshold is auto-approved.
    fin_high = (
        await client.post(
            "/api/admin/finance/entries",
            headers=finance_headers,
            json={
                "kind": "EXPENSE",
                "category": "LOCAL_GUIDE",
                "batchId": str(batch.id),
                "amountInr": "3000.00",
                "entryDate": today.isoformat(),
            },
        )
    ).json()
    assert fin_high["approvalStatus"] == "APPROVED"

    # Pending entry excluded from batch P&L & monthly P&L, tracked in pendingExpensesPaise.
    batch_fin = (
        await client.get(f"/api/admin/finance/batches/{batch.id}", headers=finance_headers)
    ).json()
    assert batch_fin["pnl"]["expensePaise"] == 500000  # 2000 + 3000 only
    assert batch_fin["pnl"]["pendingExpensesPaise"] == 450000
    monthly = (
        await client.get(f"/api/admin/finance/pnl?month={month}", headers=finance_headers)
    ).json()
    assert monthly["summary"]["expensePaise"] == 500000

    # Ops cannot list approvals or decide.
    assert (
        await client.get("/api/admin/finance/approvals", headers=ops_headers)
    ).status_code == 403
    assert (
        await client.post(
            f"/api/admin/finance/entries/{high_id}/decision",
            headers=ops_headers,
            json={"decision": "APPROVED"},
        )
    ).status_code == 403

    # Finance sees queue & attention item.
    queue = (await client.get("/api/admin/finance/approvals", headers=finance_headers)).json()
    assert [e["id"] for e in queue] == [high_id]
    att = (await client.get("/api/admin/attention", headers=finance_headers)).json()
    assert any(i["key"] == "approvals_pending" and i["count"] == 1 for i in att)

    # Rejection requires a note (422).
    assert (
        await client.post(
            f"/api/admin/finance/entries/{high_id}/decision",
            headers=finance_headers,
            json={"decision": "REJECTED"},
        )
    ).status_code == 422

    # Reject with note -> notifies creator, remains excluded from totals.
    rej = await client.post(
        f"/api/admin/finance/entries/{high_id}/decision",
        headers=finance_headers,
        json={"decision": "REJECTED", "note": "Attach vendor bill"},
    )
    assert rej.status_code == 200
    assert rej.json()["approvalStatus"] == "REJECTED"
    assert rej.json()["decisionNote"] == "Attach vendor bill"
    notif = await db_session.scalar(
        select(AdminNotification).where(AdminNotification.admin_user_id == ops.id)
    )
    assert notif is not None and "rejected" in notif.title.lower()

    # Editing a rejected entry resubmits it as PENDING.
    resub = await client.patch(
        f"/api/admin/finance/entries/{high_id}",
        headers=ops_headers,
        json={"note": "Updated note"},
    )
    assert resub.status_code == 200
    assert resub.json()["approvalStatus"] == "PENDING"
    assert resub.json()["decisionNote"] is None

    # Finance approves -> now included in P&L.
    appr = await client.post(
        f"/api/admin/finance/entries/{high_id}/decision",
        headers=finance_headers,
        json={"decision": "APPROVED"},
    )
    assert appr.status_code == 200
    assert appr.json()["approvalStatus"] == "APPROVED"
    batch_fin2 = (
        await client.get(f"/api/admin/finance/batches/{batch.id}", headers=finance_headers)
    ).json()
    assert batch_fin2["pnl"]["expensePaise"] == 950000
    assert batch_fin2["pnl"]["pendingExpensesPaise"] == 0

    # Editing an approved entry above threshold by ops returns it to PENDING.
    bump = await client.patch(
        f"/api/admin/finance/entries/{low['id']}",
        headers=ops_headers,
        json={"amountInr": "2500.00"},
    )
    assert bump.status_code == 200
    assert bump.json()["approvalStatus"] == "PENDING"

    # Self-approval blocked for finance manager (409), allowed for super admin.
    from app.models import FinanceApprovalStatus, FinanceEntry

    entry_obj = await db_session.get(FinanceEntry, uuid.UUID(low["id"]))
    assert entry_obj is not None
    entry_obj.created_by_admin_id = finance.id
    entry_obj.approval_status = FinanceApprovalStatus.PENDING.value
    await db_session.commit()

    self_try = await client.post(
        f"/api/admin/finance/entries/{low['id']}/decision",
        headers=finance_headers,
        json={"decision": "APPROVED"},
    )
    assert self_try.status_code == 409

    super_ok = await client.post(
        f"/api/admin/finance/entries/{low['id']}/decision",
        headers=super_headers,
        json={"decision": "APPROVED"},
    )
    assert super_ok.status_code == 200
    assert super_ok.json()["approvalStatus"] == "APPROVED"
