"""Tests for per-admin notification inbox isolation and coordinator events."""

import pytest
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import AdminRoleSlug
from app.services.notifications import notify
from tests.test_offline_bookings_and_exports import _seed_trip_and_batch
from tests.test_rbac_team import _make_admin


@pytest.mark.asyncio
async def test_notifications_are_private_and_self_notifications_skipped(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    alice, alice_headers = await _make_admin(db_session, AdminRoleSlug.TREK_LEADER)
    bob, bob_headers = await _make_admin(db_session, AdminRoleSlug.TREK_LEADER)

    # Actor never notifies themself.
    assert (
        notify(db_session, alice.id, "test.self", "Self", "tasks", actor_admin_id=alice.id)
        is None
    )
    note = notify(
        db_session,
        alice.id,
        "task.assigned",
        "Check gear",
        "tasks",
        actor_admin_id=bob.id,
    )
    assert note is not None
    await db_session.commit()

    alice_box = (await client.get("/api/admin/notifications", headers=alice_headers)).json()
    assert alice_box["unread"] == 1
    assert len(alice_box["items"]) == 1

    bob_box = (await client.get("/api/admin/notifications", headers=bob_headers)).json()
    assert bob_box["unread"] == 0
    assert bob_box["items"] == []

    # Bob cannot mark Alice's notification as read.
    await client.post(
        "/api/admin/notifications/read",
        headers=bob_headers,
        json={"ids": [str(note.id)]},
    )
    alice_box_after = (await client.get("/api/admin/notifications", headers=alice_headers)).json()
    assert alice_box_after["unread"] == 1

    # Alice marks her own notification read.
    marked = (
        await client.post(
            "/api/admin/notifications/read",
            headers=alice_headers,
            json={"ids": [str(note.id)]},
        )
    ).json()
    assert marked["unread"] == 0


@pytest.mark.asyncio
async def test_coordinator_assign_and_remove_emit_notifications(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _trip, batch = await _seed_trip_and_batch(db_session, total_seats=10)
    _, ops_headers = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)
    leader1, leader1_headers = await _make_admin(db_session, AdminRoleSlug.TREK_LEADER)
    leader2, leader2_headers = await _make_admin(db_session, AdminRoleSlug.TREK_LEADER)

    r1 = await client.put(
        f"/api/admin/batches/{batch.id}/coordinator",
        headers=ops_headers,
        json={"coordinatorAdminId": str(leader1.id)},
    )
    assert r1.status_code == 200
    assert (
        await client.get("/api/admin/notifications", headers=leader1_headers)
    ).json()["unread"] == 1

    r2 = await client.put(
        f"/api/admin/batches/{batch.id}/coordinator",
        headers=ops_headers,
        json={"coordinatorAdminId": str(leader2.id)},
    )
    assert r2.status_code == 200
    # Leader1 gets removed notification; leader2 gets assigned notification.
    l1 = (await client.get("/api/admin/notifications", headers=leader1_headers)).json()
    l2 = (await client.get("/api/admin/notifications", headers=leader2_headers)).json()
    assert l1["unread"] == 2
    assert l2["unread"] == 1
