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
    AuditLog,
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


@pytest.mark.asyncio
async def test_rename_duplicate_quote_conflict_and_idempotent_replay(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    trip, batch = await _seed_trip_and_batch(db_session, total_seats=40, price_inr=2000)
    batch_id = batch.id
    trip_id = trip.id
    _, ops = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)
    org = await _create_org(client, ops, "Sacred Heart College")
    other = await _create_org(client, ops, "Bharata Mata College")

    # Renaming into another organization's name needs the same confirmation as creating.
    clash = await client.patch(
        f"/api/admin/organizations/{other['id']}",
        headers=ops,
        json={"name": "Sacred Heart College"},
    )
    assert clash.status_code == 409
    assert clash.json()["error"]["code"] == "organization_duplicate"
    # Editing notes alone on an organization never trips the guard on itself.
    notes = await client.patch(
        f"/api/admin/organizations/{org['id']}", headers=ops, json={"notes": "Repeat client"}
    )
    assert notes.status_code == 200, notes.text
    assert notes.json()["notes"] == "Repeat client"

    # The idempotent desk replay with a different organization is refused, not reused.
    payload = {
        "batchId": str(batch_id),
        "bookingSource": "PHONE",
        "seatCount": 3,
        "leadName": "Sr Mary",
        "leadPhone": "+919845000777",
        "packageId": "pkg-base",
        "amountPaidInr": 0,
        "organizationId": org["id"],
    }
    key = {**ops, "Idempotency-Key": "org-desk-attempt-1"}
    first = await client.post("/api/admin/bookings/offline", headers=key, json=payload)
    assert first.status_code == 201, first.text
    same = await client.post("/api/admin/bookings/offline", headers=key, json=payload)
    assert same.status_code in (200, 201), same.text
    assert same.json()["id"] == first.json()["id"]
    changed = await client.post(
        "/api/admin/bookings/offline", headers=key, json={**payload, "organizationId": other["id"]}
    )
    assert changed.status_code == 409, changed.text
    await db_session.rollback()

    # A booking converted from a quotation cannot be moved to a different organization.
    db_session.add(
        SiteSettings(
            site_title="Raw Escape",
            contact_email="hello@example.com",
            contact_phone="+910000000000",
        )
    )
    await db_session.commit()
    quote_res = await client.post(
        "/api/admin/quotations",
        headers=ops,
        json={
            "customerName": "Sacred Heart College",
            "customerPhone": "+919845000778",
            "tripId": str(trip_id),
            "batchId": str(batch_id),
            "seatCount": 5,
            "items": [{"label": "Trek package", "quantity": 5, "unitAmountInr": 2000}],
            "validUntil": str(today_ist() + timedelta(days=7)),
        },
    )
    assert quote_res.status_code == 201, quote_res.text
    quote_id = quote_res.json()["id"]
    assert (
        await client.put(
            f"/api/admin/quotations/{quote_id}/organization",
            headers=ops,
            json={"organizationId": org["id"]},
        )
    ).status_code == 204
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
            "seatCount": 5,
            "leadName": "Sr Mary",
            "leadPhone": "+919845000778",
            "amountPaidInr": 0,
            "paymentMethod": "BANK_TRANSFER",
            "quotationId": quote_id,
        },
    )
    assert booked.status_code == 201, booked.text
    booking_id = booked.json()["id"]
    assert booked.json()["organizationId"] == org["id"]
    moved_org = await client.patch(
        f"/api/admin/bookings/{booking_id}/coordinator",
        headers=ops,
        json={"organizationId": other["id"]},
    )
    assert moved_org.status_code == 409, moved_org.text
    await db_session.rollback()
    relinked_quote = await client.put(
        f"/api/admin/quotations/{quote_id}/organization",
        headers=ops,
        json={"organizationId": other["id"]},
    )
    assert relinked_quote.status_code == 409, relinked_quote.text
    await db_session.rollback()

    # Audit rows name the record that changed, never the literal "None".
    rows = (
        await db_session.execute(
            select(AuditLog.resource_type, AuditLog.resource_id).where(
                AuditLog.action.like("organization.%")
            )
        )
    ).all()
    assert ("quotation", quote_id) in rows
    assert all(resource_id != "None" for _, resource_id in rows)


