"""Payment milestones: schedule rules, derived status, receivables and access."""

import uuid
from datetime import timedelta

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.clock import today_ist
from app.models import AdminRoleSlug, AuditLog, Batch, Booking, SiteSettings
from tests.test_offline_bookings_and_exports import _seed_trip_and_batch
from tests.test_rbac_team import _make_admin


def _day(n: int) -> str:
    return str(today_ist() + timedelta(days=n))


async def _quoted_booking(
    client: AsyncClient, db: AsyncSession, ops: dict[str, str], *, paid_inr: int
) -> tuple[dict, uuid.UUID, uuid.UUID]:
    trip, batch = await _seed_trip_and_batch(db, total_seats=230, price_inr=3000)
    trip_id, batch_id = trip.id, batch.id
    db.add(
        SiteSettings(
            site_title="Raw Escape",
            contact_email="hello@example.com",
            contact_phone="+910000000000",
        )
    )
    await db.commit()
    quote = await client.post(
        "/api/admin/quotations",
        headers=ops,
        json={
            "customerName": "Model College",
            "customerPhone": "+919845000123",
            "tripId": str(trip_id),
            "batchId": str(batch_id),
            "seatCount": 220,
            "items": [{"label": "Trek package", "quantity": 220, "unitAmountInr": 3000}],
            "validUntil": _day(7),
            "paymentSchedule": [
                {"label": "Deposit", "percent": 30},
                {"label": "Second instalment", "percent": 40, "dueDate": _day(10)},
                {"label": "Balance", "percent": 30},
            ],
        },
    )
    assert quote.status_code == 201, quote.text
    quote_id = quote.json()["id"]
    for status_value in ("SENT", "ACCEPTED"):
        moved = await client.post(
            f"/api/admin/quotations/{quote_id}/status", headers=ops, json={"status": status_value}
        )
        assert moved.status_code == 200, moved.text
    booked = await client.post(
        "/api/admin/bookings/offline",
        headers=ops,
        json={
            "batchId": str(batch_id),
            "bookingSource": "WHATSAPP",
            "seatCount": 220,
            "leadName": "Faculty Coordinator",
            "leadPhone": "+919845000123",
            "amountPaidInr": paid_inr,
            "paymentMethod": "BANK_TRANSFER",
            "quotationId": quote_id,
        },
    )
    assert booked.status_code == 201, booked.text
    return booked.json(), trip_id, batch_id


def _schedule(*rows: tuple[str, int, int]) -> list[dict]:
    return [
        {"label": label, "dueOn": _day(day), "amountInr": amount} for label, day, amount in rows
    ]


