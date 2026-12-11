"""Ground-ops manifest (referral, roster share link, permits) and finance ledger P&L tests."""

import uuid
from datetime import UTC, datetime, timedelta

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.clock import today_ist
from app.models import AdminRoleSlug, AuditLog, Payment, Refund
from tests.test_offline_bookings_and_exports import _seed_trip_and_batch
from tests.test_promo_codes import _auth_headers

_AADHAAR = "1234 5678 9012"


async def _quick_offline_booking(
    client: AsyncClient,
    headers: dict[str, str],
    batch_id: uuid.UUID,
    **overrides: object,
) -> dict:
    body: dict[str, object] = {
        "batchId": str(batch_id),
        "leadName": "Ameen Lead",
        "leadPhone": "+919800001111",
        "seatCount": 3,
        "amountPaidInr": 2000,
        "packageId": "pkg-base",
        "leadReferralSource": "Shibil",
    }
    body.update(overrides)
    resp = await client.post("/api/admin/bookings/offline", headers=headers, json=body)
    assert resp.status_code == 201, resp.text
    return resp.json()


@pytest.mark.asyncio
async def test_fast_offline_booking_without_email_persists_referral_and_chips(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _trip, batch = await _seed_trip_and_batch(db_session, total_seats=10, price_inr=3000)
    ops = await _auth_headers(db_session, role_slug=AdminRoleSlug.OPERATIONS_MANAGER)

    first = await _quick_offline_booking(client, ops, batch.id)
    assert first["leadEmail"] == ""
    assert first["leadReferralSource"] == "Shibil"
    assert first["balanceDueInr"] == 9000 - 2000
    assert first["passAccessToken"]
    assert len(first["travelers"]) == 1  # lead only; the group fills the rest via the link

    # A partial co-traveller roster is accepted, but never more rows than seats.
    await _quick_offline_booking(
        client,
        ops,
        batch.id,
        seatCount=2,
        leadReferralSource="Thasni",
        travelers=[{"fullName": "Nikhil Co", "idProofType": "PAN", "idProofNumber": "ABCDE1234F"}],
    )
    too_many = await client.post(
        "/api/admin/bookings/offline",
        headers=ops,
        json={
            "batchId": str(batch.id),
            "leadName": "Too Many",
            "leadPhone": "+919800004444",
            "seatCount": 1,
            "packageId": "pkg-base",
            "travelers": [{"fullName": "One Person"}, {"fullName": "Two Person"}],
        },
    )
    assert too_many.status_code == 422

    # Same source in other casing is deduped; most recent first.
    await _quick_offline_booking(client, ops, batch.id, seatCount=1, leadReferralSource="shibil")
    chips = await client.get("/api/admin/bookings/referral-sources", headers=ops)
    assert chips.status_code == 200, chips.text
    # Active staff names come first (they feed payroll referral commission), then past sources.
    assert [c.casefold() for c in chips.json()] == ["operations manager", "shibil", "thasni"]

    content = await _auth_headers(db_session, role_slug=AdminRoleSlug.CONTENT_MANAGER)
    denied = await client.get("/api/admin/bookings/referral-sources", headers=content)
    assert denied.status_code == 403


@pytest.mark.asyncio
async def test_customer_share_link_roster_masks_ids_and_enforces_boundaries(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _trip, batch = await _seed_trip_and_batch(db_session, total_seats=10, price_inr=3000)
    ops = await _auth_headers(db_session, role_slug=AdminRoleSlug.OPERATIONS_MANAGER)
    booking = await _quick_offline_booking(client, ops, batch.id)
    ref, token = booking["publicReference"], booking["passAccessToken"]
    lead_id = booking["travelers"][0]["id"]
    url = f"/api/public/bookings/{ref}/roster"

    rows = [
        {"travelerId": lead_id, "fullName": "Ameen Lead", "dob": "1996-05-14"},
        {"fullName": "Co One", "idProofType": "Aadhaar", "idProofNumber": _AADHAAR},
        {"fullName": "Co Two", "idProofType": "PAN", "idProofNumber": "abcde1234f"},
    ]

    # Email alone, a wrong token, or no token never authorizes roster edits.
    for suffix in ("", "?token=wrong-token", f"?email={booking['leadEmail'] or 'x@y.in'}"):
        resp = await client.put(url + suffix, json={"travelers": rows})
        assert resp.status_code == 404, resp.text

    # Customers cannot smuggle permit, payment or referral fields.
    for extra in ({"forestPermitTaken": True}, {"balanceDueInr": 0}):
        resp = await client.put(f"{url}?token={token}", json={"travelers": [{**rows[1], **extra}]})
        assert resp.status_code == 422, resp.text
    resp = await client.put(
        f"{url}?token={token}", json={"travelers": rows[:1], "leadReferralSource": "Me"}
    )
    assert resp.status_code == 422

    saved = await client.put(f"{url}?token={token}", json={"travelers": rows})
    assert saved.status_code == 200, saved.text
    body = saved.json()
    assert body["forestPermitTaken"] is False
    by_name = {t["fullName"]: t for t in body["travelers"]}
    assert by_name["Co One"]["idProofNumber"] == "•" * 8 + "9012"
    assert by_name["Co Two"]["idProofNumber"].endswith("234F")
    assert _AADHAAR.replace(" ", "") not in saved.text

    # Seats are the ceiling: a 4th row on a 3-seat booking is rejected.
    over = await client.put(
        f"{url}?token={token}", json={"travelers": [{"fullName": "Fourth Person"}]}
    )
    assert over.status_code == 409

    # Re-sending the masked value keeps the stored number; GET stays masked.
    co_one = by_name["Co One"]
    resent = await client.put(
        f"{url}?token={token}",
        json={
            "travelers": [
                {
                    "travelerId": co_one["id"],
                    "fullName": "Co One Renamed",
                    "idProofType": "Aadhaar",
                    "idProofNumber": co_one["idProofNumber"],
                }
            ]
        },
    )
    assert resent.status_code == 200, resent.text
    admin_view = await client.get(f"/api/admin/bookings?batchId={batch.id}", headers=ops)
    admin_row = next(b for b in admin_view.json() if b["id"] == booking["id"])
    stored = next(t for t in admin_row["travelers"] if t["id"] == co_one["id"])
    assert stored["idProofNumber"] == _AADHAAR  # admins see the real number for permits
    assert stored["fullName"] == "Co One Renamed"
    assert admin_row["balanceDueInr"] == booking["balanceDueInr"]

    lookup = await client.get(f"/api/public/bookings/{ref}?token={token}")
    assert lookup.status_code == 200
    assert _AADHAAR.replace(" ", "") not in lookup.text


@pytest.mark.asyncio
async def test_one_tap_permit_toggle_is_audited_and_ops_only(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _trip, batch = await _seed_trip_and_batch(db_session, total_seats=10, price_inr=3000)
    ops = await _auth_headers(db_session, role_slug=AdminRoleSlug.OPERATIONS_MANAGER)
    booking = await _quick_offline_booking(client, ops, batch.id)
    url = f"/api/admin/bookings/{booking['id']}/forest-permit"

    content = await _auth_headers(db_session, role_slug=AdminRoleSlug.CONTENT_MANAGER)
    assert (
        await client.patch(url, headers=content, json={"forestPermitTaken": True})
    ).status_code == 403

    on = await client.patch(url, headers=ops, json={"forestPermitTaken": True})
    assert on.status_code == 200, on.text
    assert on.json()["forestPermitTaken"] is True
    assert all(t["forestPermitTaken"] for t in on.json()["travelers"])
    off = await client.patch(url, headers=ops, json={"forestPermitTaken": False})
    assert off.json()["forestPermitTaken"] is False

    logs = (
        (
            await db_session.execute(
                select(AuditLog).where(AuditLog.action == "booking.forest_permit_updated")
            )
        )
        .scalars()
        .all()
    )
    assert [log.details["forest_permit_taken"] for log in logs] == [True, False]

    # The customer view shows the permit read-only.
    lookup = await client.get(
        f"/api/public/bookings/{booking['publicReference']}?token={booking['passAccessToken']}"
    )
    assert lookup.json()["forestPermitTaken"] is False


@pytest.mark.asyncio
async def test_batch_ledger_counts_payments_refunds_margins_once(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _trip, batch = await _seed_trip_and_batch(db_session, total_seats=10, price_inr=4000)
    ops = await _auth_headers(db_session, role_slug=AdminRoleSlug.OPERATIONS_MANAGER)
    finance = await _auth_headers(db_session, role_slug=AdminRoleSlug.FINANCE_MANAGER)
    booking = await _quick_offline_booking(client, ops, batch.id, seatCount=2, amountPaidInr=5000)

    # Collect the balance (₹3,000) with the 1-tap action: a second captured payment.
    paid = await client.post(
        f"/api/admin/bookings/{booking['id']}/balance-payment",
        headers=ops,
        json={"method": "UPI", "amountInr": booking["balanceDueInr"]},
    )
    assert paid.status_code == 200, paid.text
    assert paid.json()["balanceDueInr"] == 0

    # A processed ₹500.50 refund on the first payment.
    first_payment = (
        await db_session.execute(select(Payment).where(Payment.amount_paise == 500000).limit(1))
    ).scalar_one()
    db_session.add(
        Refund(
            booking_id=first_payment.booking_id,
            payment_id=first_payment.id,
            amount_paise=50050,
            status="PROCESSED",
            processed_at=datetime.now(UTC),
        )
    )
    await db_session.commit()

    entries = [
        {"kind": "EXPENSE", "category": "RESORT_FOOD", "amountInr": "2500.25"},
        {"kind": "EXPENSE", "category": "taxi_jeep", "amountInr": 1200, "note": "Jeep"},
        {"kind": "MARGIN", "category": "TRAIN_TICKET_MARGIN", "amountInr": 600},
    ]
    created = []
    for entry in entries:
        resp = await client.post(
            "/api/admin/finance/entries",
            headers=finance,
            json={**entry, "batchId": str(batch.id)},
        )
        assert resp.status_code == 201, resp.text
        created.append(resp.json())
    assert created[0]["amountPaise"] == 250025
    assert created[0]["entryDate"] == today_ist().isoformat()
    assert created[0]["createdByAdminId"] == created[0]["updatedByAdminId"]

    bad = [
        {"kind": "EXPENSE", "category": "SALARY", "amountInr": 10, "batchId": str(batch.id)},
        {"kind": "EXPENSE", "category": "OTHER", "amountInr": 10},
        {"kind": "OVERHEAD", "category": "MARKETING", "amountInr": 10, "batchId": str(batch.id)},
        {"kind": "EXPENSE", "category": "OTHER", "amountInr": "1.005", "batchId": str(batch.id)},
        {"kind": "EXPENSE", "category": "OTHER", "amountInr": 0, "batchId": str(batch.id)},
    ]
    for body in bad:
        resp = await client.post("/api/admin/finance/entries", headers=finance, json=body)
        assert resp.status_code == 422, (body, resp.text)

    # Edit the taxi line to ₹1,000 and delete a throwaway line; both are audited.
    edit = await client.patch(
        f"/api/admin/finance/entries/{created[1]['id']}",
        headers=finance,
        json={"amountInr": 1000},
    )
    assert edit.status_code == 200, edit.text
    temp = await client.post(
        "/api/admin/finance/entries",
        headers=finance,
        json={"kind": "EXPENSE", "category": "OTHER", "amountInr": 999, "batchId": str(batch.id)},
    )
    gone = await client.delete(f"/api/admin/finance/entries/{temp.json()['id']}", headers=finance)
    assert gone.status_code == 204

    detail = await client.get(f"/api/admin/finance/batches/{batch.id}", headers=finance)
    assert detail.status_code == 200, detail.text
    pnl = detail.json()["pnl"]
    assert pnl["collectedPaise"] == 800000  # both captured payments, not the booking total
    assert pnl["refundedPaise"] == 50050
    assert pnl["marginPaise"] == 60000
    assert pnl["expensePaise"] == 250025 + 100000
    assert pnl["expenseByCategoryPaise"] == {"RESORT_FOOD": 250025, "TAXI_JEEP": 100000}
    # (8000 - 500.50) + 600 - 3500.25 = 4599.25
    assert pnl["netProfitPaise"] == 459925
    assert len(detail.json()["entries"]) == 3

    actions = (
        (
            await db_session.execute(
                select(AuditLog.action).where(AuditLog.resource_type == "finance_entry")
            )
        )
        .scalars()
        .all()
    )
    assert actions.count("finance.entry_created") == 4
    assert "finance.entry_updated" in actions and "finance.entry_deleted" in actions

    content = await _auth_headers(db_session, role_slug=AdminRoleSlug.CONTENT_MANAGER)
    assert (
        await client.get(f"/api/admin/finance/batches/{batch.id}", headers=content)
    ).status_code == 403


@pytest.mark.asyncio
async def test_monthly_pnl_buckets_by_transaction_date_with_previous_month(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _trip, batch = await _seed_trip_and_batch(db_session, total_seats=10, price_inr=4000)
    ops = await _auth_headers(db_session, role_slug=AdminRoleSlug.OPERATIONS_MANAGER)
    finance = await _auth_headers(db_session, role_slug=AdminRoleSlug.FINANCE_MANAGER)
    await _quick_offline_booking(client, ops, batch.id, seatCount=2, amountPaidInr=8000)

    today = today_ist()
    month = f"{today.year:04d}-{today.month:02d}"
    last_month_day = today.replace(day=1) - timedelta(days=1)
    prev_month = f"{last_month_day.year:04d}-{last_month_day.month:02d}"

    async def log(body: dict) -> None:
        resp = await client.post("/api/admin/finance/entries", headers=finance, json=body)
        assert resp.status_code == 201, resp.text

    await log(
        {"kind": "EXPENSE", "category": "LOCAL_GUIDE", "amountInr": 1500, "batchId": str(batch.id)}
    )
    await log({"kind": "MARGIN", "category": "FLIGHT_TICKET_MARGIN", "amountInr": 400})
    await log({"kind": "OVERHEAD", "category": "MARKETING", "amountInr": 1000})
    await log({"kind": "OVERHEAD", "category": "SALARY", "amountInr": "500.50"})
    # Previous month: one overhead only.
    await log(
        {
            "kind": "OVERHEAD",
            "category": "OTHER",
            "amountInr": 300,
            "entryDate": last_month_day.isoformat(),
        }
    )

    resp = await client.get(f"/api/admin/finance/pnl?month={month}", headers=finance)
    assert resp.status_code == 200, resp.text
    data = resp.json()
    summary = data["summary"]
    assert summary["collectedPaise"] == 800000
    assert summary["refundedPaise"] == 0
    assert summary["marginPaise"] == 40000
    assert summary["expensePaise"] == 150000
    assert summary["overheadPaise"] == 150050
    assert summary["overheadByCategoryPaise"] == {"MARKETING": 100000, "SALARY": 50050}
    # 8000 + 400 - 1500 - 1500.50 = 5399.50
    assert summary["netProfitPaise"] == 539950
    assert data["previous"]["month"] == prev_month
    assert data["previous"]["netProfitPaise"] == -30000
    assert len(data["overheads"]) == 2

    prev = await client.get(f"/api/admin/finance/pnl?month={prev_month}", headers=finance)
    assert prev.json()["summary"]["collectedPaise"] == 0
    assert (
        await client.get("/api/admin/finance/pnl?month=2026-13", headers=finance)
    ).status_code == 422
