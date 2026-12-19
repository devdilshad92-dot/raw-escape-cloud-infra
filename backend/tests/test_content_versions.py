"""Tests for CMS version history (snapshots, secret stripping, pruning, and restore)."""

import pytest
from httpx import AsyncClient
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import create_access_token, hash_password
from app.models import (
    AdminRole,
    AdminRoleSlug,
    AdminUser,
    Category,
    ContentVersion,
    SiteSettings,
    Trip,
)


async def _seed_content_admin(db: AsyncSession) -> dict[str, str]:
    role = AdminRole(slug=AdminRoleSlug.CONTENT_MANAGER.value, name="Content Manager")
    db.add(role)
    await db.flush()
    user = AdminUser(
        email="content@example.com",
        full_name="Content Tester",
        password_hash=hash_password("TestPass123!"),
        role_id=role.id,
        is_active=True,
    )
    db.add(user)
    await db.commit()
    token, _ = create_access_token(str(user.id), role.slug, ["*"])
    return {"Authorization": f"Bearer {token}"}


def _settings_payload(**overrides) -> dict:
    base = {
        "siteTitle": "Raw Escape",
        "tagline": "Original Tagline",
        "footerSummary": "Summary",
        "socialLinks": [],
        "sectionsConfig": [],
        "socialWebhookSecret": "super-secret-webhook-token-123456",
        "enableGoogleSheetsSync": True,
        "googleSheetsWebhookUrl": "https://script.google.com/macros/s/abc123/exec",
    }
    base.update(overrides)
    return base


