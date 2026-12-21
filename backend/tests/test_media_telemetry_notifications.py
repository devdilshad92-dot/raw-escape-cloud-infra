from datetime import date, timedelta

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.security import create_access_token, hash_password
from app.integrations.s3.client import get_s3_presigner
from app.integrations.whatsapp.client import WhatsAppCloudNotificationService
from app.main import app
from app.models import AdminRoleSlug, AdminUser, AuditLog, Batch, Booking, BookingStatus, Trip
from app.services.admin_auth import ensure_default_roles


class FakeS3Presigner:
    """In-memory S3 presigner stub recording issued keys and parameters."""

    def __init__(self) -> None:
        self.calls: list[dict[str, object]] = []

    def generate_presigned_put_url(
        self,
        *,
        bucket: str,
        object_key: str,
        content_type: str,
        content_length: int,
        expires_in: int,
    ) -> str:
        self.calls.append(
            {
                "bucket": bucket,
                "object_key": object_key,
                "content_type": content_type,
                "content_length": content_length,
                "expires_in": expires_in,
            }
        )
        return f"https://{bucket}.s3.ap-south-1.amazonaws.com/{object_key}?X-Amz-Signature=stub"


@pytest.fixture
def s3_buckets(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("S3_PUBLIC_BUCKET", "raw-escape-public-test")
    monkeypatch.setenv("S3_PRIVATE_BUCKET", "raw-escape-private-test")
    monkeypatch.setenv("S3_PUBLIC_CDN_BASE_URL", "https://cdn.rawescape.in")
    get_settings.cache_clear()
    yield
    get_settings.cache_clear()


async def _token_for_role(
    db: AsyncSession,
    *,
    email: str,
    role_slug: AdminRoleSlug,
    can_view_devops: bool = False,
) -> tuple[AdminUser, str]:
    roles = await ensure_default_roles(db)
    role = roles[role_slug.value]
    user = AdminUser(
        email=email,
        full_name=role.name,
        password_hash=hash_password("AdminPass123!"),
        role_id=role.id,
        can_view_devops=can_view_devops,
    )
    db.add(user)
    await db.commit()
    token, _ = create_access_token(
        subject=str(user.id),
        role=role.slug,
        permissions=list(role.permissions or []),
    )
    return user, token


@pytest.mark.asyncio
async def test_s3_presigned_upload_authorization_and_validation(
    client: AsyncClient,
    db_session: AsyncSession,
    s3_buckets: None,
) -> None:
    _ = s3_buckets
    presigner = FakeS3Presigner()
    app.dependency_overrides[get_s3_presigner] = lambda: presigner

    assert (
        await client.post(
            "/api/admin/upload-url",
            json={
                "category": "trip_cover",
                "filename": "cover.jpg",
                "contentType": "image/jpeg",
                "fileSize": 2048,
            },
        )
    ).status_code == 401

    content_user, content_token = await _token_for_role(
        db_session, email="content@rawescape.in", role_slug=AdminRoleSlug.CONTENT_MANAGER
    )
    _, finance_token = await _token_for_role(
        db_session, email="finance@rawescape.in", role_slug=AdminRoleSlug.FINANCE_MANAGER
    )

    # Cross-role checks
    assert (
        await client.post(
            "/api/admin/upload-url",
            headers={"Authorization": f"Bearer {content_token}"},
            json={
                "category": "expense_receipt",
                "filename": "bill.pdf",
                "contentType": "application/pdf",
                "fileSize": 2048,
            },
        )
    ).status_code == 403

    assert (
        await client.post(
            "/api/admin/upload-url",
            headers={"Authorization": f"Bearer {finance_token}"},
            json={
                "category": "trip_cover",
                "filename": "cover.jpg",
                "contentType": "image/jpeg",
                "fileSize": 2048,
            },
        )
    ).status_code == 403

    # Content Manager uploads public media; server generates UUID key (ignores traversal)
    pub_res = await client.post(
        "/api/admin/upload-url",
        headers={"Authorization": f"Bearer {content_token}"},
        json={
            "category": "trip_cover",
            "filename": "../../etc/passwd",
            "contentType": "image/jpeg",
            "fileSize": 10240,
        },
    )
    assert pub_res.status_code == 200
    pub_body = pub_res.json()
    assert pub_body["visibility"] == "public"
    assert pub_body["objectKey"].startswith("public/trip_cover/")
    assert pub_body["objectKey"].endswith(".jpg")
    assert "passwd" not in pub_body["objectKey"]
    assert pub_body["publicUrl"].startswith("https://cdn.rawescape.in/public/trip_cover/")

    # Finance Manager uploads private receipt -> publicUrl must be None
    priv_res = await client.post(
        "/api/admin/upload-url",
        headers={"Authorization": f"Bearer {finance_token}"},
        json={
            "category": "expense_receipt",
            "filename": "bus-receipt.pdf",
            "contentType": "application/pdf",
            "fileSize": 4096,
        },
    )
    assert priv_res.status_code == 200
    priv_body = priv_res.json()
    assert priv_body["visibility"] == "private"
    assert priv_body["objectKey"].startswith("private/expense_receipt/")
    assert priv_body["publicUrl"] is None

    # Disallowed MIME & oversized rejections
    bad_mime = await client.post(
        "/api/admin/upload-url",
        headers={"Authorization": f"Bearer {content_token}"},
        json={
            "category": "trip_cover",
            "filename": "doc.pdf",
            "contentType": "application/pdf",
            "fileSize": 1024,
        },
    )
    assert bad_mime.status_code == 400

    too_big = await client.post(
        "/api/admin/upload-url",
        headers={"Authorization": f"Bearer {content_token}"},
        json={
            "category": "trip_cover",
            "filename": "huge.png",
            "contentType": "image/png",
            "fileSize": 25 * 1024 * 1024,
        },
    )
    assert too_big.status_code == 413

    audit = await db_session.scalar(
        select(AuditLog).where(
            AuditLog.actor_admin_id == content_user.id,
            AuditLog.action == "media.upload_url_issued",
        )
    )
    assert audit is not None


@pytest.mark.asyncio
async def test_restricted_devops_telemetry_rbac_and_fields(
    client: AsyncClient,
    db_session: AsyncSession,
    s3_buckets: None,
) -> None:
    _ = s3_buckets
    assert (await client.get("/api/system/telemetry")).status_code == 401

    _, content_token = await _token_for_role(
        db_session, email="cnt@rawescape.in", role_slug=AdminRoleSlug.CONTENT_MANAGER
    )
    _, ops_token = await _token_for_role(
        db_session, email="ops@rawescape.in", role_slug=AdminRoleSlug.OPERATIONS_MANAGER
    )
    # A plain Super Admin without the DevOps flag must also be refused.
    _, super_token = await _token_for_role(
        db_session, email="sup@rawescape.in", role_slug=AdminRoleSlug.SUPER_ADMIN
    )
    # Only an account with can_view_devops (the hidden platform admin) may read telemetry.
    _, devops_token = await _token_for_role(
        db_session,
        email="owner@rawescape.in",
        role_slug=AdminRoleSlug.SUPER_ADMIN,
        can_view_devops=True,
    )

    for token in (content_token, ops_token, super_token):
        assert (
            await client.get(
                "/api/system/telemetry",
                headers={"Authorization": f"Bearer {token}"},
            )
        ).status_code == 403

    res = await client.get(
        "/api/system/telemetry",
        headers={"Authorization": f"Bearer {devops_token}"},
    )
    assert res.status_code == 200
    body = res.json()
    assert body["databaseStatus"] == "connected"
    assert isinstance(body["dbLatencyMs"], float)
    assert body["s3PublicConfigured"] is True
    assert body["s3PrivateConfigured"] is True
    assert "databaseUrl" not in body
    assert "jwtSecretKey" not in body


@pytest.mark.asyncio
async def test_whatsapp_notification_respects_confirmation_and_opt_in(
    db_session: AsyncSession,
) -> None:
    trip = Trip(
        slug="netravathi-notif",
        title="Netravathi Peak Trek",
        location_summary="Chikmagalur",
        duration_label="2D/1N",
        difficulty="Moderate",
        base_price_inr=2599,
        cover_image_url="https://example.com/n.jpg",
        cover_image_alt="Netravathi",
    )
    batch = Batch(
        trip=trip,
        batch_code="Batch #38",
        start_date=date.today() + timedelta(days=5),
        end_date=date.today() + timedelta(days=6),
        price_inr=2599,
        total_seats=20,
    )
    db_session.add_all([trip, batch])
    await db_session.flush()

    reserved_booking = Booking(
        public_reference="RE-NOTIF1",
        batch_id=batch.id,
        status=BookingStatus.RESERVED.value,
        seat_count=1,
        unit_price_inr=2599,
        total_amount_inr=2599,
        lead_name="User",
        lead_email="u@example.com",
        lead_phone="+919845000001",
        whatsapp_opt_in=True,
    )
    confirmed_no_optin = Booking(
        public_reference="RE-NOTIF2",
        batch_id=batch.id,
        status=BookingStatus.CONFIRMED.value,
        seat_count=1,
        unit_price_inr=2599,
        total_amount_inr=2599,
        lead_name="User 2",
        lead_email="u2@example.com",
        lead_phone="+919845000002",
        whatsapp_opt_in=False,
    )
    confirmed_optin = Booking(
        public_reference="RE-NOTIF3",
        batch_id=batch.id,
        status=BookingStatus.CONFIRMED.value,
        seat_count=1,
        unit_price_inr=2599,
        total_amount_inr=2599,
        lead_name="User 3",
        lead_email="u3@example.com",
        lead_phone="+919845000003",
        whatsapp_opt_in=True,
    )

    service = WhatsAppCloudNotificationService(phone_number_id="", access_token="")
    r1 = await service.send_booking_confirmation(reserved_booking)
    assert r1.sent is False
    assert r1.skipped_reason == "booking_status_reserved"

    r2 = await service.send_booking_confirmation(confirmed_no_optin)
    assert r2.sent is False
    assert r2.skipped_reason == "whatsapp_opt_in_false"

    r3 = await service.send_booking_confirmation(confirmed_optin)
    assert r3.sent is False
    assert r3.skipped_reason == "whatsapp_unconfigured"

