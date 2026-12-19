"""Tests for vendors, vendor bills, idempotent payments, statements, directory, and attention."""

import io
import uuid
from datetime import timedelta

import openpyxl
import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.clock import today_ist
from app.models import AdminRoleSlug, AuditLog, FinanceEntry, VendorBill
from tests.test_offline_bookings_and_exports import _seed_trip_and_batch
from tests.test_rbac_team import _make_admin


@pytest.mark.asyncio
async def test_vendor_rbac_directory_and_no_payment_details_in_audit(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _, finance = await _make_admin(db_session, AdminRoleSlug.FINANCE_MANAGER)
    _, ops = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)
    _, leader = await _make_admin(db_session, AdminRoleSlug.TREK_LEADER)
    _, content = await _make_admin(db_session, AdminRoleSlug.CONTENT_MANAGER)

    secret_upi = "secret-vendor@okaxis"
    create_res = await client.post(
        "/api/admin/vendors",
        headers=finance,
        json={
            "name": "Malabar Jeeps",
            "category": "TRANSPORT",
            "contactName": "Ravi",
            "phone": "+919845000001",
            "paymentDetails": secret_upi,
            "notes": "4x4 fleet",
        },
    )
    assert create_res.status_code == 201
    vendor = create_res.json()
    vendor_id = vendor["id"]
    assert vendor["paymentDetails"] == secret_upi

    # Ops, leader, content cannot access full vendor CRUD.
    for headers in (ops, leader, content):
        assert (await client.get("/api/admin/vendors", headers=headers)).status_code == 403
        assert (
            await client.get(f"/api/admin/vendors/{vendor_id}", headers=headers)
        ).status_code == 403
        assert (
            await client.post(
                "/api/admin/vendors",
                headers=headers,
                json={"name": "Nope", "category": "OTHER"},
            )
        ).status_code == 403

    # Directory is readable by ops and finance, NOT leader/content, and hides paymentDetails.
    for headers in (ops, finance):
        dir_res = await client.get("/api/admin/vendors/directory", headers=headers)
        assert dir_res.status_code == 200
        rows = dir_res.json()
        assert len(rows) == 1
        assert rows[0] == {
            "id": vendor_id,
            "name": "Malabar Jeeps",
            "category": "TRANSPORT",
            "contactName": "Ravi",
            "phone": "+919845000001",
        }
    for headers in (leader, content):
        assert (
            await client.get("/api/admin/vendors/directory", headers=headers)
        ).status_code == 403

    # Update vendor including paymentDetails; audit logs must NEVER contain secret_upi.
    upd_res = await client.patch(
        f"/api/admin/vendors/{vendor_id}",
        headers=finance,
        json={"paymentDetails": "new-secret@okicici", "isActive": False},
    )
    assert upd_res.status_code == 200
    assert upd_res.json()["isActive"] is False

    audits = (
        await db_session.execute(
            select(AuditLog).where(AuditLog.resource_id == vendor_id)
        )
    ).scalars().all()
    assert len(audits) == 2
    for audit in audits:
        assert secret_upi not in str(audit.details)
        assert "new-secret@okicici" not in str(audit.details)

    # Inactive vendor hidden from default list and directory, visible with include_inactive=true.
    assert (await client.get("/api/admin/vendors", headers=finance)).json() == []
    assert (await client.get("/api/admin/vendors/directory", headers=ops)).json() == []
    all_res = await client.get(
        "/api/admin/vendors?include_inactive=true", headers=finance
    )
    assert len(all_res.json()) == 1


