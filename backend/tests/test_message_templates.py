"""Tests for message templates validation, CRUD RBAC, and body-free message log."""

import uuid

import pytest
from httpx import AsyncClient, Response
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import AdminRoleSlug, Booking, Customer
from tests.test_offline_bookings_and_exports import _seed_trip_and_batch
from tests.test_rbac_team import _make_admin


@pytest.mark.asyncio
async def test_message_templates_rbac_and_placeholder_validation(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _, ops_headers = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)
    _, leader_headers = await _make_admin(db_session, AdminRoleSlug.TREK_LEADER)
    _, finance_headers = await _make_admin(db_session, AdminRoleSlug.FINANCE_MANAGER)

    # Finance cannot list or create templates.
    assert (
        await client.get("/api/admin/message-templates", headers=finance_headers)
    ).status_code == 403
    # Trek leader can read for message picker, cannot mutate.
    assert (
        await client.get("/api/admin/message-templates", headers=leader_headers)
    ).status_code == 200
    assert (
        await client.post(
            "/api/admin/message-templates",
            json={"name": "Hi", "kind": "BOOKING", "body": "Hi {{name}}"},
            headers=leader_headers,
        )
    ).status_code == 403

    # Unknown placeholder -> 422.
    bad_ph = await client.post(
        "/api/admin/message-templates",
        json={"name": "Bad", "kind": "BOOKING", "body": "Hi {{name}}, code {{secret}}"},
        headers=ops_headers,
    )
    assert bad_ph.status_code == 422

    # CAMPAIGN without {{link}} -> 422.
    no_link = await client.post(
        "/api/admin/message-templates",
        json={"name": "Promo", "kind": "CAMPAIGN", "body": "Hi {{name}}, join {{trip}}!"},
        headers=ops_headers,
    )
    assert no_link.status_code == 422

    # Valid BOOKING template.
    created = await client.post(
        "/api/admin/message-templates",
        json={
            "name": "Booking reminder",
            "kind": "BOOKING",
            "body": "Hi {{name}}, see you on {{trip}} ({{date}}). Ref: {{reference}}.",
        },
        headers=ops_headers,
    )
    assert created.status_code == 201, created.text
    tpl_id = created.json()["id"]

    # Patch changing kind to CAMPAIGN without {{link}} -> 422.
    bad_patch = await client.patch(
        f"/api/admin/message-templates/{tpl_id}",
        json={"kind": "CAMPAIGN"},
        headers=ops_headers,
    )
    assert bad_patch.status_code == 422

    # Delete works.
    deleted = await client.delete(f"/api/admin/message-templates/{tpl_id}", headers=ops_headers)
    assert deleted.status_code == 204


@pytest.mark.asyncio
async def test_placeholders_must_be_fillable_for_the_template_kind(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _, headers = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)
    for kind, body in (
        ("CAMPAIGN", "Hi {{name}}, {{trip}} is back. Stop: {{link}}"),
        ("BOOKING", "Hi {{name}}: {{link}}"),
    ):
        res = await client.post(
            "/api/admin/message-templates",
            json={"name": "Bad", "kind": kind, "body": body},
            headers=headers,
        )
        assert res.status_code == 422, kind


