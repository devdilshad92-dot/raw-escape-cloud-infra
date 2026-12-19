"""Tests for receivables aging buckets/XLSX and internal payment reconciliation."""

import io
import uuid
from datetime import UTC, datetime, timedelta

import openpyxl
import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.clock import today_ist
from app.models import (
    AdminRoleSlug,
    AuditLog,
    Batch,
    Booking,
    BookingSource,
    BookingStatus,
    Payment,
)
from tests.test_offline_bookings_and_exports import _seed_trip_and_batch
from tests.test_rbac_team import _make_admin


async def _add_booking_with_start(
    db_session: AsyncSession,
    trip_id: uuid.UUID,
    *,
    start_offset_days: int,
    status: str = BookingStatus.CONFIRMED.value,
    total_inr: int = 5000,
    balance_inr: int = 2000,
) -> Booking:
    start = today_ist() + timedelta(days=start_offset_days)
    batch = Batch(
        trip_id=trip_id,
        batch_code=f"RC-{uuid.uuid4().hex[:6].upper()}",
        start_date=start,
        end_date=start + timedelta(days=2),
        price_inr=total_inr,
        total_seats=10,
        booked_seats=1,
        status="OPEN",
    )
    db_session.add(batch)
    await db_session.flush()
    booking = Booking(
        public_reference=f"RE-{uuid.uuid4().hex[:8].upper()}",
        batch_id=batch.id,
        status=status,
        seat_count=1,
        unit_price_inr=total_inr,
        subtotal_inr=total_inr,
        total_amount_inr=total_inr,
        upfront_amount_inr=total_inr - balance_inr,
        balance_due_inr=balance_inr,
        lead_name="=Trekker",
        lead_email="t@example.com",
        lead_phone="+919845000010",
        booking_source=BookingSource.WHATSAPP.value,
    )
    db_session.add(booking)
    await db_session.flush()
    return booking


@pytest.mark.asyncio
async def test_receivables_buckets_roles_and_xlsx(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _, finance = await _make_admin(db_session, AdminRoleSlug.FINANCE_MANAGER)
    _, ops = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)
    _, leader = await _make_admin(db_session, AdminRoleSlug.TREK_LEADER)
    _, content = await _make_admin(db_session, AdminRoleSlug.CONTENT_MANAGER)
    trip, _ = await _seed_trip_and_batch(db_session, total_seats=10)

    # IST bucket boundaries: -1 overdue, 0/3 -> 0-3, 4/7 -> 4-7, 8/30 -> 8-30, 31 later.
    for offset in (-1, 0, 3, 4, 7, 8, 30, 31):
        await _add_booking_with_start(
            db_session, trip.id, start_offset_days=offset, balance_inr=1000
        )
    # PARTIALLY_REFUNDED with balance > 0 included.
    await _add_booking_with_start(
        db_session,
        trip.id,
        start_offset_days=1,
        status=BookingStatus.PARTIALLY_REFUNDED.value,
        balance_inr=500,
    )
    # A finished trip that still owes money included.
    await _add_booking_with_start(
        db_session,
        trip.id,
        start_offset_days=-4,
        status=BookingStatus.COMPLETED.value,
        balance_inr=700,
    )
    # Zero balance and cancelled excluded.
    await _add_booking_with_start(db_session, trip.id, start_offset_days=1, balance_inr=0)
    await _add_booking_with_start(
        db_session,
        trip.id,
        start_offset_days=1,
        status=BookingStatus.CANCELLED.value,
        balance_inr=1000,
    )
    await db_session.commit()

    # Roles: finance & ops allowed; leader & content denied.
    for headers in (leader, content):
        assert (
            await client.get("/api/admin/finance/receivables", headers=headers)
        ).status_code == 403
        assert (
            await client.get("/api/admin/finance/receivables.xlsx", headers=headers)
        ).status_code == 403

    res = await client.get("/api/admin/finance/receivables", headers=ops)
    assert res.status_code == 200
    data = res.json()
    by_bucket = {b["bucket"]: (b["count"], b["totalBalancePaise"]) for b in data["buckets"]}
    assert by_bucket == {
        "overdue": (2, 170000),
        "0-3": (3, 250000),
        "4-7": (2, 200000),
        "8-30": (2, 200000),
        "later": (1, 100000),
    }
    assert data["totalBalancePaise"] == 920000

    # XLSX export works and sanitizes formula lead name.
    xlsx_res = await client.get("/api/admin/finance/receivables.xlsx", headers=finance)
    assert xlsx_res.status_code == 200
    wb = openpyxl.load_workbook(io.BytesIO(xlsx_res.content))
    ws = wb.active
    assert ws is not None
    assert ws.cell(row=12, column=2).value == "'=Trekker"


