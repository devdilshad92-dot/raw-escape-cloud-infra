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