@pytest.mark.asyncio
async def test_schedule_rules_status_and_receivables(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _, ops = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)
    _, finance = await _make_admin(db_session, AdminRoleSlug.FINANCE_MANAGER)
    booking, _, _ = await _quoted_booking(client, db_session, ops, paid_inr=198000)
    url = f"/api/admin/bookings/{booking['id']}/payment-schedule"

    empty = await client.get(url, headers=finance)
    assert empty.status_code == 200, empty.text
    assert empty.headers["cache-control"] == "no-store"
    body = empty.json()
    assert body["state"] == "NONE"
    assert body["totalInr"] == 660000
    assert body["coveredInr"] == 198000
    # The accepted quotation's 30/40/30 split, over the booking's own total.
    assert [(s["label"], s["amountInr"]) for s in body["quotationSuggestion"]] == [
        ("Deposit", 198000),
        ("Second instalment", 264000),
        ("Balance", 198000),
    ]
    assert body["quotationSuggestion"][1]["dueOn"] == _day(10)

    good = _schedule(("Deposit", -5, 198000), ("Second", 10, 264000), ("Balance", 25, 198000))
    short = await client.put(
        url,
        headers=ops,
        json={"milestones": good[:2], "expectedRevision": 0, "reason": "Agreed with college"},
    )
    assert short.status_code == 422
    assert short.json()["error"]["code"] == "schedule_total_mismatch"
    unordered = await client.put(
        url,
        headers=ops,
        json={"milestones": [good[1], good[0], good[2]], "expectedRevision": 0, "reason": "x y z"},
    )
    assert unordered.status_code == 422
    stale = await client.put(
        url, headers=ops, json={"milestones": good, "expectedRevision": 3, "reason": "Agreed"}
    )
    assert stale.status_code == 409
    assert stale.json()["error"]["code"] == "payment_schedule_stale"
    await db_session.rollback()

    saved = await client.put(
        url, headers=ops, json={"milestones": good, "expectedRevision": 0, "reason": "Agreed"}
    )
    assert saved.status_code == 200, saved.text
    body = saved.json()
    assert body["state"] == "OK"
    assert body["revision"] == 1
    statuses = [(m["paymentStatus"], m["isOverdue"]) for m in body["milestones"]]
    assert statuses == [("PAID", False), ("UNPAID", False), ("UNPAID", False)]

    # A double-submit of the same schedule changes nothing and is not refused.
    again = await client.put(
        url, headers=ops, json={"milestones": good, "expectedRevision": 0, "reason": "Agreed"}
    )
    assert again.status_code == 200
    assert again.json()["revision"] == 1

    # A part payment covers the next instalment in part.
    paid = await client.post(
        f"/api/admin/bookings/{booking['id']}/record-payment",
        headers=finance,
        json={"method": "BANK_TRANSFER", "amountInr": 100000, "reference": "NEFT-1"},
    )
    assert paid.status_code == 200, paid.text
    second = (await client.get(url, headers=ops)).json()["milestones"][1]
    assert (second["paymentStatus"], second["coveredInr"], second["remainingInr"]) == (
        "PARTIAL",
        100000,
        164000,
    )

    # Finance moves the second instalment to yesterday: it is now overdue and receivables show it.
    overdue = _schedule(("Deposit", -5, 198000), ("Second", -1, 264000), ("Balance", 25, 198000))
    moved = await client.put(
        url,
        headers=finance,
        json={"milestones": overdue, "expectedRevision": 1, "reason": "Date agreed earlier"},
    )
    assert moved.status_code == 200, moved.text
    second = moved.json()["milestones"][1]
    assert second["isOverdue"] is True and second["paymentStatus"] == "PARTIAL"
    report = (await client.get("/api/admin/finance/receivables", headers=finance)).json()
    row = next(r for r in report["rows"] if r["bookingId"] == booking["id"])
    assert row["nextDueOn"] == _day(-1)
    assert row["nextDuePaise"] == 164000 * 100
    assert row["overduePaise"] == 164000 * 100
    assert row["balancePaise"] == (660000 - 298000) * 100

    audit = (
        (
            await db_session.execute(
                select(AuditLog.details).where(
                    AuditLog.action == "booking.payment_schedule_updated"
                )
            )
        )
        .scalars()
        .all()
    )
    assert len(audit) == 2
    assert audit[-1]["reason"] == "Date agreed earlier"
    assert audit[-1]["before"][1]["due_on"] == _day(10)
    assert audit[-1]["after"][1]["due_on"] == _day(-1)