@pytest.mark.asyncio
async def test_message_log_checks_target_and_leader_access(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    leader, leader_headers = await _make_admin(db_session, AdminRoleSlug.TREK_LEADER)
    _, ops_headers = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)
    _, batch = await _seed_trip_and_batch(db_session)
    customer = Customer(phone="+919845200001", full_name="Asha Roy", tags=[])
    db_session.add(customer)
    await db_session.flush()
    booking = Booking(
        public_reference="RE-MSG01",
        batch_id=batch.id,
        status="CONFIRMED",
        seat_count=1,
        unit_price_inr=3000,
        subtotal_inr=3000,
        total_amount_inr=3000,
        lead_name="Asha Roy",
        lead_email="asha@example.com",
        lead_phone=customer.phone,
        customer_id=customer.id,
    )
    db_session.add(booking)
    await db_session.commit()
    tpl = await client.post(
        "/api/admin/message-templates",
        json={"name": "Follow up", "kind": "FOLLOW_UP", "body": "Hi {{name}}!"},
        headers=ops_headers,
    )
    tpl_id = tpl.json()["id"]
    booking_id, customer_id = str(booking.id), str(customer.id)
    missing = str(uuid.uuid4())

    async def log(headers: dict[str, str], **body: str) -> Response:
        return await client.post(
            "/api/admin/messages/log", json={"templateId": tpl_id, **body}, headers=headers
        )

    assert (await log(ops_headers)).status_code == 422
    assert (await log(ops_headers, bookingId=missing)).status_code == 404
    assert (await log(ops_headers, customerId=missing)).status_code == 404
    assert (await log(ops_headers, leadId=missing)).status_code == 404
    assert (await log(leader_headers, customerId=customer_id)).status_code == 403
    assert (await log(leader_headers, bookingId=booking_id)).status_code == 404

    batch.coordinator_admin_id = leader.id
    await db_session.commit()
    res = await log(leader_headers, bookingId=booking_id)
    assert res.status_code == 201, res.text
    data = res.json()
    assert (data["channel"], data["status"]) == ("WHATSAPP_MANUAL", "OPENED")
    assert "body" not in data

    # The customer's history shows it, linked through the booking.
    detail = await client.get(f"/api/admin/customers/{customer_id}", headers=ops_headers)
    messages = detail.json()["messages"]
    assert [(m["templateName"], m["status"]) for m in messages] == [("Follow up", "OPENED")]
    assert messages[0]["sentBy"] == leader.full_name

    # The hidden platform admin is never named in a customer's history.
    leader.is_hidden = True
    await db_session.commit()
    detail = await client.get(f"/api/admin/customers/{customer_id}", headers=ops_headers)
    assert detail.json()["messages"][0]["sentBy"] is None


@pytest.mark.asyncio
async def test_malayalam_templates_are_kept_apart_and_filterable(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _, ops = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)
    english = await client.post(
        "/api/admin/message-templates",
        headers=ops,
        json={
            "name": "Balance due",
            "kind": "BALANCE",
            "body": "Hi {{name}}, ₹{{balance}} is due.",
        },
    )
    assert english.status_code == 201, english.text
    assert english.json()["language"] == "en"
    body_ml = "നമസ്കാരം {{name}}, {{trip}} യാത്രയ്ക്ക് ₹{{balance}} ബാക്കിയുണ്ട്."
    malayalam = await client.post(
        "/api/admin/message-templates",
        headers=ops,
        json={"name": "ബാക്കി തുക", "kind": "BALANCE", "body": body_ml, "language": "ml"},
    )
    assert malayalam.status_code == 201, malayalam.text
    assert malayalam.json()["body"] == body_ml
    # Placeholders are still checked in Malayalam text.
    bad = await client.post(
        "/api/admin/message-templates",
        headers=ops,
        json={"name": "x", "kind": "BALANCE", "body": "നമസ്കാരം {{phone}}", "language": "ml"},
    )
    assert bad.status_code == 422
    unknown = await client.post(
        "/api/admin/message-templates",
        headers=ops,
        json={"name": "x", "kind": "BALANCE", "body": "Hi", "language": "ta"},
    )
    assert unknown.status_code == 422

    only_ml = await client.get("/api/admin/message-templates?language=ml", headers=ops)
    assert [t["id"] for t in only_ml.json()] == [malayalam.json()["id"]]
    every = await client.get("/api/admin/message-templates", headers=ops)
    assert {t["language"] for t in every.json()} == {"en", "ml"}

    switched = await client.patch(
        f"/api/admin/message-templates/{english.json()['id']}",
        headers=ops,
        json={"language": "ml"},
    )
    assert switched.status_code == 200, switched.text
    assert switched.json()["language"] == "ml"
    cleared = await client.patch(
        f"/api/admin/message-templates/{english.json()['id']}",
        headers=ops,
        json={"language": None},
    )
    assert cleared.status_code == 422
