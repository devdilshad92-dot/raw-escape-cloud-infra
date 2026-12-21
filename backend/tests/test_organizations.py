"""Organizations (colleges and companies): directory, duplicate guard, links and booking flow."""

import uuid
from datetime import timedelta

import pytest
from httpx import AsyncClient
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.clock import today_ist
from app.models import (
    AdminRoleSlug,
    Booking,
    EnquiryLead,
    LeadScore,
    LeadSourceChannel,
    LeadStatus,
    Payment,
    Refund,
    SiteSettings,
    Traveler,
)
from app.services.organizations import normalize_name
from tests.test_offline_bookings_and_exports import _seed_trip_and_batch
from tests.test_rbac_team import _make_admin


async def _create_org(
    client: AsyncClient, headers: dict[str, str], name: str, **extra: object
) -> dict:
    res = await client.post(
        "/api/admin/organizations",
        headers=headers,
        json={"name": name, "kind": "COLLEGE", "city": "Kochi", **extra},
    )
    assert res.status_code == 201, res.text
    return res.json()


def test_normalize_name_drops_filler_and_punctuation() -> None:
    assert normalize_name("The St. Joseph's College of Engineering") == normalize_name(
        "st joseph s college engineering"
    )
    assert normalize_name("Acme Pvt. Ltd.") == "acme"


@pytest.mark.asyncio
async def test_duplicate_guard_suggest_and_confirm_new(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _, ops = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)
    first = await _create_org(client, ops, "St Joseph's College")

    dup = await client.post(
        "/api/admin/organizations",
        headers=ops,
        json={"name": "The St Joseph's College", "kind": "COLLEGE", "city": "kochi"},
    )
    assert dup.status_code == 409, dup.text
    assert dup.json()["error"]["code"] == "organization_duplicate"

    suggest = await client.get(
        "/api/admin/organizations/suggest",
        headers=ops,
        params={"name": "St Joseph's College", "kind": "COLLEGE"},
    )
    assert suggest.status_code == 200
    assert [o["id"] for o in suggest.json()] == [first["id"]]

    # A same-name organization in another city is a different client.
    other_city = await client.post(
        "/api/admin/organizations",
        headers=ops,
        json={"name": "St Joseph's College", "kind": "COLLEGE", "city": "Bengaluru"},
    )
    assert other_city.status_code == 201, other_city.text

    # A same-name company is not a duplicate of a college.
    company = await client.post(
        "/api/admin/organizations",
        headers=ops,
        json={"name": "St Joseph's College", "kind": "COMPANY"},
    )
    assert company.status_code == 201, company.text

    confirmed = await client.post(
        "/api/admin/organizations",
        headers=ops,
        json={
            "name": "St Joseph's College",
            "kind": "COLLEGE",
            "city": "Kochi",
            "confirmNew": True,
        },
    )
    assert confirmed.status_code == 201, confirmed.text

    listed = await client.get("/api/admin/organizations", headers=ops, params={"q": "joseph"})
    assert listed.status_code == 200
    assert listed.headers["cache-control"] == "no-store"
    assert len(listed.json()) == 4


@pytest.mark.asyncio
async def test_organization_rbac(client: AsyncClient, db_session: AsyncSession) -> None:
    _, ops = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)
    _, finance = await _make_admin(db_session, AdminRoleSlug.FINANCE_MANAGER)
    _, content = await _make_admin(db_session, AdminRoleSlug.CONTENT_MANAGER)
    _, leader = await _make_admin(db_session, AdminRoleSlug.TREK_LEADER)
    org = await _create_org(client, ops, "Acme Pvt Ltd", kind="COMPANY")

    assert (await client.get("/api/admin/organizations", headers=finance)).status_code == 200
    assert (
        await client.get(f"/api/admin/organizations/{org['id']}", headers=finance)
    ).status_code == 200
    assert (
        await client.post(
            "/api/admin/organizations", headers=finance, json={"name": "X Co", "kind": "COMPANY"}
        )
    ).status_code == 403
    assert (
        await client.patch(
            f"/api/admin/organizations/{org['id']}", headers=finance, json={"notes": "x"}
        )
    ).status_code == 403
    for headers in (content, leader):
        assert (await client.get("/api/admin/organizations", headers=headers)).status_code == 403
        assert (
            await client.get(f"/api/admin/organizations/{org['id']}", headers=headers)
        ).status_code == 403
    assert (await client.get("/api/admin/organizations")).status_code == 401