@pytest.mark.asyncio
async def test_schedule_needs_review_after_total_or_departure_change(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _, ops = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)
    booking, trip_id, _ = await _quoted_booking(client, db_session, ops, paid_inr=198000)
    booking_id = uuid.UUID(booking["id"])
    url = f"/api/admin/bookings/{booking['id']}/payment-schedule"
    good = _schedule(("Deposit", -5, 198000), ("Second", -1, 264000), ("Balance", 25, 198000))
    saved = await client.put(
        url, headers=ops, json={"milestones": good, "expectedRevision": 0, "reason": "Agreed"}
    )
    assert saved.status_code == 200, saved.text

    # One seat less: the total drops, the schedule is flagged and shows no payment figures.
    row = await db_session.get(Booking, booking_id)
    assert row is not None
    row.subtotal_inr -= 3000
    row.total_amount_inr -= 3000
    row.balance_due_inr -= 3000
    await db_session.commit()
    review = (await client.get(url, headers=ops)).json()
    assert review["state"] == "NEEDS_REVIEW"
    assert review["mismatchInr"] == -3000
    assert review["reviewReasons"][0] == (
        "The booking total is now ₹6,57,000 but the instalments add up to ₹6,60,000."
    )
    # No payment figures while it needs a review: a wrong "unpaid" is worse than none.
    assert all(
        m["coveredInr"] is None and m["paymentStatus"] is None and not m["isOverdue"]
        for m in review["milestones"]
    )
    report = (await client.get("/api/admin/finance/receivables", headers=ops)).json()
    receivable = next(r for r in report["rows"] if r["bookingId"] == booking["id"])
    assert receivable["nextDueOn"] is None
    assert receivable["overduePaise"] == 0

    fixed = _schedule(("Deposit", -5, 198000), ("Second", -1, 264000), ("Balance", 25, 195000))
    ok = await client.put(
        url, headers=ops, json={"milestones": fixed, "expectedRevision": 1, "reason": "One less"}
    )
    assert ok.status_code == 200, ok.text
    assert ok.json()["state"] == "OK"

    # A move to another departure keeps the amounts but asks staff to check the dates.
    other = Batch(
        trip_id=trip_id,
        batch_code="OFFLINE-2",
        start_date=today_ist() + timedelta(days=60),
        end_date=today_ist() + timedelta(days=62),
        price_inr=3000,
        total_seats=230,
        status="OPEN",
    )
    db_session.add(other)
    await db_session.commit()
    other_id = other.id
    transfer = await client.post(
        f"/api/admin/bookings/{booking['id']}/transfer",
        headers=ops,
        json={"targetBatchId": str(other_id), "reason": "College changed the dates"},
    )
    assert transfer.status_code == 200, transfer.text
    # A form opened before the move is refused instead of approving the new departure.
    stale = await client.put(
        url, headers=ops, json={"milestones": fixed, "expectedRevision": 2, "reason": "Recheck"}
    )
    assert stale.status_code == 409, stale.text
    await db_session.rollback()
    moved = (await client.get(url, headers=ops)).json()
    assert moved["state"] == "NEEDS_REVIEW"
    assert any("another departure" in r for r in moved["reviewReasons"])
    assert moved["revision"] == 3
    approved = await client.put(
        url, headers=ops, json={"milestones": fixed, "expectedRevision": 3, "reason": "Dates OK"}
    )
    assert approved.status_code == 200, approved.text
    assert approved.json()["state"] == "OK"
    details = (
        (
            await db_session.execute(
                select(AuditLog.details).where(
                    AuditLog.action == "booking.payment_schedule_updated"
                )
            )
        )
        .scalars()
        .all()
    )
    audit = max(details, key=lambda d: d["revision"])
    assert audit["batch_id"] == str(other_id)
    assert audit["previous_batch_id"] != str(other_id)

    # Leaving the list out never deletes the schedule.
    missing = await client.put(url, headers=ops, json={"expectedRevision": 4, "reason": "Oops"})
    assert missing.status_code == 422

    # Two instalments on the same day are reported together as the next amount due.
    same_day = _schedule(("Deposit", -5, 198000), ("Fees", 3, 100000), ("Hostel", 3, 359000))
    saved = await client.put(
        url, headers=ops, json={"milestones": same_day, "expectedRevision": 4, "reason": "Split"}
    )
    assert saved.status_code == 200, saved.text
    report = (await client.get("/api/admin/finance/receivables", headers=ops)).json()
    receivable = next(r for r in report["rows"] if r["bookingId"] == booking["id"])
    assert receivable["nextDueOn"] == _day(3)
    assert receivable["nextDuePaise"] == (100000 + 359000) * 100
    assert receivable["overduePaise"] == 0


@pytest.mark.asyncio
async def test_schedule_access_and_eligibility(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _, ops = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)
    _, leader = await _make_admin(db_session, AdminRoleSlug.TREK_LEADER)
    _, content = await _make_admin(db_session, AdminRoleSlug.CONTENT_MANAGER)
    booking, _, _ = await _quoted_booking(client, db_session, ops, paid_inr=0)
    booking_id = uuid.UUID(booking["id"])
    url = f"/api/admin/bookings/{booking['id']}/payment-schedule"
    for headers in (leader, content):
        assert (await client.get(url, headers=headers)).status_code == 403
        assert (
            await client.put(
                url,
                headers=headers,
                json={"milestones": [], "expectedRevision": 0, "reason": "x y"},
            )
        ).status_code == 403
    assert (await client.get(url)).status_code == 401
    assert (
        await client.get(f"/api/admin/bookings/{uuid.uuid4()}/payment-schedule", headers=ops)
    ).status_code == 404

    # A booking that is not confirmed cannot get a schedule.
    row = await db_session.get(Booking, booking_id)
    assert row is not None
    row.status = "CANCELLED"
    await db_session.commit()
    refused = await client.put(
        url,
        headers=ops,
        json={
            "milestones": _schedule(("All", 5, 660000)),
            "expectedRevision": 0,
            "reason": "Agreed",
        },
    )
    assert refused.status_code == 409, refused.text
    await db_session.rollback()

    row = await db_session.get(Booking, booking_id)
    assert row is not None
    row.status = "CONFIRMED"
    await db_session.commit()
    one = await client.put(
        url,
        headers=ops,
        json={
            "milestones": _schedule(("All", 5, 660000)),
            "expectedRevision": 0,
            "reason": "Agreed in full",
        },
    )
    assert one.status_code == 200, one.text
    assert one.json()["milestones"][0]["paymentStatus"] == "UNPAID"
    cleared = await client.put(
        url, headers=ops, json={"milestones": [], "expectedRevision": 1, "reason": "Pay in full"}
    )
    assert cleared.status_code == 200
    assert cleared.json()["state"] == "NONE"
    assert cleared.json()["revision"] == 2
