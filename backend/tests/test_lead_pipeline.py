"""Tests for sales pipeline fields, CLOSED lostReason rule, IST follow-up filters, and alerts."""

from datetime import timedelta

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.clock import today_ist
from app.models import (
    AdminNotification,
    AdminRoleSlug,
    EnquiryLead,
    LeadScore,
    LeadSourceChannel,
    LeadStatus,
)
from tests.test_offline_bookings_and_exports import _seed_trip_and_batch
from tests.test_rbac_team import _make_admin


@pytest.mark.asyncio
async def test_lead_closed_rule_assignment_notification_and_filters(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    ops1, ops1_headers = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)
    ops2, ops2_headers = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)
    today = today_ist()

    lead_overdue = EnquiryLead(
        full_name="Overdue Lead",
        phone="+919811100001",
        source_channel=LeadSourceChannel.WEBSITE_POPUP.value,
        lead_score=LeadScore.HOT.value,
        status=LeadStatus.QUALIFIED.value,
        follow_up_on=today - timedelta(days=1),
        assignee_admin_id=ops1.id,
    )
    lead_today = EnquiryLead(
        full_name="Today Lead",
        phone="+919811100002",
        source_channel=LeadSourceChannel.WHATSAPP.value,
        lead_score=LeadScore.WARM.value,
        status=LeadStatus.NEW.value,
        follow_up_on=today,
        assignee_admin_id=None,
    )
    lead_week = EnquiryLead(
        full_name="Week Lead",
        phone="+919811100003",
        source_channel=LeadSourceChannel.INSTAGRAM.value,
        lead_score=LeadScore.WARM.value,
        status=LeadStatus.QUOTED.value,
        follow_up_on=today + timedelta(days=4),
        assignee_admin_id=ops2.id,
    )
    lead_later = EnquiryLead(
        full_name="Later Lead",
        phone="+919811100004",
        source_channel=LeadSourceChannel.INSTAGRAM.value,
        lead_score=LeadScore.LOW.value,
        status=LeadStatus.CONTACTED.value,
        follow_up_on=today + timedelta(days=14),
    )
    db_session.add_all([lead_overdue, lead_today, lead_week, lead_later])
    await db_session.commit()

    # Follow-up filters at the IST boundary.
    overdue = (
        await client.get("/api/admin/leads?followUp=overdue", headers=ops1_headers)
    ).json()
    assert [row["id"] for row in overdue] == [str(lead_overdue.id)]
    assert overdue[0]["assigneeName"] == ops1.full_name

    due_today = (
        await client.get("/api/admin/leads?followUp=today", headers=ops1_headers)
    ).json()
    assert [row["id"] for row in due_today] == [str(lead_today.id)]

    due_week = (
        await client.get("/api/admin/leads?followUp=week", headers=ops1_headers)
    ).json()
    assert {row["id"] for row in due_week} == {str(lead_today.id), str(lead_week.id)}

    # Assignee filters: me, none, uuid.
    mine = (await client.get("/api/admin/leads?assignee=me", headers=ops1_headers)).json()
    assert [row["id"] for row in mine] == [str(lead_overdue.id)]

    unassigned = (await client.get("/api/admin/leads?assignee=none", headers=ops1_headers)).json()
    assert {row["id"] for row in unassigned} == {str(lead_today.id), str(lead_later.id)}

    by_id = (
        await client.get(f"/api/admin/leads?assignee={ops2.id}", headers=ops1_headers)
    ).json()
    assert [row["id"] for row in by_id] == [str(lead_week.id)]

    # Attention item followups_due includes overdue + today (2 open leads).
    attention = (await client.get("/api/admin/attention", headers=ops1_headers)).json()
    followups = [item for item in attention if item["key"] == "followups_due"]
    assert len(followups) == 1
    assert followups[0]["count"] == 2
    assert followups[0]["severity"] == "medium"
    assert followups[0]["tab"] == "leads"

    # Reassigning to someone else notifies them.
    assign_res = await client.patch(
        f"/api/admin/leads/{lead_today.id}",
        json={"assigneeAdminId": str(ops2.id)},
        headers=ops1_headers,
    )
    assert assign_res.status_code == 200
    notes = list(
        (
            await db_session.scalars(
                select(AdminNotification).where(AdminNotification.admin_user_id == ops2.id)
            )
        ).all()
    )
    assert any(n.kind == "lead.assigned" for n in notes)

    # Inactive staff cannot be assigned.
    ops2.is_active = False
    await db_session.commit()
    bad_assign = await client.patch(
        f"/api/admin/leads/{lead_later.id}",
        json={"assigneeAdminId": str(ops2.id)},
        headers=ops1_headers,
    )
    assert bad_assign.status_code == 422

    # CLOSED requires lostReason when transitioning into CLOSED.
    fail_close = await client.patch(
        f"/api/admin/leads/{lead_later.id}",
        json={"status": "CLOSED"},
        headers=ops1_headers,
    )
    assert fail_close.status_code == 422

    ok_close = await client.patch(
        f"/api/admin/leads/{lead_later.id}",
        json={"status": "CLOSED", "lostReason": "Dates did not match"},
        headers=ops1_headers,
    )
    assert ok_close.status_code == 200
    assert ok_close.json()["lostReason"] == "Dates did not match"

    # Updating notes on an already-CLOSED lead works without re-sending lostReason.
    edit_closed = await client.patch(
        f"/api/admin/leads/{lead_later.id}",
        json={"agentNotes": "Follow up next season"},
        headers=ops1_headers,
    )
    assert edit_closed.status_code == 200
    assert edit_closed.json()["status"] == "CLOSED"
    assert edit_closed.json()["lostReason"] == "Dates did not match"

    # Leaving CLOSED clears lostReason.
    reopen = await client.patch(
        f"/api/admin/leads/{lead_later.id}",
        json={"status": "CONTACTED"},
        headers=ops1_headers,
    )
    assert reopen.status_code == 200
    assert reopen.json()["lostReason"] is None

    # Suppress unused variable warning for ops2_headers.
    assert ops2_headers is not None


@pytest.mark.asyncio
async def test_quoted_lead_auto_converts_on_booking(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    trip, batch = await _seed_trip_and_batch(db_session, total_seats=10)
    trip.packages = []
    batch.start_date = today_ist() + timedelta(days=10)
    batch.end_date = today_ist() + timedelta(days=12)

    lead = EnquiryLead(
        full_name="Quoted Person",
        phone="+919822200001",
        interested_trip_slug=trip.slug,
        source_channel=LeadSourceChannel.WHATSAPP.value,
        lead_score=LeadScore.HOT.value,
        status=LeadStatus.QUOTED.value,
    )
    db_session.add(lead)
    await db_session.commit()

    res = await client.post(
        "/api/public/bookings",
        json={
            "batchId": str(batch.id),
            "seatCount": 1,
            "leadName": "Quoted Person",
            "leadEmail": "quoted@example.com",
            "leadPhone": "+919822200001",
        },
    )
    assert res.status_code == 201
    await db_session.refresh(lead)
    assert lead.status == LeadStatus.CONVERTED.value
    assert lead.customer_id is not None
