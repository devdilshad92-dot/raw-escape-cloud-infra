import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import create_access_token, hash_password
from app.models import AdminRoleSlug, AdminUser, AuditLog, SiteSettings
from app.services.admin_auth import ensure_default_roles

GALLERY_URL = "/api/admin/social-gallery"


async def _auth_headers(db: AsyncSession, *, role_slug: AdminRoleSlug) -> dict[str, str]:
    roles = await ensure_default_roles(db)
    role = roles[role_slug.value]
    user = AdminUser(
        email=f"{role_slug.value}@rawescape.in",
        full_name=role.name,
        password_hash=hash_password("AdminPass123!"),
        role_id=role.id,
    )
    db.add(user)
    await db.commit()
    token, _ = create_access_token(
        subject=str(user.id),
        role=role.slug,
        permissions=list(role.permissions or []),
    )
    return {"Authorization": f"Bearer {token}"}


def _photo(**overrides: object) -> dict[str, object]:
    payload: dict[str, object] = {
        "imageUrl": "https://media.rawescape.in/social/ridge.jpg",
        "imageAlt": "Trekkers on the Netravathi ridge",
        "caption": "Netravathi #38",
        "postUrl": "https://instagram.com/p/abc123",
        "displayOrder": 1,
    }
    payload.update(overrides)
    return payload


@pytest.mark.asyncio
async def test_public_social_gallery_is_empty_without_photos(client: AsyncClient) -> None:
    response = await client.get("/api/public/social-gallery")

    assert response.status_code == 200
    assert response.json() == []


@pytest.mark.asyncio
async def test_admin_social_gallery_requires_content_role(
    client: AsyncClient,
    db_session: AsyncSession,
) -> None:
    assert (await client.get(GALLERY_URL)).status_code == 401
    assert (await client.post(GALLERY_URL, json=_photo())).status_code == 401

    for role in (AdminRoleSlug.OPERATIONS_MANAGER, AdminRoleSlug.FINANCE_MANAGER):
        headers = await _auth_headers(db_session, role_slug=role)
        assert (await client.get(GALLERY_URL, headers=headers)).status_code == 403
        denied = await client.post(GALLERY_URL, headers=headers, json=_photo())
        assert denied.status_code == 403
        assert denied.json()["error"]["code"] == "forbidden"

    for role in (AdminRoleSlug.CONTENT_MANAGER, AdminRoleSlug.SUPER_ADMIN):
        headers = await _auth_headers(db_session, role_slug=role)
        assert (await client.get(GALLERY_URL, headers=headers)).status_code == 200
        created = await client.post(GALLERY_URL, headers=headers, json=_photo())
        assert created.status_code == 201


