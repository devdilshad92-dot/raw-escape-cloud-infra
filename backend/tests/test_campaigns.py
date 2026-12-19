"""Tests for campaign consent/merge enforcement, opened progress, and public opt-out."""

import uuid
from datetime import timedelta

import pytest
from httpx import AsyncClient, Response
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.clock import today_ist
from app.core.security import create_booking_lookup_token, create_marketing_opt_out_token
from app.models import AdminRoleSlug, Batch, Booking, Customer
from tests.test_offline_bookings_and_exports import _seed_trip_and_batch
from tests.test_rbac_team import _make_admin


@pytest.mark.asyncio
async def test_campaigns_exclude_no_consent_and_merged_customers(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _, ops_headers = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)
    _, finance_headers = await _make_admin(db_session, AdminRoleSlug.FINANCE_MANAGER)

    assert (await client.get("/api/admin/campaigns", headers=finance_headers)).status_code == 403

    consented = Customer(
        phone="+919845100001",
        full_name="Consented One",
        tags=["VIP"],
        marketing_consent=True,
    )
    no_consent = Customer(
        phone="+919845100002",
        full_name="No Consent",
        tags=["VIP"],
        marketing_consent=False,
    )
    merged = Customer(
        phone="+919845100003",
        full_name="Merged Dup",
        tags=["VIP"],
        marketing_consent=True,
    )
    db_session.add_all([consented, no_consent, merged])
    await db_session.flush()
    merged.merged_into_id = consented.id
    await db_session.commit()

    # Create a CAMPAIGN template with {{link}}.
    tpl = await client.post(
        "/api/admin/message-templates",
        json={
            "name": "Winter Treks",
            "kind": "CAMPAIGN",
            "body": "Hi {{name}}, check out our treks! Opt out: {{link}}",
        },
        headers=ops_headers,
    )
    assert tpl.status_code == 201, tpl.text

    # Preview count sees ONLY consented non-merged customer.
    prev = await client.post(
        "/api/admin/campaigns/preview",
        json={"segment": {"tags": ["VIP"]}},
        headers=ops_headers,
    )
    assert prev.status_code == 200
    assert prev.json()["count"] == 1

    # Create campaign.
    camp = await client.post(
        "/api/admin/campaigns",
        json={
            "name": "VIP Winter",
            "segment": {"tags": ["VIP"]},
            "templateId": tpl.json()["id"],
            "status": "ACTIVE",
        },
        headers=ops_headers,
    )
    assert camp.status_code == 201, camp.text
    camp_id = camp.json()["id"]
    assert camp.json()["recipientCount"] == 1
    assert camp.json()["openedCount"] == 0

    # Recipients list includes only consented non-merged customer.
    rec = await client.get(
        f"/api/admin/campaigns/{camp_id}/recipients?page=1&pageSize=25",
        headers=ops_headers,
    )
    assert rec.status_code == 200, rec.text
    items = rec.json()["items"]
    assert len(items) == 1
    assert items[0]["customerId"] == str(consented.id)
    assert items[0]["opened"] is False
    assert "/unsubscribe#" in items[0]["optOutUrl"]

    # Log wa.me open via message_log with campaign_id.
    log_res = await client.post(
        "/api/admin/messages/log",
        json={
            "customerId": str(consented.id),
            "templateId": tpl.json()["id"],
            "campaignId": camp_id,
        },
        headers=ops_headers,
    )
    assert log_res.status_code == 201

    rec2 = await client.get(
        f"/api/admin/campaigns/{camp_id}/recipients",
        headers=ops_headers,
    )
    assert rec2.json()["openedTotal"] == 1
    assert rec2.json()["items"][0]["opened"] is True


