"""Traveller ID photo uploads for forest-permit treks: share-link auth and admin-only viewing."""

import uuid
from datetime import UTC, datetime, timedelta

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.clock import today_ist
from app.core.config import get_settings
from app.integrations.s3.client import get_s3_presigner
from app.main import app
from app.models import AdminRoleSlug, AdminUser, AuditLog, Batch, Booking, Traveler, Trip
from app.services.id_photos import delete_expired_id_photos
from tests.test_manifest_and_finance_pnl import _quick_offline_booking
from tests.test_offline_bookings_and_exports import _seed_trip_and_batch
from tests.test_promo_codes import _auth_headers


class FakePresigner:
    def __init__(self) -> None:
        self.put_keys: list[str] = []
        self.get_keys: list[str] = []
        self.deleted_prefixes: list[str] = []
        self.fail_for: str | None = None

    def delete_prefix(self, *, bucket: str, prefix: str) -> int:
        if self.fail_for and self.fail_for in prefix:
            raise RuntimeError("storage is down")
        self.deleted_prefixes.append(prefix)
        return 1

    def generate_presigned_put_url(
        self,
        *,
        bucket: str,
        object_key: str,
        content_type: str,
        content_length: int,
        expires_in: int,
    ) -> str:
        self.put_keys.append(object_key)
        return f"https://{bucket}.s3.test/{object_key}?X-Amz-Signature=put"

    def generate_presigned_get_url(self, *, bucket: str, object_key: str, expires_in: int) -> str:
        self.get_keys.append(object_key)
        return f"https://{bucket}.s3.test/{object_key}?X-Amz-Signature=get"


