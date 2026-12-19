"""Tests for Task 21: WhatsApp Desk drafts, payment link sharing, and payment proof upload."""

import uuid
from datetime import UTC, datetime, timedelta

import pytest
from botocore.exceptions import ClientError
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.integrations.s3.client import get_s3_presigner
from app.main import app
from app.models import AdminRoleSlug, AuditLog, DeskDraft, Payment, SiteSettings
from app.services.desk import purge_expired_desk_drafts
from tests.test_offline_bookings_and_exports import _seed_trip_and_batch
from tests.test_rbac_team import _make_admin


class _ProofFakePresigner:
    def __init__(self, objects: dict[str, dict[str, object]] | None = None) -> None:
        self.objects = objects or {}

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

    def head_object(self, *, bucket: str, object_key: str) -> dict[str, object]:
        meta = self.objects.get(object_key)
        if meta is None:
            raise ClientError(
                {"Error": {"Code": "404", "Message": "Not Found"}},
                "HeadObject",
            )
        return meta


@pytest.mark.asyncio
async def test_desk_drafts_crud_isolation_cap_and_expiry(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _trip, batch = await _seed_trip_and_batch(db_session, total_seats=10)
    ops, ops_headers = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)
    _super, super_headers = await _make_admin(db_session, AdminRoleSlug.SUPER_ADMIN)
    _content, content_headers = await _make_admin(db_session, AdminRoleSlug.CONTENT_MANAGER)
    _finance, finance_headers = await _make_admin(db_session, AdminRoleSlug.FINANCE_MANAGER)
    _leader, leader_headers = await _make_admin(db_session, AdminRoleSlug.TREK_LEADER)

    # RBAC: content and finance cannot access desk drafts.
    assert (await client.get("/api/admin/desk/drafts", headers=content_headers)).status_code == 403
    assert (await client.get("/api/admin/desk/drafts", headers=finance_headers)).status_code == 403
    assert (await client.get("/api/admin/desk/drafts", headers=leader_headers)).status_code == 200

    # Invalid batch_id returns 404.
    bad_batch = await client.post(
        "/api/admin/desk/drafts",
        headers=ops_headers,
        json={
            "batchId": str(uuid.uuid4()),
            "label": "Ghost batch",
            "payload": {"leadName": "Asha"},
        },
    )
    assert bad_batch.status_code == 404

    # Create draft.
    created = await client.post(
        "/api/admin/desk/drafts",
        headers=ops_headers,
        json={
            "batchId": str(batch.id),
            "label": "Asha group",
            "payload": {
                "leadName": "Asha Nair",
                "leadPhone": "9876543210",
                "countryCode": "+91",
                "seatCount": 3,
                "amountPaidInr": "1500",
                "bookingSource": "WHATSAPP",
            },
        },
    )
    assert created.status_code == 201
    draft_id = created.json()["id"]
    assert created.json()["payload"]["leadName"] == "Asha Nair"

    # Audit log never contains customer payload.
    audit = await db_session.scalar(
        select(AuditLog).where(
            AuditLog.action == "desk.draft_created",
            AuditLog.resource_id == draft_id,
        )
    )
    assert audit is not None
    assert "Asha" not in str(audit.details)
    assert "9876543210" not in str(audit.details)

    # Owner-only isolation: even super admin cannot see, edit or delete ops's draft.
    super_list = await client.get("/api/admin/desk/drafts", headers=super_headers)
    assert super_list.status_code == 200
    assert super_list.json() == []
    assert (
        await client.put(
            f"/api/admin/desk/drafts/{draft_id}",
            headers=super_headers,
            json={"batchId": str(batch.id), "label": "Steal", "payload": {}},
        )
    ).status_code == 404
    assert (
        await client.delete(f"/api/admin/desk/drafts/{draft_id}", headers=super_headers)
    ).status_code == 404

    # Update draft.
    updated = await client.put(
        f"/api/admin/desk/drafts/{draft_id}",
        headers=ops_headers,
        json={
            "batchId": None,
            "label": "Asha updated",
            "payload": {"leadName": "Asha K", "seatCount": 4},
        },
    )
    assert updated.status_code == 200
    assert updated.json()["label"] == "Asha updated"
    assert updated.json()["payload"]["seatCount"] == 4

    # Expired draft is excluded and purged on list.
    expired = DeskDraft(
        owner_admin_id=ops.id,
        batch_id=None,
        label="Old draft",
        payload={},
        expires_at=datetime.now(UTC) - timedelta(minutes=5),
    )
    db_session.add(expired)
    await db_session.commit()
    expired_id = expired.id

    listed = await client.get("/api/admin/desk/drafts", headers=ops_headers)
    assert listed.status_code == 200
    assert [d["id"] for d in listed.json()] == [draft_id]
    assert await db_session.get(DeskDraft, expired_id) is None

    # Worker purge helper cleans expired drafts for all admins.
    expired_global = DeskDraft(
        owner_admin_id=ops.id,
        batch_id=None,
        label="Worker old",
        payload={},
        expires_at=datetime.now(UTC) - timedelta(hours=1),
    )
    db_session.add(expired_global)
    await db_session.commit()
    purged_count = await purge_expired_desk_drafts(db_session)
    await db_session.commit()
    assert purged_count == 1

    # Max 20 active drafts per person; 21st returns 409.
    for i in range(19):
        db_session.add(
            DeskDraft(
                owner_admin_id=ops.id,
                batch_id=None,
                label=f"Draft {i}",
                payload={},
                expires_at=datetime.now(UTC) + timedelta(days=7),
            )
        )
    await db_session.commit()

    cap_res = await client.post(
        "/api/admin/desk/drafts",
        headers=ops_headers,
        json={"batchId": None, "label": "Too many", "payload": {}},
    )
    assert cap_res.status_code == 409

    # Delete own draft.
    deleted = await client.delete(f"/api/admin/desk/drafts/{draft_id}", headers=ops_headers)
    assert deleted.status_code == 204