async def test_settings_version_history_strips_secrets_and_restores(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    headers = await _seed_content_admin(db_session)
    settings = SiteSettings(
        site_title="Raw Escape",
        tagline="Initial Tagline",
        footer_summary="Summary",
        social_webhook_secret="my-very-secret-value-at-least-24",
        enable_google_sheets_sync=True,
        google_sheets_webhook_url="https://script.google.com/macros/s/abc123/exec",
    )
    db_session.add(settings)
    await db_session.commit()

    # First update saves the previous state ("Initial Tagline") without secrets.
    resp = await client.put(
        "/api/admin/settings",
        json=_settings_payload(tagline="Updated Tagline", socialWebhookSecret=None),
        headers=headers,
    )
    assert resp.status_code == 200, resp.text

    versions_resp = await client.get(
        "/api/admin/versions?resourceType=SETTINGS", headers=headers
    )
    assert versions_resp.status_code == 200
    versions = versions_resp.json()
    assert len(versions) == 1
    vid = versions[0]["id"]

    detail_resp = await client.get(f"/api/admin/versions/{vid}", headers=headers)
    assert detail_resp.status_code == 200
    snapshot = detail_resp.json()["snapshot"]
    assert snapshot["tagline"] == "Initial Tagline"
    assert "social_webhook_secret" not in snapshot
    assert "google_sheets_webhook_url" not in snapshot

    # Restore brings back "Initial Tagline" while preserving the secret & webhook URL.
    restore_resp = await client.post(
        f"/api/admin/versions/{vid}/restore", headers=headers
    )
    assert restore_resp.status_code == 200, restore_resp.text

    await db_session.refresh(settings)
    assert settings.tagline == "Initial Tagline"
    assert settings.social_webhook_secret == "my-very-secret-value-at-least-24"
    assert settings.google_sheets_webhook_url == "https://script.google.com/macros/s/abc123/exec"


async def test_trip_version_restore_excludes_price_and_prunes_to_30(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    headers = await _seed_content_admin(db_session)
    trip = Trip(
        slug="netravathi",
        title="Netravathi Peak",
        location_summary="Kudremukh",
        duration_label="2D/1N",
        difficulty="Moderate",
        base_price_inr=3999,
        cover_image_url="https://cdn.example.com/net.jpg",
        cover_image_alt="Netravathi",
        is_published=True,
    )
    db_session.add(trip)
    await db_session.commit()

    # Make 32 updates -> only 30 versions kept.
    for i in range(32):
        r = await client.patch(
            f"/api/admin/trips/{trip.id}",
            json={"title": f"Netravathi v{i}"},
            headers=headers,
        )
        assert r.status_code == 200, r.text

    count = await db_session.scalar(
        select(func.count(ContentVersion.id)).where(
            ContentVersion.resource_type == "TRIP",
            ContentVersion.resource_id == str(trip.id),
        )
    )
    assert count == 30

    # Change price now, then restore an older version -> price MUST remain unchanged.
    r = await client.patch(
        f"/api/admin/trips/{trip.id}",
        json={"basePriceInr": 4999, "title": "Price Changed Title"},
        headers=headers,
    )
    assert r.status_code == 200
    versions = (
        await client.get(
            f"/api/admin/versions?resourceType=TRIP&resourceId={trip.id}",
            headers=headers,
        )
    ).json()
    older = versions[1]
    detail = (
        await client.get(f"/api/admin/versions/{older['id']}", headers=headers)
    ).json()
    assert "base_price_inr" not in detail["snapshot"]

    restore = await client.post(
        f"/api/admin/versions/{older['id']}/restore", headers=headers
    )
    assert restore.status_code == 200, restore.text
    await db_session.refresh(trip)
    assert trip.base_price_inr == 4999
    assert trip.title == detail["snapshot"]["title"]


@pytest.mark.asyncio
async def test_versions_require_content_or_super_role(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    role = AdminRole(slug=AdminRoleSlug.FINANCE_MANAGER.value, name="Finance Manager")
    db_session.add(role)
    await db_session.flush()
    user = AdminUser(
        email="fin@example.com",
        full_name="Finance",
        password_hash=hash_password("TestPass123!"),
        role_id=role.id,
        is_active=True,
    )
    db_session.add(user)
    await db_session.commit()
    token, _ = create_access_token(str(user.id), role.slug, ["*"])
    resp = await client.get(
        "/api/admin/versions", headers={"Authorization": f"Bearer {token}"}
    )
    assert resp.status_code == 403


async def test_trip_restore_keeps_prices_address_and_visibility(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    headers = await _seed_content_admin(db_session)
    old, new = Category(slug="peaks", label="Peaks"), Category(slug="camps", label="Camps")
    trip = Trip(
        slug="netravathi",
        title="First title",
        location_summary="Kudremukh",
        duration_label="2D/1N",
        base_price_inr=3999,
        cover_image_url="https://cdn.example.com/net.jpg",
        cover_image_alt="Netravathi",
        packages=[{"id": "p1", "name": "Base", "price_inr": 3999}],
        categories=[old],
        is_published=True,
    )
    db_session.add_all([trip, new])
    await db_session.commit()
    url, old_category = f"/api/admin/trips/{trip.id}", str(old.id)
    changed = await client.patch(
        url,
        json={
            "title": "Second title",
            "slug": "netravathi-peak",
            "isPublished": False,
            "packages": [{"id": "p1", "name": "Base", "priceInr": 4500}],
            "categoryIds": [str(new.id)],
        },
        headers=headers,
    )
    assert changed.status_code == 200, changed.text
    # Saving again without a change adds no duplicate entry beyond the new state.
    for _ in range(3):
        await client.patch(url, json={"title": "Second title"}, headers=headers)
    versions = (await client.get("/api/admin/versions", headers=headers)).json()
    assert len(versions) == 2
    assert versions[0]["createdByName"] == "Content Tester"

    first = versions[-1]["id"]
    detail = (await client.get(f"/api/admin/versions/{first}", headers=headers)).json()
    assert detail["changedFields"] == ["categoryIds", "title"]
    restored = await client.post(f"/api/admin/versions/{first}/restore", headers=headers)
    assert restored.status_code == 200, restored.text
    body = (await client.get("/api/admin/trips", headers=headers)).json()[0]
    assert body["title"] == "First title"
    assert body["categoryIds"] == [old_category]
    assert body["slug"] == "netravathi-peak"
    assert body["isPublished"] is False
    assert body["packages"][0]["priceInr"] == 4500


async def test_settings_restore_keeps_the_current_referral_discount(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    headers = await _seed_content_admin(db_session)
    settings = SiteSettings(site_title="Old name", referral_discount_inr=100)
    db_session.add(settings)
    await db_session.commit()
    payload = _settings_payload(siteTitle="New name", referralDiscountInr=250)
    saved = await client.put("/api/admin/settings", json=payload, headers=headers)
    assert saved.status_code == 200, saved.text
    version = (await client.get("/api/admin/versions", headers=headers)).json()[0]["id"]
    detail = (await client.get(f"/api/admin/versions/{version}", headers=headers)).json()
    assert "siteTitle" in detail["changedFields"]
    # The discount stays as it is today, so it is not announced as a change.
    assert "referralDiscountInr" not in detail["changedFields"]
    restored = await client.post(f"/api/admin/versions/{version}/restore", headers=headers)
    assert restored.status_code == 200, restored.text
    await db_session.refresh(settings)
    assert (settings.site_title, settings.referral_discount_inr) == ("Old name", 250)