@pytest.mark.asyncio
async def test_lead_to_quote_to_desk_booking_keeps_organization(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    trip, batch = await _seed_trip_and_batch(db_session, total_seats=220, price_inr=3000)
    _, ops = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)
    org = await _create_org(client, ops, "Model Engineering College")

    lead = EnquiryLead(
        full_name="Prof Anil",
        phone="+919845000123",
        organization="Model Engg College",
        organization_type="COLLEGE",
        headcount=220,
        source_channel=LeadSourceChannel.INSTAGRAM.value,
        lead_score=LeadScore.HOT.value,
        status=LeadStatus.NEW.value,
    )
    db_session.add(lead)
    db_session.add(
        SiteSettings(
            site_title="Raw Escape",
            contact_email="hello@example.com",
            contact_phone="+910000000000",
        )
    )
    await db_session.commit()
    lead_id = lead.id

    linked = await client.put(
        f"/api/admin/leads/{lead_id}/organization",
        headers=ops,
        json={"organizationId": org["id"]},
    )
    assert linked.status_code == 204, linked.text
    missing = await client.put(
        f"/api/admin/leads/{lead_id}/organization",
        headers=ops,
        json={"organizationId": str(uuid.uuid4())},
    )
    assert missing.status_code == 404

    # The quote created from the lead inherits the organization.
    quote_res = await client.post(
        "/api/admin/quotations",
        headers=ops,
        json={
            "leadId": str(lead_id),
            "customerName": "Model Engineering College",
            "customerPhone": "+919845000123",
            "tripId": str(trip.id),
            "batchId": str(batch.id),
            "seatCount": 220,
            "items": [{"label": "Trek package", "quantity": 220, "unitAmountInr": 3000}],
            "validUntil": str(today_ist() + timedelta(days=7)),
        },
    )
    assert quote_res.status_code == 201, quote_res.text
    quote = quote_res.json()
    assert quote["organizationId"] == org["id"]
    for status_value in ("SENT", "ACCEPTED"):
        moved = await client.post(
            f"/api/admin/quotations/{quote['id']}/status",
            headers=ops,
            json={"status": status_value},
        )
        assert moved.status_code == 200, moved.text
    assert moved.json()["organizationId"] == org["id"]

    other = await _create_org(client, ops, "Rajagiri School")
    desk = {
        "batchId": str(batch.id),
        "bookingSource": "WHATSAPP",
        "seatCount": 220,
        "leadName": "Prof Anil",
        "leadPhone": "+919845000123",
        "amountPaidInr": 100000,
        "paymentMethod": "BANK_TRANSFER",
        "quotationId": quote["id"],
        "coordinatorName": "Prof Anil",
        "coordinatorPhone": "+919845000123",
        "coordinatorEmail": "anil@example.test",
    }
    conflict = await client.post(
        "/api/admin/bookings/offline", headers=ops, json={**desk, "organizationId": other["id"]}
    )
    assert conflict.status_code == 409, conflict.text
    await db_session.rollback()

    booked = await client.post("/api/admin/bookings/offline", headers=ops, json=desk)
    assert booked.status_code == 201, booked.text
    booking = booked.json()
    assert booking["organizationId"] == org["id"]
    assert booking["coordinatorEmail"] == "anil@example.test"

    detail = (await client.get(f"/api/admin/organizations/{org['id']}", headers=ops)).json()
    assert detail["leadCount"] == 1
    assert detail["quotationCount"] == 1
    assert detail["bookingCount"] == 1
    assert detail["seatsBooked"] == 220
    assert detail["capturedPaise"] == 100000 * 100
    assert detail["refundedPaise"] == 0
    assert detail["bookings"][0]["coordinatorName"] == "Prof Anil"


