"""Tests for analytics aggregations, IST boundaries, RBAC money masking, saved reports & xlsx."""

import io
import uuid
from datetime import UTC, date, datetime, timedelta

import openpyxl
import pytest
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import (
    AdminRoleSlug,
    Booking,
    BookingSource,
    BookingStatus,
    Customer,
    EnquiryLead,
    LeadScore,
    LeadSourceChannel,
    LeadStatus,
    Payment,
    Refund,
    StaffCapability,
)
from tests.test_offline_bookings_and_exports import _seed_trip_and_batch
from tests.test_rbac_team import _make_admin


async def _make_booking(
    db: AsyncSession,
    batch_id: uuid.UUID,
    *,
    status: str = BookingStatus.CONFIRMED.value,
    seat_count: int = 2,
    total_inr: int = 5000,
    source: str = BookingSource.WEBSITE.value,
    created_at: datetime,
    customer_id: uuid.UUID | None = None,
) -> Booking:
    booking = Booking(
        public_reference=f"RE-{uuid.uuid4().hex[:8].upper()}",
        batch_id=batch_id,
        status=status,
        seat_count=seat_count,
        unit_price_inr=total_inr // max(1, seat_count),
        subtotal_inr=total_inr,
        total_amount_inr=total_inr,
        upfront_amount_inr=total_inr,
        balance_due_inr=0,
        lead_name="Test Trekker",
        lead_email=f"{uuid.uuid4().hex[:6]}@example.com",
        lead_phone=f"+9198{uuid.uuid4().int % 10**8:08d}",
        booking_source=source,
        customer_id=customer_id,
        created_at=created_at,
        updated_at=created_at,
    )
    db.add(booking)
    await db.flush()
    return booking


