"""Tests for staff tasks RBAC, leader scoping, notifications, and completed_at tracking."""

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import AdminNotification, AdminRoleSlug, AuditLog
from tests.test_offline_bookings_and_exports import _seed_trip_and_batch
from tests.test_rbac_team import _make_admin


@pytest.mark.asyncio
async def test_staff_tasks_lifecycle_rbac_and_scoping(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _trip, batch = await _seed_trip_and_batch(db_session, total_seats=10)
    _, ops_headers = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)
    leader_a, leader_a_headers = await _make_admin(db_session, AdminRoleSlug.TREK_LEADER)
    leader_b, leader_b_headers = await _make_admin(db_session, AdminRoleSlug.TREK_LEADER)

    batch.coordinator_admin_id = leader_a.id
    await db_session.commit()

    # Assignees list is ops/super only.
    assert (
        await client.get("/api/admin/tasks/assignees", headers=leader_a_headers)
    ).status_code == 403
    assignees = await client.get("/api/admin/tasks/assignees", headers=ops_headers)
    assert assignees.status_code == 200
    assert {a["id"] for a in assignees.json()} >= {str(leader_a.id), str(leader_b.id)}

    # Leader cannot link a task to someone else's batch (404).
    assert (
        await client.post(
            "/api/admin/tasks",
            headers=leader_b_headers,
            json={"title": "Check permit", "batchId": str(batch.id)},
        )
    ).status_code == 404

    # Leader cannot assign a task to someone else (403).
    assert (
        await client.post(
            "/api/admin/tasks",
            headers=leader_a_headers,
            json={"title": "Check permit", "assigneeAdminId": str(leader_b.id)},
        )
    ).status_code == 403

    # Ops assigns a task to leader A -> creates notification for leader A.
    created = await client.post(
        "/api/admin/tasks",
        headers=ops_headers,
        json={
            "title": "Pack first-aid kit",
            "priority": "HIGH",
            "assigneeAdminId": str(leader_a.id),
            "batchId": str(batch.id),
        },
    )
    assert created.status_code == 201
    task_id = created.json()["id"]

    note = await db_session.scalar(
        select(AdminNotification).where(AdminNotification.admin_user_id == leader_a.id)
    )
    assert note is not None and note.kind == "task.assigned"

    # Leader B cannot see or edit leader A's task.
    assert (
        await client.get("/api/admin/tasks?scope=all", headers=leader_b_headers)
    ).status_code == 403
    assert (
        await client.patch(
            f"/api/admin/tasks/{task_id}",
            headers=leader_b_headers,
            json={"status": "DONE"},
        )
    ).status_code == 404

    # Assignee may change status but not title.
    assert (
        await client.patch(
            f"/api/admin/tasks/{task_id}",
            headers=leader_a_headers,
            json={"title": "Hacked title"},
        )
    ).status_code == 403

    done = await client.patch(
        f"/api/admin/tasks/{task_id}",
        headers=leader_a_headers,
        json={"status": "DONE"},
    )
    assert done.status_code == 200
    assert done.json()["completedAt"] is not None

    reopened = await client.patch(
        f"/api/admin/tasks/{task_id}",
        headers=leader_a_headers,
        json={"status": "OPEN"},
    )
    assert reopened.status_code == 200
    assert reopened.json()["completedAt"] is None

    # Ops sees all; delete writes audit log.
    all_tasks = await client.get("/api/admin/tasks?scope=all", headers=ops_headers)
    assert all_tasks.status_code == 200
    assert len(all_tasks.json()) == 1

    assert (
        await client.delete(f"/api/admin/tasks/{task_id}", headers=leader_a_headers)
    ).status_code == 403
    assert (
        await client.delete(f"/api/admin/tasks/{task_id}", headers=ops_headers)
    ).status_code == 204

    actions = set(
        (await db_session.execute(select(AuditLog.action))).scalars().all()
    )
    assert {"task.created", "task.assigned", "task.deleted"} <= actions


@pytest.mark.asyncio
async def test_leader_can_finish_an_assigned_task_for_a_batch_they_do_not_coordinate(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _trip, batch = await _seed_trip_and_batch(db_session, total_seats=10)
    _, ops_headers = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)
    leader, leader_headers = await _make_admin(db_session, AdminRoleSlug.TREK_LEADER)
    created = await client.post(
        "/api/admin/tasks",
        headers=ops_headers,
        json={
            "title": "Collect tents",
            "assigneeAdminId": str(leader.id),
            "batchId": str(batch.id),
        },
    )
    done = await client.patch(
        f"/api/admin/tasks/{created.json()['id']}", headers=leader_headers, json={"status": "DONE"}
    )
    assert done.status_code == 200
    assert done.json()["completedAt"] is not None