@pytest.mark.asyncio
async def test_vendor_bill_counts_once_linked_protection_idempotency_and_statement(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _, finance = await _make_admin(db_session, AdminRoleSlug.FINANCE_MANAGER)
    _, ops = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)
    _, batch = await _seed_trip_and_batch(db_session, total_seats=10)
    batch_id = batch.id
    today = today_ist()

    vendor_res = await client.post(
        "/api/admin/vendors",
        headers=finance,
        json={"name": "Wayand Stays", "category": "STAY"},
    )
    vendor_id = vendor_res.json()["id"]

    # Create a bill linked to batch -> creates one APPROVED RESORT_FOOD EXPENSE.
    bill_date = today - timedelta(days=10)
    due_date = today - timedelta(days=2)  # overdue
    bill_res = await client.post(
        f"/api/admin/vendors/{vendor_id}/bills",
        headers=finance,
        json={
            "batchId": str(batch_id),
            "billNumber": "WS-001",
            "description": "=Homestay 2 nights",
            "amountInr": "5000.00",
            "billDate": bill_date.isoformat(),
            "dueDate": due_date.isoformat(),
        },
    )
    assert bill_res.status_code == 201
    bill = bill_res.json()
    bill_id = bill["id"]
    entry_id = bill["financeEntryId"]
    assert entry_id is not None
    assert bill["amountPaise"] == 500000

    # Duplicate (vendor, bill_number) rejected with 409.
    dup_res = await client.post(
        f"/api/admin/vendors/{vendor_id}/bills",
        headers=finance,
        json={
            "billNumber": "WS-001",
            "description": "Duplicate",
            "amountInr": "100.00",
            "billDate": bill_date.isoformat(),
        },
    )
    assert dup_res.status_code == 409

    # Linked entry mapped STAY -> RESORT_FOOD and cannot be edited or deleted via finance routes.
    entry = await db_session.get(FinanceEntry, uuid.UUID(entry_id))
    assert entry is not None
    assert entry.category == "RESORT_FOOD"
    assert (
        await client.patch(
            f"/api/admin/finance/entries/{entry_id}",
            headers=finance,
            json={"amountInr": "1000.00"},
        )
    ).status_code == 409
    assert (
        await client.delete(f"/api/admin/finance/entries/{entry_id}", headers=finance)
    ).status_code == 409

    # Editing unpaid bill updates the linked finance entry.
    edit_res = await client.patch(
        f"/api/admin/vendors/bills/{bill_id}",
        headers=finance,
        json={"amountInr": "6000.00"},
    )
    assert edit_res.status_code == 200
    batch_fin = (
        await client.get(f"/api/admin/finance/batches/{batch_id}", headers=finance)
    ).json()
    assert batch_fin["pnl"]["expensePaise"] == 600000

    # Attention flags overdue vendor bill as high for finance, hidden from ops.
    fin_att = (await client.get("/api/admin/attention", headers=finance)).json()
    due_item = next(i for i in fin_att if i["key"] == "vendor_bills_due")
    assert due_item["severity"] == "high"
    assert due_item["tab"] == "money"
    ops_att = (await client.get("/api/admin/attention", headers=ops)).json()
    assert not any(i["key"] == "vendor_bills_due" for i in ops_att)

    # Record partial payment with Idempotency-Key.
    pay_res = await client.post(
        f"/api/admin/vendors/bills/{bill_id}/payments",
        headers={**finance, "Idempotency-Key": "pay-key-1"},
        json={
            "amountInr": "2500.00",
            "method": "UPI",
            "reference": "UTR123",
            "paidOn": (today - timedelta(days=5)).isoformat(),
        },
    )
    assert pay_res.status_code == 201
    pay_id = pay_res.json()["id"]

    # Repeated key returns the same payment record.
    replay_res = await client.post(
        f"/api/admin/vendors/bills/{bill_id}/payments",
        headers={**finance, "Idempotency-Key": "pay-key-1"},
        json={
            "amountInr": "2500.00",
            "method": "UPI",
            "reference": "UTR123",
            "paidOn": (today - timedelta(days=5)).isoformat(),
        },
    )
    assert replay_res.status_code == 201
    assert replay_res.json()["id"] == pay_id

    # Payment NEVER creates a second finance expense.
    batch_fin_after = (
        await client.get(f"/api/admin/finance/batches/{batch_id}", headers=finance)
    ).json()
    assert batch_fin_after["pnl"]["expensePaise"] == 600000
    assert len(batch_fin_after["entries"]) == 1

    # Overpay rejected (remaining 3500, try 4000).
    over_res = await client.post(
        f"/api/admin/vendors/bills/{bill_id}/payments",
        headers={**finance, "Idempotency-Key": "pay-key-over"},
        json={"amountInr": "4000.00", "method": "CASH"},
    )
    assert over_res.status_code == 409

    # Once partially paid, bill cannot be edited or cancelled.
    assert (
        await client.patch(
            f"/api/admin/vendors/bills/{bill_id}",
            headers=finance,
            json={"amountInr": "7000.00"},
        )
    ).status_code == 409
    assert (
        await client.post(f"/api/admin/vendors/bills/{bill_id}/cancel", headers=finance)
    ).status_code == 409

    # List totals reflect billed=6000, paid=2500, outstanding=3500, overdue=3500.
    listed = (await client.get("/api/admin/vendors", headers=finance)).json()
    assert listed[0]["billedPaise"] == 600000
    assert listed[0]["paidPaise"] == 250000
    assert listed[0]["outstandingPaise"] == 350000
    assert listed[0]["overduePaise"] == 350000

    # Statement with opening balance (from = today - 6 days -> bill is in opening).
    stmt_res = await client.get(
        f"/api/admin/vendors/{vendor_id}/statement",
        headers=finance,
        params={"from": (today - timedelta(days=6)).isoformat(), "to": today.isoformat()},
    )
    assert stmt_res.status_code == 200
    stmt = stmt_res.json()
    assert stmt["openingBalancePaise"] == 600000
    assert len(stmt["rows"]) == 1
    assert stmt["rows"][0]["entryType"] == "PAYMENT"
    assert stmt["rows"][0]["runningBalancePaise"] == 350000
    assert stmt["closingBalancePaise"] == 350000

    # Statement XLSX sanitizes formula-prefixed description.
    xlsx_res = await client.get(
        f"/api/admin/vendors/{vendor_id}/statement.xlsx",
        headers=finance,
        params={"from": (today - timedelta(days=15)).isoformat(), "to": today.isoformat()},
    )
    assert xlsx_res.status_code == 200
    wb = openpyxl.load_workbook(io.BytesIO(xlsx_res.content))
    ws = wb.active
    assert ws is not None
    descriptions = [row[3].value for row in ws.iter_rows(min_row=6) if row[3].value]
    assert any(str(d).startswith("'=Homestay") for d in descriptions)

    # Cancelling an unpaid bill removes its linked finance entry.
    unpaid_bill = (
        await client.post(
            f"/api/admin/vendors/{vendor_id}/bills",
            headers=finance,
            json={
                "batchId": str(batch_id),
                "description": "Extra cab",
                "amountInr": "1200.00",
                "billDate": today.isoformat(),
                "dueDate": (today + timedelta(days=5)).isoformat(),
            },
        )
    ).json()
    unpaid_entry_id = uuid.UUID(unpaid_bill["financeEntryId"])
    assert await db_session.get(FinanceEntry, unpaid_entry_id) is not None
    cancel_res = await client.post(
        f"/api/admin/vendors/bills/{unpaid_bill['id']}/cancel", headers=finance
    )
    assert cancel_res.status_code == 200
    assert cancel_res.json()["cancelledAt"] is not None
    assert await db_session.get(FinanceEntry, unpaid_entry_id) is None
    db_bill = await db_session.get(VendorBill, uuid.UUID(unpaid_bill["id"]))
    assert db_bill is not None and db_bill.finance_entry_id is None


@pytest.mark.asyncio
async def test_renaming_a_batch_bill_to_a_used_number_is_a_conflict(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _, finance = await _make_admin(db_session, AdminRoleSlug.FINANCE_MANAGER)
    _, batch = await _seed_trip_and_batch(db_session)
    vendor = (
        await client.post(
            "/api/admin/vendors", headers=finance, json={"name": "Jeeps", "category": "TRANSPORT"}
        )
    ).json()
    bills = []
    for number in ("A-1", "A-2"):
        res = await client.post(
            f"/api/admin/vendors/{vendor['id']}/bills",
            headers=finance,
            json={
                "batchId": str(batch.id),
                "billNumber": number,
                "description": "Transfer",
                "amountInr": "500",
            },
        )
        assert res.status_code == 201
        bills.append(res.json()["id"])
    res = await client.patch(
        f"/api/admin/vendors/bills/{bills[1]}", headers=finance, json={"billNumber": "A-1"}
    )
    assert res.status_code == 409
