"""Abandoned checkout and other follow-ups: consent shown in the list and enforced on logging."""

from datetime import UTC, datetime

import pytest
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import AdminRoleSlug, Customer
from tests.test_booking_actions import _make_admin, _seed_booking
from tests.test_offline_bookings_and_exports import _seed_trip_and_batch

FOLLOW_UPS = "/api/admin/insights/follow-ups"
LOG = "/api/admin/messages/log"


def _abandoned(rows: list[dict]) -> dict:
    found = [r for r in rows if r["kind"] == "ABANDONED_CHECKOUT"]
    assert len(found) == 1
    return found[0]


@pytest.mark.asyncio
async def test_abandoned_checkout_recovery_respects_consent(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _, batch = await _seed_trip_and_batch(db_session)
    booking = await _seed_booking(db_session, batch, status="EXPIRED", lead_name="Nila Roy")
    booking.lead_phone = "+919800000021"
    booking.whatsapp_opt_in = False
    await db_session.commit()
    booking_id, reference = booking.id, booking.public_reference
    _, ops = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)

    # No consent at checkout: listed so staff can call, but no WhatsApp nudge.
    row = _abandoned((await client.get(FOLLOW_UPS, headers=ops)).json())
    assert row["canWhatsapp"] is False
    assert "Call or email" in row["consentNote"]
    assert row["bookingId"] == str(booking_id)
    assert row["templateVars"]["reference"] == reference
    assert row["templateVars"]["name"] == "Nila Roy"
    assert row["lastMessagedAt"] is None
    assert row["message"].endswith(f"/book/{batch.id}?seats=2")
    payload = {"bookingId": str(booking_id), "purpose": "ABANDONED_CHECKOUT"}
    refused = await client.post(LOG, json=payload, headers=ops)
    assert refused.status_code == 409
    assert refused.json()["error"]["code"] == "no_whatsapp_consent"

    # Consent given: the message may be opened, and the list remembers it.
    booking.whatsapp_opt_in = True
    await db_session.commit()
    row = _abandoned((await client.get(FOLLOW_UPS, headers=ops)).json())
    assert row["canWhatsapp"] is True and row["consentNote"] is None
    logged = await client.post(LOG, json=payload, headers=ops)
    assert logged.status_code == 201, logged.text
    assert logged.json()["purpose"] == "ABANDONED_CHECKOUT"
    row = _abandoned((await client.get(FOLLOW_UPS, headers=ops)).json())
    assert row["lastMessagedAt"] is not None

    # The opt-out link wins over the checkout tick, also through a merged profile.
    survivor = Customer(
        phone="+919800000022",
        full_name="Nila Roy",
        marketing_consent=False,
        marketing_consent_at=datetime.now(UTC),
        marketing_consent_source="OPT_OUT",
    )
    db_session.add(survivor)
    await db_session.flush()
    merged = Customer(phone="+919800000021", full_name="Nila R", merged_into_id=survivor.id)
    db_session.add(merged)
    await db_session.flush()
    booking.customer_id = merged.id
    await db_session.commit()
    survivor_id = survivor.id
    row = _abandoned((await client.get(FOLLOW_UPS, headers=ops)).json())
    assert row["canWhatsapp"] is False and "Opted out" in row["consentNote"]
    assert row["customerId"] == str(survivor_id)
    refused = await client.post(LOG, json=payload, headers=ops)
    assert refused.status_code == 409
    assert refused.json()["error"]["code"] == "no_whatsapp_consent"

    # Once paid, it is no longer an abandoned checkout.
    booking.customer_id = None
    booking.status = "CONFIRMED"
    await db_session.commit()
    late = await client.post(LOG, json=payload, headers=ops)
    assert late.status_code == 409
    assert late.json()["error"]["code"] == "follow_up_not_due"