@pytest.mark.asyncio
async def test_analytics_ist_month_edge_and_refunds_subtracted(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _, finance = await _make_admin(db_session, AdminRoleSlug.FINANCE_MANAGER)
    _, batch = await _seed_trip_and_batch(db_session, total_seats=20)
    batch.start_date = date(2026, 2, 10)
    batch.end_date = date(2026, 2, 12)
    batch.booked_seats = 5

    cust = Customer(phone="+919845001122", full_name="Repeat Trekker", tags=[])
    db_session.add(cust)
    await db_session.flush()

    # Jan 31 23:59:59 IST == 2026-01-31T18:29:59Z
    jan_utc = datetime(2026, 1, 31, 18, 29, 59, tzinfo=UTC)
    # Feb 1 00:00:00 IST == 2026-01-31T18:30:00Z
    feb_utc = datetime(2026, 1, 31, 18, 30, 0, tzinfo=UTC)

    b_jan = await _make_booking(
        db_session,
        batch.id,
        seat_count=2,
        total_inr=4000,
        source=BookingSource.WEBSITE.value,
        created_at=jan_utc,
        customer_id=cust.id,
    )
    b_feb = await _make_booking(
        db_session,
        batch.id,
        seat_count=3,
        total_inr=6000,
        source=BookingSource.WHATSAPP.value,
        created_at=feb_utc,
        customer_id=cust.id,
    )
    await _make_booking(
        db_session,
        batch.id,
        status=BookingStatus.CANCELLED.value,
        seat_count=1,
        total_inr=2000,
        created_at=feb_utc,
    )

    p_jan = Payment(
        booking_id=b_jan.id,
        provider_order_id=f"ord_{uuid.uuid4().hex[:8]}",
        provider_payment_id=f"pay_{uuid.uuid4().hex[:8]}",
        amount_paise=400000,
        status="CAPTURED",
        captured_at=jan_utc,
    )
    p_feb = Payment(
        booking_id=b_feb.id,
        provider_order_id=f"ord_{uuid.uuid4().hex[:8]}",
        provider_payment_id=f"pay_{uuid.uuid4().hex[:8]}",
        amount_paise=600000,
        status="CAPTURED",
        captured_at=feb_utc,
    )
    # Uncaptured payment must NOT count
    p_pending = Payment(
        booking_id=b_feb.id,
        provider_order_id=f"ord_{uuid.uuid4().hex[:8]}",
        amount_paise=999900,
        status="CREATED",
        captured_at=None,
    )
    db_session.add_all([p_jan, p_feb, p_pending])
    await db_session.flush()

    # Processed refund in Feb must subtract from Feb net collections
    r_feb = Refund(
        booking_id=b_feb.id,
        payment_id=p_feb.id,
        provider_refund_id=f"rfnd_{uuid.uuid4().hex[:8]}",
        amount_paise=150000,
        status="PROCESSED",
        processed_at=feb_utc,
    )
    # Pending refund must NOT subtract
    r_pending = Refund(
        booking_id=b_feb.id,
        payment_id=p_feb.id,
        amount_paise=50000,
        status="PENDING",
        processed_at=None,
    )
    db_session.add_all([r_feb, r_pending])

    # Leads
    db_session.add_all(
        [
            EnquiryLead(
                full_name="Lead A",
                phone="+919800000001",
                source_channel=LeadSourceChannel.INSTAGRAM.value,
                lead_score=LeadScore.HOT.value,
                status=LeadStatus.CONVERTED.value,
                created_at=feb_utc,
            ),
            EnquiryLead(
                full_name="Lead B",
                phone="+919800000002",
                source_channel=LeadSourceChannel.INSTAGRAM.value,
                lead_score=LeadScore.WARM.value,
                status=LeadStatus.NEW.value,
                created_at=feb_utc,
            ),
        ]
    )
    await db_session.commit()

    # Query Feb 2026 only, compare with previous
    res = await client.get(
        "/api/admin/analytics?from=2026-02-01&to=2026-02-28&compare=previous",
        headers=finance,
    )
    assert res.status_code == 200
    data = res.json()
    assert data["moneyVisible"] is True
    assert data["granularity"] == "day"

    summary = data["summary"]
    assert summary["bookings"] == 1
    assert summary["seats"] == 3
    assert summary["cancelledBookings"] == 1
    assert summary["cancellationRatePct"] == 50.0
    assert summary["repeatCustomers"] == 1
    assert summary["repeatCustomerSharePct"] == 100.0
    assert summary["leadsTotal"] == 2
    assert summary["leadsConverted"] == 1
    assert summary["leadConversionPct"] == 50.0
    assert summary["collectionsPaise"] == 600000
    assert summary["refundsPaise"] == 150000
    assert summary["netCollectionsPaise"] == 450000
    # Value of the booking itself, not the net cash received in the period.
    assert summary["avgBookingValuePaise"] == 600000

    # Previous period (Jan 4 - Jan 31) includes the Jan 31 23:59:59 IST payment
    assert data["previous"]["collectionsPaise"] == 400000
    assert data["previous"]["refundsPaise"] == 0
    assert data["previous"]["netCollectionsPaise"] == 400000
    assert data["previous"]["bookings"] == 1

    # Occupancy for batch in Feb
    assert len(data["occupancy"]) == 1
    assert data["occupancy"][0]["month"] == "2026-02"
    assert data["occupancy"][0]["bookedSeats"] == 5
    assert data["occupancy"][0]["totalSeats"] == 20
    assert data["occupancy"][0]["occupancyPct"] == 25.0

    # Empty period returns zeros and null percentages
    empty_res = await client.get(
        "/api/admin/analytics?from=2025-01-01&to=2025-01-05&compare=none",
        headers=finance,
    )
    assert empty_res.status_code == 200
    empty = empty_res.json()
    assert empty["previous"] is None
    assert len(empty["series"]) == 5
    assert empty["summary"]["bookings"] == 0
    assert empty["summary"]["cancellationRatePct"] is None
    assert empty["summary"]["repeatCustomerSharePct"] is None
    assert empty["summary"]["leadConversionPct"] is None
    assert empty["summary"]["netCollectionsPaise"] == 0

    # Over 366 days rejected
    too_wide = await client.get(
        "/api/admin/analytics?from=2025-01-01&to=2026-01-05",
        headers=finance,
    )
    assert too_wide.status_code == 422


@pytest.mark.asyncio
async def test_analytics_money_visibility_and_rbac(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _, ops = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)
    ops_fin_user, ops_finance = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)
    ops_fin_user.permission_overrides = {StaffCapability.MANAGE_EXPENSES.value: True}
    await db_session.commit()
    _, leader = await _make_admin(db_session, AdminRoleSlug.TREK_LEADER)
    _, content = await _make_admin(db_session, AdminRoleSlug.CONTENT_MANAGER)

    for forbidden in (leader, content):
        assert (
            await client.get(
                "/api/admin/analytics?from=2026-02-01&to=2026-02-10",
                headers=forbidden,
            )
        ).status_code == 403

    # Ops without manage_expenses sees counts but NOT money
    ops_res = await client.get(
        "/api/admin/analytics?from=2026-02-01&to=2026-02-10",
        headers=ops,
    )
    assert ops_res.status_code == 200
    ops_data = ops_res.json()
    assert ops_data["moneyVisible"] is False
    assert ops_data["summary"]["collectionsPaise"] is None
    assert ops_data["summary"]["refundsPaise"] is None
    assert ops_data["summary"]["netCollectionsPaise"] is None
    assert ops_data["summary"]["avgBookingValuePaise"] is None

    # Ops xlsx export hides money columns
    xlsx_res = await client.get(
        "/api/admin/analytics/export.xlsx?from=2026-02-01&to=2026-02-10",
        headers=ops,
    )
    assert xlsx_res.status_code == 200
    wb = openpyxl.load_workbook(io.BytesIO(xlsx_res.content))
    series_headers = [cell.value for cell in wb["Series"][1]]
    assert "Net Collections (INR)" not in series_headers

    # Ops WITH manage_expenses sees money
    ops_fin_res = await client.get(
        "/api/admin/analytics?from=2026-02-01&to=2026-02-10",
        headers=ops_finance,
    )
    assert ops_fin_res.status_code == 200
    assert ops_fin_res.json()["moneyVisible"] is True
    assert ops_fin_res.json()["summary"]["netCollectionsPaise"] == 0