@pytest.mark.asyncio
async def test_repeat_bookings_totals_and_coordinator_is_not_a_traveller(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _, batch = await _seed_trip_and_batch(db_session, total_seats=50, price_inr=2000)
    batch_id = batch.id
    _, ops = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)
    _, leader = await _make_admin(db_session, AdminRoleSlug.TREK_LEADER)
    org = await _create_org(client, ops, "Infopark Systems", kind="COMPANY")
    unrelated = await _create_org(client, ops, "Different College")

    async def desk(seats: int, paid: int, **extra: object) -> dict:
        res = await client.post(
            "/api/admin/bookings/offline",
            headers=ops,
            json={
                "batchId": str(batch_id),
                "bookingSource": "PHONE",
                "seatCount": seats,
                "leadName": "Team Lead",
                "leadPhone": "+919845000555",
                "packageId": "pkg-base",
                "amountPaidInr": paid,
                "paymentMethod": "BANK_TRANSFER",
                **extra,
            },
        )
        assert res.status_code == 201, res.text
        return res.json()

    first = await desk(10, 5000, organizationId=org["id"])
    second = await desk(5, 2000, organizationId=org["id"])
    # The same coordinator phone booking for an unrelated organization stays separate.
    await desk(4, 0, organizationId=unrelated["id"])
    legacy = await desk(2, 0)
    assert legacy["organizationId"] is None
    assert legacy["coordinatorName"] is None

    # A trek leader cannot tag a booking with an organization.
    untagged_payload = {
        "batchId": str(batch_id),
        "bookingSource": "PHONE",
        "seatCount": 1,
        "leadName": "Walk In",
        "leadPhone": "+919845000556",
        "packageId": "pkg-base",
        "amountPaidInr": 0,
    }
    untagged = await client.post(
        "/api/admin/bookings/offline", headers=leader, json=untagged_payload
    )
    assert untagged.status_code == 201, untagged.text
    tagged = await client.post(
        "/api/admin/bookings/offline",
        headers=leader,
        json={
            "batchId": str(batch_id),
            "bookingSource": "PHONE",
            "seatCount": 1,
            "leadName": "Walk In",
            "leadPhone": "+919845000556",
            "packageId": "pkg-base",
            "amountPaidInr": 0,
            "organizationId": org["id"],
        },
    )
    assert tagged.status_code == 403, tagged.text
    await db_session.rollback()

    # Setting a coordinator who does not travel adds no traveller and keeps the lead.
    before = await db_session.scalar(
        select(func.count())
        .select_from(Traveler)
        .where(Traveler.booking_id == uuid.UUID(first["id"]))
    )
    coord = await client.patch(
        f"/api/admin/bookings/{first['id']}/coordinator",
        headers=ops,
        json={"coordinatorName": "Ms HR Head", "coordinatorEmail": "hr@example.test"},
    )
    assert coord.status_code == 200, coord.text
    assert coord.json()["coordinatorName"] == "Ms HR Head"
    assert coord.json()["leadName"] == "Team Lead"
    bad_email = await client.patch(
        f"/api/admin/bookings/{first['id']}/coordinator",
        headers=ops,
        json={"coordinatorEmail": "not-an-email"},
    )
    assert bad_email.status_code == 422
    await db_session.rollback()
    after = await db_session.scalar(
        select(func.count())
        .select_from(Traveler)
        .where(Traveler.booking_id == uuid.UUID(first["id"]))
    )
    assert after == before

    # A processed refund is reported apart from collections; a pending one is not counted.
    payment = (
        await db_session.execute(
            select(Payment).where(Payment.booking_id == uuid.UUID(first["id"]))
        )
    ).scalar_one()
    db_session.add_all(
        [
            Refund(
                booking_id=payment.booking_id,
                payment_id=payment.id,
                amount_paise=100000,
                status="PROCESSED",
            ),
            Refund(
                booking_id=payment.booking_id,
                payment_id=payment.id,
                amount_paise=50000,
                status="PENDING",
            ),
        ]
    )
    second_booking = await db_session.get(Booking, uuid.UUID(second["id"]))
    assert second_booking is not None
    second_booking.status = "CANCELLED"
    await db_session.commit()

    detail = (await client.get(f"/api/admin/organizations/{org['id']}", headers=ops)).json()
    assert detail["bookingCount"] == 2
    assert detail["seatsBooked"] == 10  # the cancelled repeat booking is excluded
    assert detail["capturedPaise"] == (5000 + 2000) * 100
    assert detail["refundedPaise"] == 100000
    assert {b["id"] for b in detail["bookings"]} == {first["id"], second["id"]}
