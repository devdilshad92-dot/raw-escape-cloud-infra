"""Tests for GET /api/admin/payments/webhooks history endpoint."""

from datetime import UTC, datetime, timedelta

import pytest
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import create_access_token, hash_password
from app.models import AdminRoleSlug, AdminUser, WebhookEvent
from app.services.admin_auth import ensure_default_roles


async def _token_for(db: AsyncSession, email: str, role: AdminRoleSlug) -> dict[str, str]:
    roles = await ensure_default_roles(db)
    admin = AdminUser(
        email=email,
        full_name=role.value,
        password_hash=hash_password("StrongStaffPass123!"),
        role_id=roles[role.value].id,
        is_active=True,
    )
    db.add(admin)
    await db.commit()
    token, _ = create_access_token(
        subject=str(admin.id),
        role=role.value,
        permissions=list(roles[role.value].permissions or []),
    )
    return {"Authorization": f"Bearer {token}"}


@pytest.mark.asyncio
async def test_webhook_history_rbac_filters_pagination_and_no_payload(
    client: AsyncClient,
    db_session: AsyncSession,
) -> None:
    now = datetime.now(UTC)
    db_session.add_all(
        [
            WebhookEvent(
                provider="razorpay",
                event_id="evt_full_secret_prefix_11112222",
                event_type="payment.captured",
                payload_sha256="a" * 64,
                status="PROCESSED",
                processed_at=now - timedelta(hours=1),
            ),
            WebhookEvent(
                provider="razorpay",
                event_id="evt_full_secret_prefix_33334444",
                event_type="refund.processed",
                payload_sha256="b" * 64,
                status="IGNORED",
                processed_at=now - timedelta(days=10),
            ),
        ]
    )
    await db_session.commit()

    finance_headers = await _token_for(
        db_session, "fin-wh@rawescape.in", AdminRoleSlug.FINANCE_MANAGER
    )
    ops_headers = await _token_for(
        db_session, "ops-wh@rawescape.in", AdminRoleSlug.OPERATIONS_MANAGER
    )
    super_headers = await _token_for(
        db_session, "sup-wh@rawescape.in", AdminRoleSlug.SUPER_ADMIN
    )

    assert (
        await client.get("/api/admin/payments/webhooks", headers=ops_headers)
    ).status_code == 403
    assert (
        await client.get("/api/admin/payments/webhooks", headers=super_headers)
    ).status_code == 200

    res = await client.get("/api/admin/payments/webhooks", headers=finance_headers)
    assert res.status_code == 200
    body = res.json()
    assert body["total"] == 2
    assert body["lastReceivedAt"] is not None
    assert len(body["items"]) == 2
    # Newest first, suffix only, never full event_id or payload_sha256.
    first = body["items"][0]
    assert first["eventIdSuffix"] == "11112222"
    assert first["eventType"] == "payment.captured"
    assert first["status"] == "PROCESSED"
    assert "payloadSha256" not in first
    assert "eventId" not in first

    # Filters: status, type, days.
    by_status = (
        await client.get("/api/admin/payments/webhooks?status=IGNORED", headers=finance_headers)
    ).json()
    assert by_status["total"] == 1
    assert by_status["items"][0]["eventIdSuffix"] == "33334444"

    by_type = (
        await client.get(
            "/api/admin/payments/webhooks?type=payment.captured",
            headers=finance_headers,
        )
    ).json()
    assert by_type["total"] == 1
    assert by_type["items"][0]["eventIdSuffix"] == "11112222"

    by_days = (
        await client.get("/api/admin/payments/webhooks?days=7", headers=finance_headers)
    ).json()
    assert by_days["total"] == 1
    assert by_days["items"][0]["eventIdSuffix"] == "11112222"

    # Pagination max 100 enforced.
    too_big = await client.get("/api/admin/payments/webhooks?pageSize=101", headers=finance_headers)
    assert too_big.status_code == 422