@pytest.mark.asyncio
async def test_payment_link_flag_and_share_audit(
    client: AsyncClient, db_session: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    db_session.add(
        SiteSettings(
            site_title="Raw Escape",
            tagline="Explore",
            footer_summary="Footer",
            whatsapp_url="https://wa.me/919876543210",
            contact_email="hi@rawescape.in",
            contact_phone="+919876543210",
            hero_headline="Trek",
            hero_subheadline="Go",
            hero_image_url="https://example.com/hero.jpg",
            hero_image_alt="Hero",
            hero_cta_label="Explore",
            hero_cta_href="/destinations",
            online_booking_enabled=True,
        )
    )
    _trip, batch = await _seed_trip_and_batch(db_session, total_seats=10)
    _, ops_headers = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)
    _, other_leader_headers = await _make_admin(db_session, AdminRoleSlug.TREK_LEADER)

    created = await client.post(
        "/api/admin/bookings/offline",
        headers=ops_headers,
        json={
            "batchId": str(batch.id),
            "packageId": "pkg-base",
            "seatCount": 1,
            "leadName": "Ravi",
            "leadPhone": "+919999888877",
            "amountPaidInr": 500,
        },
    )
    assert created.status_code == 201
    booking_id = created.json()["id"]
    assert created.json()["balanceDueInr"] > 0

    # Without Razorpay keys: flag is False, never returns keys, share endpoint returns 409.
    monkeypatch.setenv("RAZORPAY_KEY_ID", "")
    monkeypatch.setenv("RAZORPAY_KEY_SECRET", "")
    get_settings.cache_clear()
    try:
        status_off = await client.get("/api/admin/online-booking", headers=ops_headers)
        assert status_off.status_code == 200
        assert status_off.json()["razorpayConfigured"] is False
        assert "keySecret" not in str(status_off.json())

        share_off = await client.post(
            f"/api/admin/bookings/{booking_id}/payment-link-shared",
            headers=ops_headers,
        )
        assert share_off.status_code == 409

        # With Razorpay keys: flag is True, share succeeds and logs without phone.
        monkeypatch.setenv("RAZORPAY_KEY_ID", "rzp_test_key")
        monkeypatch.setenv("RAZORPAY_KEY_SECRET", "rzp_test_secret")
        get_settings.cache_clear()

        status_on = await client.get("/api/admin/online-booking", headers=ops_headers)
        assert status_on.status_code == 200
        assert status_on.json()["razorpayConfigured"] is True
        assert "rzp_test_secret" not in str(status_on.json())

        # Unassigned trek leader gets 404.
        assert (
            await client.post(
                f"/api/admin/bookings/{booking_id}/payment-link-shared",
                headers=other_leader_headers,
            )
        ).status_code == 404

        shared = await client.post(
            f"/api/admin/bookings/{booking_id}/payment-link-shared",
            headers=ops_headers,
        )
        assert shared.status_code == 200
        assert shared.json()["ok"] is True

        audit = await db_session.scalar(
            select(AuditLog).where(
                AuditLog.action == "booking.payment_link_shared",
                AuditLog.resource_id == booking_id,
            )
        )
        assert audit is not None
        assert "9999888877" not in str(audit.details)

        timeline = await client.get(
            f"/api/admin/bookings/{booking_id}/timeline", headers=ops_headers
        )
        assert timeline.status_code == 200
        assert any(item["title"] == "Payment link shared" for item in timeline.json())
    finally:
        get_settings.cache_clear()