@pytest.mark.asyncio
async def test_coordinator_timeline_notes_and_next_action(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _, batch = await _seed_trip_and_batch(db_session, total_seats=50, price_inr=2000)
    batch_id = batch.id
    ops_user, ops = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)
    _, finance = await _make_admin(db_session, AdminRoleSlug.FINANCE_MANAGER)
    _, leader = await _make_admin(db_session, AdminRoleSlug.TREK_LEADER)
    hidden_user, hidden = await _make_admin(db_session, AdminRoleSlug.SUPER_ADMIN)
    hidden_user.is_hidden = True
    await db_session.commit()
    org = await _create_org(client, ops, "Christ University")
    other = await _create_org(client, ops, "Other College")

    lead = EnquiryLead(
        full_name="Dr Thomas",
        phone="+919845000901",
        organization_type="COLLEGE",
        headcount=180,
        source_channel=LeadSourceChannel.INSTAGRAM.value,
        lead_score=LeadScore.HOT.value,
        status=LeadStatus.NEW.value,
        organization_id=uuid.UUID(org["id"]),
    )
    stray = EnquiryLead(
        full_name="Someone Else",
        phone="+919845000902",
        source_channel=LeadSourceChannel.WHATSAPP.value,
        lead_score=LeadScore.WARM.value,
        status=LeadStatus.NEW.value,
        organization_id=uuid.UUID(other["id"]),
    )
    db_session.add_all([lead, stray])
    await db_session.commit()
    lead_id, stray_id = lead.id, stray.id

    # Next action is saved with the follow-up date and cleared with a blank.
    patched = await client.patch(
        f"/api/admin/leads/{lead_id}",
        headers=ops,
        json={
            "followUpOn": str(today_ist() + timedelta(days=2)),
            "nextAction": "  Send HOD the revised quote ",
        },
    )
    assert patched.status_code == 200, patched.text
    assert patched.json()["nextAction"] == "Send HOD the revised quote"

    note = await client.post(
        f"/api/admin/organizations/{org['id']}/notes",
        headers=ops,
        json={"channel": "WHATSAPP", "summary": "HOD wants a 2-day option", "leadId": str(lead_id)},
    )
    assert note.status_code == 201, note.text
    assert note.json()["adminName"] == ops_user.full_name
    foreign = await client.post(
        f"/api/admin/organizations/{org['id']}/notes",
        headers=ops,
        json={"channel": "CALL", "summary": "Wrong group", "leadId": str(stray_id)},
    )
    assert foreign.status_code == 409
    await db_session.rollback()
    masked = await client.post(
        f"/api/admin/organizations/{org['id']}/notes",
        headers=hidden,
        json={"channel": "CALL", "summary": "Checked the account"},
    )
    assert masked.status_code == 201
    assert masked.json()["adminName"] is None
    for headers, code in ((finance, 403), (leader, 403)):
        assert (
            await client.post(
                f"/api/admin/organizations/{org['id']}/notes",
                headers=headers,
                json={"channel": "CALL", "summary": "Not allowed"},
            )
        ).status_code == code

    booked = await client.post(
        "/api/admin/bookings/offline",
        headers=ops,
        json={
            "batchId": str(batch_id),
            "bookingSource": "INSTAGRAM",
            "seatCount": 10,
            "leadName": "Dr Thomas",
            "leadPhone": "+919845000901",
            "packageId": "pkg-base",
            "amountPaidInr": 5000,
            "paymentMethod": "BANK_TRANSFER",
            "organizationId": org["id"],
        },
    )
    assert booked.status_code == 201, booked.text

    timeline = await client.get(f"/api/admin/organizations/{org['id']}/timeline", headers=finance)
    assert timeline.status_code == 200
    assert timeline.headers["cache-control"] == "no-store"
    events = timeline.json()
    kinds = [e["kind"] for e in events]
    assert set(kinds) == {"NOTE", "ENQUIRY", "BOOKING", "PAYMENT"}
    assert kinds.count("NOTE") == 2
    enquiry = next(e for e in events if e["kind"] == "ENQUIRY")
    assert enquiry["title"] == "Enquiry via Instagram"
    assert enquiry["detail"] == "180 people"
    # No names or phones from the enquiry reach the timeline.
    assert "Dr Thomas" not in str(events) and "+9198" not in str(events)
    payment = next(e for e in events if e["kind"] == "PAYMENT")
    assert payment["detail"] == "₹5,000"
    stamps = [e["at"] for e in events]
    assert stamps == sorted(stamps, reverse=True)
    assert (
        await client.get(f"/api/admin/organizations/{org['id']}/timeline", headers=leader)
    ).status_code == 403


@pytest.mark.asyncio
async def test_export_keeps_the_enquiry_channel_and_organization(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    import io

    import openpyxl

    _, batch = await _seed_trip_and_batch(db_session, total_seats=40, price_inr=2000)
    batch_id = batch.id
    _, ops = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)
    org = await _create_org(client, ops, "Rajagiri College")
    lead = EnquiryLead(
        full_name="Ms Anu",
        phone="+919845000931",
        organization_type="COLLEGE",
        headcount=30,
        source_channel=LeadSourceChannel.INSTAGRAM.value,
        lead_score=LeadScore.HOT.value,
        status=LeadStatus.QUALIFIED.value,
        organization_id=uuid.UUID(org["id"]),
    )
    db_session.add(lead)
    await db_session.commit()
    lead_id = lead.id
    booked = await client.post(
        "/api/admin/bookings/offline",
        headers=ops,
        json={
            "batchId": str(batch_id),
            # Booked over WhatsApp, but the group first came from Instagram.
            "bookingSource": "WHATSAPP",
            "seatCount": 30,
            "leadName": "Ms Anu",
            "leadPhone": "+919845000931",
            "packageId": "pkg-base",
            "amountPaidInr": 0,
            "enquiryLeadId": str(lead_id),
        },
    )
    assert booked.status_code == 201, booked.text
    assert booked.json()["organizationId"] == org["id"]

    res = await client.get("/api/admin/bookings/export.xlsx", headers=ops)
    assert res.status_code == 200, res.text
    ws = openpyxl.load_workbook(io.BytesIO(res.content))["Bookings & Revenue"]
    headers = [c.value for c in ws[1]]
    row = next(
        [c.value for c in r]
        for r in ws.iter_rows(min_row=2)
        if r[0].value == booked.json()["publicReference"]
    )
    assert row[headers.index("Source")] == "WHATSAPP"
    assert row[headers.index("Enquiry Channel")] == "INSTAGRAM"
    assert str(row[headers.index("First Contact (IST)")]).startswith("20")
    assert row[headers.index("Organization")] == "Rajagiri College"
