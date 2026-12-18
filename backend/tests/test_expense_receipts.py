"""Tests for private finance expense receipt keys, presigned GET, and upload auth."""

import uuid

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.integrations.s3.client import get_s3_presigner
from app.main import app
from app.models import AdminRoleSlug, AuditLog, StaffCapability
from tests.test_offline_bookings_and_exports import _seed_trip_and_batch
from tests.test_rbac_team import _make_admin


class _FakePresigner:
    def generate_presigned_put_url(
        self,
        *,
        bucket: str,
        object_key: str,
        content_type: str,
        content_length: int,
        expires_in: int,
    ) -> str:
        return f"https://fake-s3/{bucket}/{object_key}?put=1"

    def generate_presigned_get_url(
        self,
        *,
        bucket: str,
        object_key: str,
        expires_in: int,
    ) -> str:
        return f"https://fake-s3/{bucket}/{object_key}?get=1"


@pytest.mark.asyncio
async def test_expense_receipt_key_validation_view_url_and_upload_rbac(
    client: AsyncClient, db_session: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("S3_PRIVATE_BUCKET", "raw-escape-private-test")
    get_settings.cache_clear()
    app.dependency_overrides[get_s3_presigner] = lambda: _FakePresigner()
    try:
        _trip, batch = await _seed_trip_and_batch(db_session, total_seats=10)
        _, ops_headers = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)
        _, finance_headers = await _make_admin(db_session, AdminRoleSlug.FINANCE_MANAGER)
        leader, leader_headers = await _make_admin(db_session, AdminRoleSlug.TREK_LEADER)

        valid_key = f"private/expense_receipt/{uuid.uuid4().hex}.pdf"

        # Invalid receipt key rejected.
        bad = await client.post(
            "/api/admin/finance/entries",
            headers=ops_headers,
            json={
                "kind": "EXPENSE",
                "category": "TAXI_JEEP",
                "batchId": str(batch.id),
                "amountInr": "500.00",
                "receiptObjectKey": "public/evil.pdf",
            },
        )
        assert bad.status_code == 422

        # Valid receipt key saved; response exposes hasReceipt, never the key.
        ok = await client.post(
            "/api/admin/finance/entries",
            headers=ops_headers,
            json={
                "kind": "EXPENSE",
                "category": "TAXI_JEEP",
                "batchId": str(batch.id),
                "amountInr": "500.00",
                "receiptObjectKey": valid_key,
            },
        )
        assert ok.status_code == 201
        data = ok.json()
        assert data["hasReceipt"] is True
        assert "receiptObjectKey" not in data

        entry_id = data["id"]
        view = await client.get(
            f"/api/admin/finance/entries/{entry_id}/receipt-url", headers=ops_headers
        )
        assert view.status_code == 200
        assert valid_key in view.json()["viewUrl"]
        assert (
            await db_session.scalar(
                select(AuditLog).where(AuditLog.action == "finance.receipt_viewed")
            )
            is not None
        )

        # OVERHEAD receipt denied to ops manager without grant.
        overhead = await client.post(
            "/api/admin/finance/entries",
            headers=finance_headers,
            json={
                "kind": "OVERHEAD",
                "category": "MARKETING",
                "amountInr": "1000.00",
                "receiptObjectKey": valid_key,
            },
        )
        assert overhead.status_code == 201
        assert (
            await client.get(
                f"/api/admin/finance/entries/{overhead.json()['id']}/receipt-url",
                headers=ops_headers,
            )
        ).status_code == 403

        # Clearing receipt sets hasReceipt back to False.
        cleared = await client.patch(
            f"/api/admin/finance/entries/{entry_id}",
            headers=ops_headers,
            json={"receiptObjectKey": None},
        )
        assert cleared.status_code == 200
        assert cleared.json()["hasReceipt"] is False

        # media.py allows ops for EXPENSE_RECEIPT, denies leader without grant, allows with grant.
        assert (
            await client.post(
                "/api/admin/upload-url",
                headers=ops_headers,
                json={
                    "category": "expense_receipt",
                    "filename": "bill.pdf",
                    "contentType": "application/pdf",
                    "fileSize": 1000,
                },
            )
        ).status_code == 200
        assert (
            await client.post(
                "/api/admin/upload-url",
                headers=leader_headers,
                json={
                    "category": "expense_receipt",
                    "filename": "bill.pdf",
                    "contentType": "application/pdf",
                    "fileSize": 1000,
                },
            )
        ).status_code == 403
        # Ops still cannot upload INVOICE.
        assert (
            await client.post(
                "/api/admin/upload-url",
                headers=ops_headers,
                json={
                    "category": "invoice",
                    "filename": "inv.pdf",
                    "contentType": "application/pdf",
                    "fileSize": 1000,
                },
            )
        ).status_code == 403

        leader.permission_overrides = {StaffCapability.MANAGE_EXPENSES.value: True}
        await db_session.commit()
        assert (
            await client.post(
                "/api/admin/upload-url",
                headers=leader_headers,
                json={
                    "category": "expense_receipt",
                    "filename": "bill.pdf",
                    "contentType": "application/pdf",
                    "fileSize": 1000,
                },
            )
        ).status_code == 200
    finally:
        app.dependency_overrides.pop(get_s3_presigner, None)
        get_settings.cache_clear()