@pytest.fixture
def presigner(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setenv("S3_PRIVATE_BUCKET", "raw-escape-private-test")
    get_settings.cache_clear()
    fake = FakePresigner()
    app.dependency_overrides[get_s3_presigner] = lambda: fake
    yield fake
    app.dependency_overrides.pop(get_s3_presigner, None)
    get_settings.cache_clear()


async def _booking(
    client: AsyncClient, db: AsyncSession, *, requires_permit: bool
) -> tuple[dict, dict[str, str]]:
    trip, batch = await _seed_trip_and_batch(db, total_seats=10, price_inr=3000)
    trip.requires_permit = requires_permit
    await db.commit()
    ops = await _auth_headers(db, role_slug=AdminRoleSlug.OPERATIONS_MANAGER)
    return await _quick_offline_booking(client, ops, batch.id, seatCount=1), ops


@pytest.mark.asyncio
async def test_share_link_id_photo_upload_flow(
    client: AsyncClient, db_session: AsyncSession, presigner: FakePresigner
) -> None:
    booking, _ = await _booking(client, db_session, requires_permit=True)
    ref, token = booking["publicReference"], booking["passAccessToken"]
    traveler_id = booking["travelers"][0]["id"]
    base = f"/api/public/bookings/{ref}/travelers/{traveler_id}/id-photo"
    body = {"contentType": "image/jpeg", "fileSize": 300_000}

    # No token, a wrong token, or email alone never authorizes an upload.
    for suffix in ("", "?token=wrong", "?email=x@y.in"):
        resp = await client.post(f"{base}/upload-url{suffix}", json=body)
        assert resp.status_code == 404, resp.text

    # MIME and size are validated before any URL is issued.
    bad_mime = await client.post(
        f"{base}/upload-url?token={token}", json={**body, "contentType": "application/pdf"}
    )
    assert bad_mime.status_code == 422
    too_big = await client.post(
        f"{base}/upload-url?token={token}", json={**body, "fileSize": 5 * 1024 * 1024 + 1}
    )
    assert too_big.status_code == 413
    assert presigner.put_keys == []

    issued = await client.post(f"{base}/upload-url?token={token}", json=body)
    assert issued.status_code == 200, issued.text
    key = issued.json()["objectKey"]
    assert key.startswith(f"permits/bookings/{ref}/{traveler_id}/") and key.endswith(".jpg")

    # Keys outside the traveller's prefix are refused.
    other = key.replace(traveler_id, "00000000-0000-0000-0000-000000000000")
    for forged in (other, f"permits/bookings/{ref}/{traveler_id}/../../x.jpg"):
        resp = await client.put(f"{base}?token={token}", json={"objectKey": forged})
        assert resp.status_code == 422, resp.text

    saved = await client.put(f"{base}?token={token}", json={"objectKey": key})
    assert saved.status_code == 204, saved.text

    lookup = await client.get(f"/api/public/bookings/{ref}?token={token}")
    assert lookup.status_code == 200, lookup.text
    data = lookup.json()
    assert data["batch"]["requiresPermit"] is True
    assert data["travelers"][0]["idPhotoUploaded"] is True
    assert key not in lookup.text  # the private key is never returned to customers


@pytest.mark.asyncio
async def test_non_permit_trip_rejects_id_photo_upload(
    client: AsyncClient, db_session: AsyncSession, presigner: FakePresigner
) -> None:
    booking, _ = await _booking(client, db_session, requires_permit=False)
    ref, token = booking["publicReference"], booking["passAccessToken"]
    traveler_id = booking["travelers"][0]["id"]
    resp = await client.post(
        f"/api/public/bookings/{ref}/travelers/{traveler_id}/id-photo/upload-url?token={token}",
        json={"contentType": "image/png", "fileSize": 1000},
    )
    assert resp.status_code == 409, resp.text
    assert presigner.put_keys == []


@pytest.mark.asyncio
async def test_admin_id_photo_view_is_ops_only_and_audited(
    client: AsyncClient, db_session: AsyncSession, presigner: FakePresigner
) -> None:
    booking, ops = await _booking(client, db_session, requires_permit=True)
    traveler_id = booking["travelers"][0]["id"]
    url = f"/api/admin/bookings/{booking['id']}/travelers/{traveler_id}/id-photo-url"

    missing = await client.get(url, headers=ops)
    assert missing.status_code == 404

    traveler = await db_session.scalar(select(Traveler))
    assert traveler is not None
    key = f"permits/bookings/{booking['publicReference']}/{traveler_id}/{'a' * 32}.jpg"
    traveler.id_photo_object_key = key
    await db_session.commit()

    roster = await client.get("/api/admin/bookings", headers=ops)
    assert roster.json()[0]["travelers"][0]["idPhotoUploaded"] is True
    assert key not in roster.text

    assert (await client.get(url)).status_code == 401
    for role in (AdminRoleSlug.CONTENT_MANAGER, AdminRoleSlug.FINANCE_MANAGER):
        headers = await _auth_headers(db_session, role_slug=role)
        assert (await client.get(url, headers=headers)).status_code == 403

    resp = await client.get(url, headers=ops)
    assert resp.status_code == 200, resp.text
    assert "X-Amz-Signature=get" in resp.json()["viewUrl"]
    assert presigner.get_keys == [key]

    log = await db_session.scalar(
        select(AuditLog).where(AuditLog.action == "traveler.id_photo_viewed")
    )
    assert log is not None and log.resource_id == traveler_id
    assert key not in str(log.details)


@pytest.mark.asyncio
async def test_id_photos_are_deleted_30_days_after_the_trek(
    client: AsyncClient, db_session: AsyncSession, presigner: FakePresigner
) -> None:
    travelers, batches = [], []
    for days_ago in (31, 30, 40):
        booking, _ = await _booking(client, db_session, requires_permit=True)
        stored = await db_session.get(Booking, uuid.UUID(booking["id"]))
        assert stored is not None
        batch = await db_session.get(Batch, stored.batch_id)
        traveler = await db_session.get(Traveler, uuid.UUID(booking["travelers"][0]["id"]))
        assert batch is not None and traveler is not None
        trip = await db_session.get(Trip, batch.trip_id)
        assert trip is not None
        trip.slug = f"permit-trek-{days_ago}"
        for admin in await db_session.scalars(select(AdminUser)):
            admin.email = f"{admin.id}@rawescape.in"
        batch.start_date = today_ist() - timedelta(days=days_ago + 2)
        batch.end_date = today_ist() - timedelta(days=days_ago)
        traveler.id_photo_object_key = (
            f"permits/bookings/{booking['publicReference']}/{traveler.id}/{uuid.uuid4().hex}.jpg"
        )
        travelers.append(traveler)
        batches.append(batch)
    # Cancelled travellers are covered too; the third one's storage is failing.
    travelers[0].cancelled_at = datetime.now(UTC)
    await db_session.commit()
    ids = [t.id for t in travelers]
    prefix = travelers[0].id_photo_object_key.rsplit("/", 1)[0] + "/"
    presigner.fail_for = str(ids[2])

    assert await delete_expired_id_photos(db_session, presigner=presigner) == 1
    assert presigner.deleted_prefixes == [prefix]
    left = {
        t.id: t.id_photo_object_key
        for t in await db_session.scalars(
            select(Traveler).execution_options(populate_existing=True)
        )
    }
    assert left[ids[0]] is None
    assert left[ids[1]] and left[ids[2]]
    logs = list(
        await db_session.scalars(
            select(AuditLog).where(AuditLog.action == "traveler.id_photo_deleted")
        )
    )
    assert [log.resource_id for log in logs] == [str(ids[0])]

    # The failed one is tried again on the next run.
    presigner.fail_for = None
    assert await delete_expired_id_photos(db_session, presigner=presigner) == 1
    assert await delete_expired_id_photos(db_session, presigner=presigner) == 0