@pytest.mark.asyncio
async def test_saved_reports_own_only_and_max_20(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _, ops_a = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)
    _, ops_b = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)

    created_ids: list[str] = []
    for i in range(20):
        res = await client.post(
            "/api/admin/analytics/saved-reports",
            headers=ops_a,
            json={
                "name": f"Report {i + 1}",
                "config": {"presetDays": 30, "compare": "previous", "sections": ["kpis"]},
            },
        )
        assert res.status_code == 201
        created_ids.append(res.json()["id"])

    # 21st refused
    overflow = await client.post(
        "/api/admin/analytics/saved-reports",
        headers=ops_a,
        json={"name": "Report 21", "config": {"presetDays": 30, "compare": "none"}},
    )
    assert overflow.status_code == 409

    # Another admin sees none and cannot delete ops_a's report
    assert (await client.get("/api/admin/analytics/saved-reports", headers=ops_b)).json() == []
    assert (
        await client.delete(
            f"/api/admin/analytics/saved-reports/{created_ids[0]}", headers=ops_b
        )
    ).status_code == 404

    # Owner deletes one and can save again
    assert (
        await client.delete(
            f"/api/admin/analytics/saved-reports/{created_ids[0]}", headers=ops_a
        )
    ).status_code == 204
    recreate = await client.post(
        "/api/admin/analytics/saved-reports",
        headers=ops_a,
        json={
            "name": "Replacement",
            "config": {
                "fromDate": (date.today() - timedelta(days=6)).isoformat(),
                "toDate": date.today().isoformat(),
                "compare": "none",
            },
        },
    )
    assert recreate.status_code == 201


@pytest.mark.asyncio
async def test_money_only_trips_are_ranked_and_odd_dates_refused(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _, finance = await _make_admin(db_session, AdminRoleSlug.FINANCE_MANAGER)
    trip, batch = await _seed_trip_and_batch(db_session)
    booking = await _make_booking(
        db_session, batch.id, created_at=datetime(2026, 1, 5, tzinfo=UTC)
    )
    db_session.add(
        Payment(
            booking_id=booking.id,
            provider_order_id="ord_balance",
            provider_payment_id="pay_balance",
            amount_paise=250000,
            status="CAPTURED",
            captured_at=datetime(2026, 2, 5, tzinfo=UTC),
        )
    )
    await db_session.commit()

    res = await client.get("/api/admin/analytics?from=2026-02-01&to=2026-02-28", headers=finance)
    assert res.json()["topTrips"] == [
        {
            "tripId": str(trip.id),
            "tripTitle": trip.title,
            "bookings": 0,
            "seats": 0,
            "netCollectionsPaise": 250000,
        }
    ]
    odd = await client.get("/api/admin/analytics?from=0001-01-01&to=0001-01-09", headers=finance)
    assert odd.status_code == 422