@pytest.mark.asyncio
async def test_follow_up_log_checks_links_and_roles(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _, batch = await _seed_trip_and_batch(db_session)
    booking = await _seed_booking(db_session, batch, status="EXPIRED")
    booking.whatsapp_opt_in = True
    quiet = Customer(phone="+919800000031", full_name="Quiet Kumar", marketing_consent=False)
    db_session.add(quiet)
    await db_session.commit()
    booking_id, quiet_id = booking.id, quiet.id
    _, ops = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)
    _, leader = await _make_admin(db_session, AdminRoleSlug.TREK_LEADER)

    # A booking follow-up needs its booking; a marketing one only the customer.
    assert (
        await client.post(
            LOG, json={"customerId": str(quiet_id), "purpose": "REVIEW_REQUEST"}, headers=ops
        )
    ).status_code == 422
    mixed = {
        "customerId": str(quiet_id),
        "bookingId": str(booking_id),
        "purpose": "INACTIVE_CUSTOMER",
    }
    assert (await client.post(LOG, json=mixed, headers=ops)).status_code == 422

    # No marketing consent: refused.
    nudge = {"customerId": str(quiet_id), "purpose": "INACTIVE_CUSTOMER"}
    refused = await client.post(LOG, json=nudge, headers=ops)
    assert refused.status_code == 409
    assert refused.json()["error"]["code"] == "no_marketing_consent"

    # A review request for a booking that never travelled is not due.
    review = {"bookingId": str(booking_id), "purpose": "REVIEW_REQUEST"}
    late = await client.post(LOG, json=review, headers=ops)
    assert late.status_code == 409 and late.json()["error"]["code"] == "follow_up_not_due"

    # Follow-ups belong to operations, not trek leaders.
    abandoned = {"bookingId": str(booking_id), "purpose": "ABANDONED_CHECKOUT"}
    assert (await client.post(LOG, json=abandoned, headers=leader)).status_code == 403


def _kinds(rows: list[dict], booking_id: object) -> dict[str, dict]:
    return {r["kind"]: r for r in rows if r["bookingId"] == str(booking_id)}


