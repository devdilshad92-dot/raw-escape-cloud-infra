"""Tests for block-based CMS content pages (HTML/XSS rejection, drafts, sitemap)."""

from datetime import UTC, datetime, timedelta

from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import create_access_token, hash_password
from app.models import AdminRole, AdminRoleSlug, AdminUser, Trip


async def _content_headers(db: AsyncSession) -> dict[str, str]:
    role = AdminRole(slug=AdminRoleSlug.CONTENT_MANAGER.value, name="Content Manager")
    db.add(role)
    await db.flush()
    user = AdminUser(
        email="pages@example.com",
        full_name="Pages Admin",
        password_hash=hash_password("TestPass123!"),
        role_id=role.id,
        is_active=True,
    )
    db.add(user)
    await db.commit()
    token, _ = create_access_token(str(user.id), role.slug, ["*"])
    return {"Authorization": f"Bearer {token}"}


async def test_content_pages_crud_drafts_and_sitemap(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    headers = await _content_headers(db_session)
    db_session.add(
        Trip(
            slug="noindex-trek",
            title="Noindex Trek",
            location_summary="Wayanad",
            duration_label="1D",
            base_price_inr=1500,
            cover_image_url="https://cdn.example.com/n.jpg",
            cover_image_alt="Noindex",
            is_published=True,
            seo_noindex=True,
        )
    )
    await db_session.commit()

    # Draft article is hidden publicly and absent from sitemap.
    create_resp = await client.post(
        "/api/admin/pages",
        json={
            "kind": "ARTICLE",
            "slug": "packing-guide",
            "title": "Monsoon Packing Guide",
            "excerpt": "Stay dry on Western Ghats trails.",
            "status": "DRAFT",
            "blocks": [
                {"type": "heading", "level": 2, "text": "Essentials"},
                {"type": "paragraph", "text": "Bring a rain shell for altitude < 2500m."},
                {"type": "list", "ordered": False, "items": ["Poncho", "Dry bag"]},
                {"type": "cta", "label": "Explore", "href": "/destinations"},
            ],
        },
        headers=headers,
    )
    assert create_resp.status_code == 201, create_resp.text
    page_id = create_resp.json()["id"]

    assert (await client.get("/api/public/pages/ARTICLE/packing-guide")).status_code == 404
    assert (await client.get("/api/public/articles")).json() == []
    assert "/journal/packing-guide" not in (await client.get("/sitemap.xml")).text

    # Publish it -> visible publicly and in sitemap; noindex trip stays out of sitemap.
    pub_resp = await client.patch(
        f"/api/admin/pages/{page_id}",
        json={"status": "PUBLISHED"},
        headers=headers,
    )
    assert pub_resp.status_code == 200
    assert (await client.get("/api/public/pages/ARTICLE/packing-guide")).status_code == 200
    assert [a["slug"] for a in (await client.get("/api/public/articles")).json()] == [
        "packing-guide"
    ]
    sitemap = (await client.get("/sitemap.xml")).text
    assert "/journal/packing-guide" in sitemap
    assert "/destinations/noindex-trek" not in sitemap

    # Future publish_at hides page publicly.
    future = (datetime.now(UTC) + timedelta(days=3)).isoformat()
    await client.patch(
        f"/api/admin/pages/{page_id}",
        json={"publishAt": future},
        headers=headers,
    )
    assert (await client.get("/api/public/pages/ARTICLE/packing-guide")).status_code == 404


async def test_content_pages_refuse_script_and_javascript_links(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    headers = await _content_headers(db_session)

    script_resp = await client.post(
        "/api/admin/pages",
        json={
            "kind": "LANDING",
            "slug": "bad-script",
            "title": "Bad Page",
            "blocks": [{"type": "paragraph", "text": "<script>alert(1)</script>"}],
        },
        headers=headers,
    )
    assert script_resp.status_code == 422

    js_link_resp = await client.post(
        "/api/admin/pages",
        json={
            "kind": "LANDING",
            "slug": "bad-link",
            "title": "Bad Link",
            "blocks": [{"type": "cta", "label": "Click", "href": "javascript:alert(1)"}],
        },
        headers=headers,
    )
    assert js_link_resp.status_code == 422

    ext_img_resp = await client.post(
        "/api/admin/pages",
        json={
            "kind": "LANDING",
            "slug": "bad-img",
            "title": "Bad Image",
            "blocks": [{"type": "image", "url": "http://evil.com/x.png", "alt": "x"}],
        },
        headers=headers,
    )
    assert ext_img_resp.status_code == 422
