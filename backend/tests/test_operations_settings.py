"""Tests for operations settings, RBAC, audit logging, and CMS save isolation."""

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import AdminRoleSlug, AuditLog, SiteSettings
from tests.test_rbac_team import _make_admin


@pytest.mark.asyncio
async def test_operations_settings_defaults_update_and_cms_isolation(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _, ops = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)
    _, content = await _make_admin(db_session, AdminRoleSlug.CONTENT_MANAGER)
    _, leader = await _make_admin(db_session, AdminRoleSlug.TREK_LEADER)
    _, finance = await _make_admin(db_session, AdminRoleSlug.FINANCE_MANAGER)

    # RBAC: ops/super only.
    for headers in (content, leader, finance):
        assert (
            await client.get("/api/admin/operations-settings", headers=headers)
        ).status_code == 403
        assert (
            await client.put("/api/admin/operations-settings", headers=headers, json={})
        ).status_code == 403

    # Returns defaults when site_settings row does not exist yet.
    default_res = await client.get("/api/admin/operations-settings", headers=ops)
    assert default_res.status_code == 200
    defaults = default_res.json()
    assert len(defaults["checklist"]) == 6
    assert defaults["defaultMinSeats"] is None
    assert defaults["leaderAlertDays"] == 3
    assert defaults["leadStaleHours"] == 24

    # PUT fails 404 before site_settings exists.
    missing_res = await client.put("/api/admin/operations-settings", headers=ops, json=defaults)
    assert missing_res.status_code == 404

    # Initialize site_settings.
    db_session.add(SiteSettings(site_title="Raw Escape"))
    await db_session.commit()

    custom = {
        "checklist": [
            {"key": "gear_check", "label": "Gear checked", "mandatory": True},
            {"key": "briefing_done", "label": "Briefing done", "mandatory": False},
        ],
        "defaultMinSeats": 6,
        "leaderAlertDays": 5,
        "readinessAlertDays": 4,
        "balanceAlertDays": 2,
        "detailsAlertDays": 10,
        "minSeatsAlertDays": 8,
        "leadStaleHours": 48,
        "expenseApprovalThresholdInr": None,
    }
    put_res = await client.put("/api/admin/operations-settings", headers=ops, json=custom)
    assert put_res.status_code == 200
    assert put_res.json() == custom

    # Audit stores field names only.
    audit = await db_session.scalar(
        select(AuditLog)
        .where(AuditLog.action == "operations.settings_updated")
        .order_by(AuditLog.created_at.desc())
    )
    assert audit is not None
    assert set(audit.details.keys()) == {"fields"}
    assert "checklist" in audit.details["fields"]
    assert "default_min_seats" in audit.details["fields"]

    # PUT /api/admin/settings leaves operations_config untouched.
    cms_res = await client.put(
        "/api/admin/settings",
        headers=content,
        json={"siteTitle": "Raw Escape Updated"},
    )
    assert cms_res.status_code == 200
    after_res = await client.get("/api/admin/operations-settings", headers=ops)
    assert after_res.status_code == 200
    assert after_res.json() == custom


@pytest.mark.asyncio
async def test_operations_settings_validation_and_corrupt_json_fallback(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _, ops = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)
    settings = SiteSettings(site_title="Raw Escape", operations_config={"leader_alert_days": 999})
    db_session.add(settings)
    await db_session.commit()

    # Corrupt stored JSON falls back to defaults.
    res = await client.get("/api/admin/operations-settings", headers=ops)
    assert res.status_code == 200
    assert res.json()["leaderAlertDays"] == 3

    # Duplicate keys rejected.
    dup = {
        "checklist": [
            {"key": "dup_key", "label": "First", "mandatory": True},
            {"key": "dup_key", "label": "Second", "mandatory": False},
        ]
    }
    assert (
        await client.put("/api/admin/operations-settings", headers=ops, json=dup)
    ).status_code == 422

    # Invalid key characters rejected.
    bad_key = {"checklist": [{"key": "Bad Key!", "label": "Nope", "mandatory": True}]}
    assert (
        await client.put("/api/admin/operations-settings", headers=ops, json=bad_key)
    ).status_code == 422

    # Too many checklist items rejected.
    too_many = {
        "checklist": [
            {"key": f"item_{i:02d}", "label": f"Item {i}", "mandatory": False} for i in range(21)
        ]
    }
    assert (
        await client.put("/api/admin/operations-settings", headers=ops, json=too_many)
    ).status_code == 422