@pytest.mark.asyncio
async def test_booking_reminders_need_checkout_consent_and_something_due(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    from datetime import timedelta

    from app.core.clock import today_ist
    from app.models import Batch, BookingPaymentMilestone, Traveler

    trip, soon = await _seed_trip_and_batch(db_session)
    soon.start_date = today_ist() + timedelta(days=2)
    soon.end_date = soon.start_date + timedelta(days=1)
    # The campaign opt-out link does not stop reminders about their own booking.
    customer = Customer(
        phone="+919800000041",
        full_name="Meera Das",
        marketing_consent=False,
        marketing_consent_source="OPT_OUT",
    )
    db_session.add(customer)
    await db_session.flush()
    booking = await _seed_booking(
        db_session, soon, total_inr=6000, balance_due_inr=2000, lead_name="Meera Das"
    )
    booking.whatsapp_opt_in = True
    booking.customer_id = customer.id
    await db_session.commit()
    booking_id = booking.id
    _, ops = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)

    found = _kinds((await client.get(FOLLOW_UPS, headers=ops)).json(), booking_id)
    assert set(found) == {"BALANCE_REMINDER", "ROSTER_REMINDER", "DEPARTURE_UPDATE"}
    assert all(r["canWhatsapp"] for r in found.values())
    assert found["BALANCE_REMINDER"]["templateVars"]["balance"] == "₹2,000"
    assert "Balance of ₹2,000" in found["BALANCE_REMINDER"]["detail"]
    assert found["ROSTER_REMINDER"]["detail"].startswith("2 of 2 traveller(s)")

    def log(purpose: str) -> dict:
        return {"bookingId": str(booking_id), "purpose": purpose}

    ok = await client.post(LOG, json=log("BALANCE_REMINDER"), headers=ops)
    assert ok.status_code == 201, ok.text
    found = _kinds((await client.get(FOLLOW_UPS, headers=ops)).json(), booking_id)
    assert found["BALANCE_REMINDER"]["lastMessagedAt"] is not None

    # A STOP reply on WhatsApp does stop them.
    customer.marketing_consent_source = "WHATSAPP_STOP"
    await db_session.commit()
    found = _kinds((await client.get(FOLLOW_UPS, headers=ops)).json(), booking_id)
    assert not any(r["canWhatsapp"] for r in found.values())
    assert "Replied STOP" in found["DEPARTURE_UPDATE"]["consentNote"]
    refused = await client.post(LOG, json=log("DEPARTURE_UPDATE"), headers=ops)
    assert refused.status_code == 409
    assert refused.json()["error"]["code"] == "no_whatsapp_consent"
    customer.marketing_consent_source = "OPT_OUT"

    # Nothing left to remind about: paid up and every traveller complete.
    booking.balance_due_inr = 0
    for position in range(2):
        db_session.add(
            Traveler(
                booking_id=booking_id,
                position=position,
                full_name=f"Traveller {position}",
                id_proof_type="AADHAAR",
                id_proof_number=f"1234{position}",
            )
        )
    await db_session.commit()
    for purpose in ("BALANCE_REMINDER", "ROSTER_REMINDER"):
        late = await client.post(LOG, json=log(purpose), headers=ops)
        assert late.status_code == 409 and late.json()["error"]["code"] == "follow_up_not_due"
    found = _kinds((await client.get(FOLLOW_UPS, headers=ops)).json(), booking_id)
    assert set(found) == {"DEPARTURE_UPDATE"}

    # An instalment due in 3 days is chased even when the trek is weeks away.
    later = Batch(
        trip_id=trip.id,
        batch_code="LATER1",
        start_date=today_ist() + timedelta(days=40),
        end_date=today_ist() + timedelta(days=41),
        price_inr=3000,
        total_seats=10,
    )
    db_session.add(later)
    await db_session.flush()
    group = await _seed_booking(db_session, later, total_inr=6000, balance_due_inr=3000)
    group.whatsapp_opt_in = True
    group.payment_schedule_revision = 1
    group.payment_schedule_batch_id = later.id
    for sequence, (label, days) in enumerate((("Advance", -10), ("Second", 3))):
        db_session.add(
            BookingPaymentMilestone(
                booking_id=group.id,
                sequence=sequence + 1,
                label=label,
                due_on=today_ist() + timedelta(days=days),
                amount_inr=3000,
            )
        )
    await db_session.commit()
    found = _kinds((await client.get(FOLLOW_UPS, headers=ops)).json(), group.id)
    assert set(found) == {"BALANCE_REMINDER"}
    assert found["BALANCE_REMINDER"]["detail"].startswith("Instalment of ₹3,000 due ")


@pytest.mark.asyncio
async def test_merge_keeps_an_opt_out(client: AsyncClient, db_session: AsyncSession) -> None:
    from app.services.follow_up_consent import has_opted_out

    survivor = Customer(phone="+919800000051", full_name="Arun K", marketing_consent=True)
    duplicate = Customer(
        phone="+919800000052",
        full_name="Arun Kumar",
        marketing_consent=False,
        marketing_consent_source="WHATSAPP_STOP",
    )
    db_session.add_all([survivor, duplicate])
    await db_session.commit()
    survivor_id, duplicate_id = survivor.id, duplicate.id
    _, ops = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)
    res = await client.post(
        f"/api/admin/customers/{survivor_id}/merge",
        json={"duplicateId": str(duplicate_id), "reason": "Same person, two numbers"},
        headers=ops,
    )
    assert res.status_code == 200, res.text
    kept = await db_session.get(Customer, survivor_id, populate_existing=True)
    assert kept.marketing_consent is False
    assert kept.marketing_consent_source == "WHATSAPP_STOP" and has_opted_out(kept)