@pytest.mark.asyncio
async def test_payment_proof_upload_attach_replace_view_and_rbac(
    client: AsyncClient, db_session: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("S3_PRIVATE_BUCKET", "raw-escape-private-test")
    get_settings.cache_clear()
    key1 = f"private/payment_proof/{uuid.uuid4().hex}.jpg"
    key2 = f"private/payment_proof/{uuid.uuid4().hex}.pdf"
    key_big = f"private/payment_proof/{uuid.uuid4().hex}.png"
    fake = _ProofFakePresigner(
        {
            key1: {"ContentLength": 120_000, "ContentType": "image/jpeg"},
            key2: {"ContentLength": 50_000, "ContentType": "application/pdf"},
            key_big: {"ContentLength": 6 * 1024 * 1024, "ContentType": "image/png"},
        }
    )
    app.dependency_overrides[get_s3_presigner] = lambda: fake
    try:
        _trip, batch = await _seed_trip_and_batch(db_session, total_seats=10)
        _, ops_headers = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)
        _, finance_headers = await _make_admin(db_session, AdminRoleSlug.FINANCE_MANAGER)
        _, content_headers = await _make_admin(db_session, AdminRoleSlug.CONTENT_MANAGER)
        leader, leader_headers = await _make_admin(db_session, AdminRoleSlug.TREK_LEADER)
        _, other_leader_headers = await _make_admin(db_session, AdminRoleSlug.TREK_LEADER)
        batch.coordinator_admin_id = leader.id
        await db_session.commit()

        # Upload URL permissions and 5 MB limit.
        assert (
            await client.post(
                "/api/admin/upload-url",
                headers=content_headers,
                json={
                    "category": "payment_proof",
                    "filename": "upi.jpg",
                    "contentType": "image/jpeg",
                    "fileSize": 1024,
                },
            )
        ).status_code == 403
        assert (
            await client.post(
                "/api/admin/upload-url",
                headers=leader_headers,
                json={
                    "category": "payment_proof",
                    "filename": "big.jpg",
                    "contentType": "image/jpeg",
                    "fileSize": 5 * 1024 * 1024 + 1,
                },
            )
        ).status_code == 413
        up_ok = await client.post(
            "/api/admin/upload-url",
            headers=leader_headers,
            json={
                "category": "payment_proof",
                "filename": "upi.jpg",
                "contentType": "image/jpeg",
                "fileSize": 2048,
            },
        )
        assert up_ok.status_code == 200
        assert up_ok.json()["visibility"] == "private"
        assert up_ok.json()["publicUrl"] is None

        # Create offline booking with advance paid.
        created = await client.post(
            "/api/admin/bookings/offline",
            headers=ops_headers,
            json={
                "batchId": str(batch.id),
                "packageId": "pkg-base",
                "seatCount": 1,
                "leadName": "Meera",
                "leadPhone": "+919888777666",
                "amountPaidInr": 1000,
                "paymentMethod": "UPI_DIRECT",
            },
        )
        assert created.status_code == 201
        booking_id = created.json()["id"]
        payment_id = created.json()["latestOfflinePaymentId"]
        assert payment_id is not None
        assert created.json()["latestOfflinePaymentHasProof"] is False

        # Reject invalid key, missing object, oversized HEAD object, and wrong leader.
        assert (
            await client.put(
                f"/api/admin/bookings/{booking_id}/payments/{payment_id}/proof",
                headers=ops_headers,
                json={"objectKey": f"{key1}\n"},
            )
        ).status_code == 422
        assert (
            await client.put(
                f"/api/admin/bookings/{booking_id}/payments/{payment_id}/proof",
                headers=ops_headers,
                json={"objectKey": f"private/payment_proof/{uuid.uuid4().hex}.jpg"},
            )
        ).status_code == 422
        assert (
            await client.put(
                f"/api/admin/bookings/{booking_id}/payments/{payment_id}/proof",
                headers=ops_headers,
                json={"objectKey": key_big},
            )
        ).status_code == 413
        assert (
            await client.put(
                f"/api/admin/bookings/{booking_id}/payments/{payment_id}/proof",
                headers=other_leader_headers,
                json={"objectKey": key1},
            )
        ).status_code == 404

        # Assigned trek leader can attach proof.
        attached = await client.put(
            f"/api/admin/bookings/{booking_id}/payments/{payment_id}/proof",
            headers=leader_headers,
            json={"objectKey": key1},
        )
        assert attached.status_code == 200
        assert attached.json() == {"paymentId": payment_id, "hasProof": True}

        # Payments list exposes hasProof and isOffline, never proofObjectKey.
        payments_res = await client.get(
            f"/api/admin/bookings/{booking_id}/payments", headers=finance_headers
        )
        assert payments_res.status_code == 200
        line = payments_res.json()["payments"][0]
        assert line["isOffline"] is True
        assert line["hasProof"] is True
        assert "proofObjectKey" not in line

        # View URL allowed for finance/ops/assigned leader, 404 for unassigned leader.
        assert (
            await client.get(
                f"/api/admin/bookings/{booking_id}/payments/{payment_id}/proof-url",
                headers=other_leader_headers,
            )
        ).status_code == 404
        view = await client.get(
            f"/api/admin/bookings/{booking_id}/payments/{payment_id}/proof-url",
            headers=finance_headers,
        )
        assert view.status_code == 200
        assert key1 in view.json()["viewUrl"]

        # Replace proof is allowed and audited.
        replaced = await client.put(
            f"/api/admin/bookings/{booking_id}/payments/{payment_id}/proof",
            headers=ops_headers,
            json={"objectKey": key2},
        )
        assert replaced.status_code == 200
        assert (
            await db_session.scalar(
                select(AuditLog).where(
                    AuditLog.action == "payment.proof_replaced",
                    AuditLog.resource_id == payment_id,
                )
            )
            is not None
        )

        # Online (non-offline) payment rejects proof attachment with 409.
        online_payment = Payment(
            booking_id=uuid.UUID(booking_id),
            provider="razorpay",
            provider_order_id=f"order_{uuid.uuid4().hex}",
            amount_paise=50000,
            currency="INR",
            status="CAPTURED",
        )
        db_session.add(online_payment)
        await db_session.commit()
        online_res = await client.put(
            f"/api/admin/bookings/{booking_id}/payments/{online_payment.id}/proof",
            headers=ops_headers,
            json={"objectKey": key1},
        )
        assert online_res.status_code == 409
    finally:
        app.dependency_overrides.pop(get_s3_presigner, None)
        get_settings.cache_clear()