@pytest.mark.asyncio
async def test_public_opt_out_idempotent_and_rejects_tampered_or_wrong_purpose(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    customer = Customer(
        phone="+919845100010",
        full_name="Opt Out Tester",
        tags=[],
        marketing_consent=True,
    )
    db_session.add(customer)
    await db_session.commit()

    valid_token = create_marketing_opt_out_token(customer.id)

    # Tampered token rejected.
    tampered = await client.post(
        "/api/public/marketing/opt-out",
        json={"token": valid_token[:-3] + "xyz"},
    )
    assert tampered.status_code == 401

    # Wrong-purpose token (booking_lookup) rejected.
    wrong_purpose = await client.post(
        "/api/public/marketing/opt-out",
        json={"token": create_booking_lookup_token("RE-TEST1")},
    )
    assert wrong_purpose.status_code == 401

    # First valid opt-out sets consent false.
    first = await client.post(
        "/api/public/marketing/opt-out",
        json={"token": valid_token},
    )
    assert first.status_code == 200, first.text
    await db_session.refresh(customer)
    assert customer.marketing_consent is False

    # Repeated opt-out returns the exact same response.
    second = await client.post(
        "/api/public/marketing/opt-out",
        json={"token": valid_token},
    )
    assert second.status_code == 200
    assert second.json() == first.json()


@pytest.mark.asyncio
async def test_opt_out_reaches_the_surviving_profile_after_a_merge(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    survivor = Customer(
        phone="+919845100020", full_name="Survivor", tags=[], marketing_consent=True
    )
    duplicate = Customer(phone="+919845100021", full_name="Duplicate", tags=[])
    db_session.add_all([survivor, duplicate])
    await db_session.flush()
    duplicate.merged_into_id = survivor.id
    await db_session.commit()
    res = await client.post(
        "/api/public/marketing/opt-out",
        json={"token": create_marketing_opt_out_token(duplicate.id)},
    )
    assert res.status_code == 200
    await db_session.refresh(survivor)
    assert survivor.marketing_consent is False


@pytest.mark.asyncio
async def test_campaign_needs_an_opt_out_template_and_current_consent(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _, headers = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)
    customer = Customer(
        phone="+919845100030", full_name="Guest", tags=[], marketing_consent=True
    )
    db_session.add(customer)
    await db_session.commit()

    async def template(kind: str, body: str) -> str:
        res = await client.post(
            "/api/admin/message-templates",
            json={"name": kind, "kind": kind, "body": body},
            headers=headers,
        )
        assert res.status_code == 201, res.text
        return str(res.json()["id"])

    plain = await template("FOLLOW_UP", "Hi {{name}}")
    promo = await template("CAMPAIGN", "Hi {{name}} {{link}}")

    async def create(**extra: str) -> Response:
        return await client.post(
            "/api/admin/campaigns",
            json={"name": "Monsoon", "segment": {}, **extra},
            headers=headers,
        )

    assert (await create()).status_code == 422
    assert (await create(templateId=plain)).status_code == 422
    made = await create(templateId=promo)
    assert made.status_code == 201, made.text
    campaign_url = f"/api/admin/campaigns/{made.json()['id']}"
    for bad in (None, plain):
        res = await client.patch(campaign_url, json={"templateId": bad}, headers=headers)
        assert res.status_code == 422

    # The template stays usable while the campaign is unfinished.
    template_url = f"/api/admin/message-templates/{promo}"
    kind_change = {"kind": "FOLLOW_UP", "body": "Hi {{name}}"}
    assert (await client.patch(template_url, json=kind_change, headers=headers)).status_code == 409
    assert (await client.delete(template_url, headers=headers)).status_code == 409

    async def send() -> int:
        res = await client.post(
            "/api/admin/messages/log",
            json={
                "customerId": str(customer.id),
                "templateId": promo,
                "campaignId": made.json()["id"],
            },
            headers=headers,
        )
        return res.status_code

    assert await send() == 409  # still a draft
    await client.patch(campaign_url, json={"status": "ACTIVE"}, headers=headers)
    assert await send() == 201
    customer.marketing_consent = False
    await db_session.commit()
    assert await send() == 409  # opted out after the list was loaded

    await client.patch(campaign_url, json={"status": "DONE"}, headers=headers)
    assert (await client.delete(template_url, headers=headers)).status_code == 204


@pytest.mark.asyncio
async def test_upcoming_and_cancelled_trips_are_not_the_last_trip(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _, headers = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)
    _, past = await _seed_trip_and_batch(db_session)
    past.start_date = today_ist() - timedelta(days=60)
    past.end_date = past.start_date
    upcoming = Batch(
        trip_id=past.trip_id,
        batch_code="OFF-102",
        start_date=today_ist() + timedelta(days=5),
        end_date=today_ist() + timedelta(days=6),
        price_inr=3000,
        total_seats=5,
    )
    recent = Batch(
        trip_id=past.trip_id,
        batch_code="OFF-103",
        start_date=today_ist() - timedelta(days=3),
        end_date=today_ist() - timedelta(days=2),
        price_inr=3000,
        total_seats=5,
    )
    customer = Customer(
        phone="+919845100040", full_name="Guest", tags=[], marketing_consent=True
    )
    db_session.add_all([upcoming, recent, customer])
    await db_session.flush()
    for number, batch, status in (
        (1, past, "COMPLETED"),
        (2, upcoming, "CONFIRMED"),
        (3, recent, "CANCELLED"),
    ):
        db_session.add(
            Booking(
                public_reference=f"RE-CMP0{number}",
                batch_id=batch.id,
                status=status,
                seat_count=1,
                unit_price_inr=3000,
                subtotal_inr=3000,
                total_amount_inr=3000,
                lead_name="Guest",
                lead_email="g@example.com",
                lead_phone=customer.phone,
                customer_id=customer.id,
            )
        )
    await db_session.commit()
    cutoff = (today_ist() - timedelta(days=30)).isoformat()
    res = await client.post(
        "/api/admin/campaigns/preview",
        json={"segment": {"lastTripBefore": cutoff}},
        headers=headers,
    )
    assert res.json()["count"] == 1


@pytest.mark.asyncio
async def test_campaign_message_cannot_hide_behind_a_booking_or_lead(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _, headers = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)
    for other in ("bookingId", "leadId"):
        res = await client.post(
            "/api/admin/messages/log",
            json={
                "customerId": str(uuid.uuid4()),
                "campaignId": str(uuid.uuid4()),
                other: str(uuid.uuid4()),
            },
            headers=headers,
        )
        assert res.status_code == 422