@pytest.mark.asyncio
async def test_reconciliation_flags_and_mark_audit(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _, finance = await _make_admin(db_session, AdminRoleSlug.FINANCE_MANAGER)
    _, ops = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)
    trip, _ = await _seed_trip_and_batch(db_session, total_seats=10)
    now = datetime.now(UTC)

    b_ok = await _add_booking_with_start(
        db_session, trip.id, start_offset_days=5, total_inr=5000, balance_inr=0
    )
    b_mismatch = await _add_booking_with_start(
        db_session, trip.id, start_offset_days=5, total_inr=5000, balance_inr=0
    )
    b_cancelled = await _add_booking_with_start(
        db_session,
        trip.id,
        start_offset_days=5,
        status=BookingStatus.CANCELLED.value,
        total_inr=3000,
        balance_inr=3000,
    )

    p_ok = Payment(
        booking_id=b_ok.id,
        provider="razorpay",
        provider_order_id=f"order_{uuid.uuid4().hex[:8]}",
        provider_payment_id=f"pay_{uuid.uuid4().hex[:8]}",
        amount_paise=500000,
        status="CAPTURED",
        captured_at=now,
    )
    p_missing_id = Payment(
        booking_id=b_mismatch.id,
        provider="razorpay",
        provider_order_id=f"order_{uuid.uuid4().hex[:8]}",
        provider_payment_id=None,
        amount_paise=400000,
        status="CAPTURED",
        captured_at=now,
    )
    p_late_cancelled = Payment(
        booking_id=b_cancelled.id,
        provider="razorpay",
        provider_order_id=f"order_{uuid.uuid4().hex[:8]}",
        provider_payment_id=f"pay_{uuid.uuid4().hex[:8]}",
        amount_paise=300000,
        status="CAPTURED",
        failure_reason="Captured after booking expired",
        captured_at=now,
    )
    db_session.add_all([p_ok, p_missing_id, p_late_cancelled])
    await db_session.commit()

    # Finance only.
    assert (
        await client.get("/api/admin/finance/reconciliation", headers=ops)
    ).status_code == 403
    assert (
        await client.post(
            "/api/admin/finance/reconciliation/mark",
            headers=ops,
            json={"paymentIds": [str(p_ok.id)], "reconciled": True},
        )
    ).status_code == 403

    res = await client.get("/api/admin/finance/reconciliation?state=open", headers=finance)
    assert res.status_code == 200
    body = res.json()
    assert body["providerChecked"] is False
    by_id = {r["paymentId"]: r for r in body["rows"]}

    assert by_id[str(p_ok.id)]["amountMismatch"] is False
    assert by_id[str(p_ok.id)]["missingProviderId"] is False
    assert by_id[str(p_ok.id)]["bookingNotConfirmed"] is False
    assert by_id[str(p_ok.id)]["hasFailureReason"] is False

    assert by_id[str(p_missing_id.id)]["amountMismatch"] is True
    assert by_id[str(p_missing_id.id)]["missingProviderId"] is True

    assert by_id[str(p_late_cancelled.id)]["bookingNotConfirmed"] is True
    assert by_id[str(p_late_cancelled.id)]["hasFailureReason"] is True
    assert by_id[str(p_late_cancelled.id)]["amountMismatch"] is True

    # Mark reconciled -> moves from open to done and writes AuditLog.
    mark = await client.post(
        "/api/admin/finance/reconciliation/mark",
        headers=finance,
        json={
            "paymentIds": [str(p_ok.id)],
            "settlementReference": "SETTLE-DEC-01",
            "reconciled": True,
        },
    )
    assert mark.status_code == 200
    assert mark.json() == {"updated": 1, "providerChecked": False}

    done = (
        await client.get("/api/admin/finance/reconciliation?state=done", headers=finance)
    ).json()
    assert [r["paymentId"] for r in done["rows"]] == [str(p_ok.id)]
    assert done["rows"][0]["settlementReference"] == "SETTLE-DEC-01"

    audit = await db_session.scalar(
        select(AuditLog).where(AuditLog.action == "finance.payments_reconciled")
    )
    assert audit is not None
    assert audit.details["settlement_reference"] == "SETTLE-DEC-01"

    # Unmark moves it back to open.
    unmark = await client.post(
        "/api/admin/finance/reconciliation/mark",
        headers=finance,
        json={"paymentIds": [str(p_ok.id)], "reconciled": False},
    )
    assert unmark.status_code == 200
    open_after = (
        await client.get("/api/admin/finance/reconciliation?state=open", headers=finance)
    ).json()
    assert str(p_ok.id) in {r["paymentId"] for r in open_after["rows"]}