@pytest.mark.asyncio
async def test_social_gallery_crud_updates_public_and_landing_payloads(
    client: AsyncClient,
    db_session: AsyncSession,
) -> None:
    db_session.add(
        SiteSettings(
            site_title="Raw Escape",
            social_gallery={
                "heading": "Moments from Raw Escape",
                "subtitle": "Trail dispatches",
                "ctaLabel": "Follow",
                "ctaUrl": "https://instagram.com/rawescape.in",
                # Legacy JSON photos must not leak into the response.
                "moments": [
                    {
                        "id": "legacy",
                        "caption": "Legacy",
                        "imageUrl": "https://example.com/legacy.jpg",
                        "imageAlt": "Legacy",
                        "postUrl": "https://instagram.com/p/legacy",
                    }
                ],
            },
        )
    )
    await db_session.commit()
    headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.CONTENT_MANAGER)

    second = await client.post(
        GALLERY_URL, headers=headers, json=_photo(caption="Kedarkantha", displayOrder=2)
    )
    first = await client.post(
        GALLERY_URL, headers=headers, json=_photo(caption="Netravathi", displayOrder=1)
    )
    hidden = await client.post(
        GALLERY_URL,
        headers=headers,
        json=_photo(caption="Draft", displayOrder=0, isActive=False),
    )
    assert {second.status_code, first.status_code, hidden.status_code} == {201}
    created = first.json()
    assert created["caption"] == "Netravathi"
    assert created["isActive"] is True

    admin_list = await client.get(GALLERY_URL, headers=headers)
    assert [item["caption"] for item in admin_list.json()] == [
        "Draft",
        "Netravathi",
        "Kedarkantha",
    ]

    public = await client.get("/api/public/social-gallery")
    assert [item["caption"] for item in public.json()] == ["Netravathi", "Kedarkantha"]
    assert set(public.json()[0]) == {"id", "caption", "imageUrl", "imageAlt", "postUrl"}

    patched = await client.patch(
        f"{GALLERY_URL}/{second.json()['id']}",
        headers=headers,
        json={"displayOrder": 0, "caption": "Kedarkantha Summit"},
    )
    assert patched.status_code == 200
    assert patched.json()["caption"] == "Kedarkantha Summit"

    deleted = await client.delete(f"{GALLERY_URL}/{created['id']}", headers=headers)
    assert deleted.status_code == 204

    landing = await client.get("/api/public/landing")
    assert landing.status_code == 200
    gallery = landing.json()["socialGallery"]
    assert gallery["heading"] == "Moments from Raw Escape"
    assert [moment["caption"] for moment in gallery["moments"]] == ["Kedarkantha Summit"]

    actions = (
        (await db_session.execute(select(AuditLog.action).order_by(AuditLog.created_at)))
        .scalars()
        .all()
    )
    assert actions.count("social_gallery_item.created") == 3
    assert "social_gallery_item.updated" in actions
    assert "social_gallery_item.deleted" in actions


@pytest.mark.asyncio
async def test_social_gallery_rejects_unsafe_or_invalid_input(
    client: AsyncClient,
    db_session: AsyncSession,
) -> None:
    headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.CONTENT_MANAGER)

    for bad in (
        _photo(imageUrl="javascript:alert(1)"),
        _photo(postUrl="http://instagram.com/p/insecure"),
        _photo(imageAlt=""),
        _photo(displayOrder=-1),
    ):
        response = await client.post(GALLERY_URL, headers=headers, json=bad)
        assert response.status_code == 422
        assert response.json()["error"]["code"] == "validation_error"

    item = (await client.post(GALLERY_URL, headers=headers, json=_photo())).json()
    null_patch = await client.patch(
        f"{GALLERY_URL}/{item['id']}", headers=headers, json={"imageUrl": None}
    )
    assert null_patch.status_code == 422

    missing_id = "00000000-0000-0000-0000-000000000000"
    missing_patch = await client.patch(
        f"{GALLERY_URL}/{missing_id}", headers=headers, json={"caption": "x"}
    )
    assert missing_patch.status_code == 404
    assert missing_patch.json()["error"]["code"] == "not_found"
    assert (await client.delete(f"{GALLERY_URL}/{missing_id}", headers=headers)).status_code == 404


@pytest.mark.asyncio
async def test_admin_settings_store_gallery_header_without_moments(
    client: AsyncClient,
    db_session: AsyncSession,
) -> None:
    headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.CONTENT_MANAGER)

    response = await client.put(
        "/api/admin/settings",
        headers=headers,
        json={
            "siteTitle": "Raw Escape",
            "socialGallery": {
                "heading": "Moments",
                "subtitle": "Dispatches",
                "ctaLabel": "Follow",
                "ctaUrl": "https://instagram.com/rawescape.in",
                "moments": [{"id": "ignored"}],
            },
        },
    )

    assert response.status_code == 200
    assert response.json()["socialGallery"] == {
        "heading": "Moments",
        "subtitle": "Dispatches",
        "ctaLabel": "Follow",
        "ctaUrl": "https://instagram.com/rawescape.in",
    }
    stored = await db_session.scalar(select(SiteSettings))
    assert stored is not None
    assert "moments" not in (stored.social_gallery or {})
