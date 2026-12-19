"""Tests for media library (public uploads, usage checks, safe delete on storage failure)."""

from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import create_access_token, hash_password
from app.main import app
from app.models import AdminRole, AdminRoleSlug, AdminUser, MediaAsset, SiteSettings, Trip
from app.services.media_storage import get_media_storage


class FakeMediaStorage:
    def __init__(self, *, fail_delete: bool = False) -> None:
        self.deleted: list[str] = []
        self.fail_delete = fail_delete

    async def save(self, key: str, data: bytes, content_type: str) -> str:
        return f"https://cdn.example.com/{key}"

    async def delete(self, key: str) -> None:
        if self.fail_delete:
            raise RuntimeError("S3 outage")
        self.deleted.append(key)


async def _content_headers(db: AsyncSession) -> dict[str, str]:
    role = AdminRole(slug=AdminRoleSlug.CONTENT_MANAGER.value, name="Content Manager")
    db.add(role)
    await db.flush()
    user = AdminUser(
        email="media@example.com",
        full_name="Media Admin",
        password_hash=hash_password("TestPass123!"),
        role_id=role.id,
        is_active=True,
    )
    db.add(user)
    await db.commit()
    token, _ = create_access_token(str(user.id), role.slug, ["*"])
    return {"Authorization": f"Bearer {token}"}


async def test_media_library_edit_usage_and_block_delete_when_in_use(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    headers = await _content_headers(db_session)
    fake = FakeMediaStorage()
    app.dependency_overrides[get_media_storage] = lambda: fake

    asset = MediaAsset(
        object_key="public/carousel/abc.webp",
        url="https://cdn.example.com/public/carousel/abc.webp",
        content_type="image/webp",
        size=12345,
        width=1200,
        height=800,
        alt_text="Sunrise",
        tags=["hero"],
    )
    db_session.add(asset)
    db_session.add(
        Trip(
            slug="used-trip",
            title="Used Trip",
            location_summary="Kerala",
            duration_label="2D",
            base_price_inr=2000,
            cover_image_url=asset.url,
            cover_image_alt="Cover",
            is_published=True,
        )
    )
    await db_session.commit()

    listed = await client.get("/api/admin/media?tag=hero", headers=headers)
    assert listed.status_code == 200
    assert len(listed.json()) == 1

    updated = await client.patch(
        f"/api/admin/media/{asset.id}",
        json={"altText": "Golden Sunrise", "tags": ["Hero", "Western Ghats"]},
        headers=headers,
    )
    assert updated.status_code == 200
    assert updated.json()["tags"] == ["hero", "western ghats"]

    usage = await client.get(f"/api/admin/media/{asset.id}/usage", headers=headers)
    assert usage.status_code == 200
    assert len(usage.json()["usages"]) == 1
    assert usage.json()["usages"][0]["label"] == "Used Trip"

    # Cannot delete while referenced.
    blocked = await client.delete(f"/api/admin/media/{asset.id}", headers=headers)
    assert blocked.status_code == 409
    assert fake.deleted == []


async def test_media_delete_keeps_row_when_storage_delete_fails(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    headers = await _content_headers(db_session)
    failing = FakeMediaStorage(fail_delete=True)
    app.dependency_overrides[get_media_storage] = lambda: failing

    asset = MediaAsset(
        object_key="public/carousel/unused.webp",
        url="https://cdn.example.com/public/carousel/unused.webp",
        content_type="image/webp",
        size=1000,
        alt_text="Unused",
        tags=[],
    )
    db_session.add(asset)
    await db_session.commit()

    resp = await client.delete(f"/api/admin/media/{asset.id}", headers=headers)
    assert resp.status_code == 502
    assert await db_session.get(MediaAsset, asset.id) is not None

    # Now storage succeeds -> row removed.
    ok_storage = FakeMediaStorage(fail_delete=False)
    app.dependency_overrides[get_media_storage] = lambda: ok_storage
    ok_resp = await client.delete(f"/api/admin/media/{asset.id}", headers=headers)
    assert ok_resp.status_code == 204
    assert ok_storage.deleted == ["public/carousel/unused.webp"]
    assert await db_session.get(MediaAsset, asset.id) is None


async def test_usage_finds_relative_urls_in_any_field_and_presets_drop_quote_details(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    headers = await _content_headers(db_session)
    key = "public/carousel/nested.webp"
    asset = MediaAsset(
        object_key=key,
        url=f"https://cdn.example.com/{key}",
        content_type="image/webp",
        size=10,
        alt_text="",
        tags=[],
    )
    db_session.add_all(
        [asset, SiteSettings(site_title="Raw Escape", beginner_guide={"image": f"/media/{key}"})]
    )
    await db_session.commit()
    usage = await client.get(f"/api/admin/media/{asset.id}/usage", headers=headers)
    assert [u["field"] for u in usage.json()["usages"]] == ["beginnerGuide"]
    # "%" is searched as typed, not as a wildcard.
    found = await client.get("/api/admin/media", params={"search": "%"}, headers=headers)
    assert found.json() == []

    preset = await client.post(
        "/api/admin/brochure-presets",
        json={
            "name": "Dark",
            "config": {"preparedFor": "Asha", "customPriceInr": 999, "showHotels": False},
        },
        headers=headers,
    )
    assert preset.status_code == 201, preset.text
    config = preset.json()["config"]
    assert config["showHotels"] is False
    assert "preparedFor" not in config and "customPriceInr" not in config
