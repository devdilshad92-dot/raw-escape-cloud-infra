"""Tests for redirects: validation, chain/loop prevention, slug change auto-redirect, resolve."""

from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import create_access_token, hash_password
from app.models import (
    AdminRole,
    AdminRoleSlug,
    AdminUser,
    ContentPage,
    EnquiryLead,
    Trip,
)


async def _content_headers(db: AsyncSession) -> dict[str, str]:
    role = AdminRole(slug=AdminRoleSlug.CONTENT_MANAGER.value, name="Content Manager")
    db.add(role)
    await db.flush()
    user = AdminUser(
        email="redir@example.com",
        full_name="Redir Admin",
        password_hash=hash_password("TestPass123!"),
        role_id=role.id,
        is_active=True,
    )
    db.add(user)
    await db.commit()
    token, _ = create_access_token(str(user.id), role.slug, ["*"])
    return {"Authorization": f"Bearer {token}"}


async def test_redirect_validation_and_chain_loop_prevention(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    headers = await _content_headers(db_session)

    # Reject external target, reserved prefixes, and self-loop.
    assert (
        await client.post(
            "/api/admin/redirects",
            json={"fromPath": "/old", "toPath": "https://evil.com"},
            headers=headers,
        )
    ).status_code == 422
    assert (
        await client.post(
            "/api/admin/redirects",
            json={"fromPath": "/admin/foo", "toPath": "/destinations"},
            headers=headers,
        )
    ).status_code == 422
    assert (
        await client.post(
            "/api/admin/redirects",
            json={"fromPath": "/api/foo", "toPath": "/destinations"},
            headers=headers,
        )
    ).status_code == 422
    assert (
        await client.post(
            "/api/admin/redirects",
            json={"fromPath": "/same", "toPath": "/same"},
            headers=headers,
        )
    ).status_code == 422

    # Create valid /a -> /b
    ok = await client.post(
        "/api/admin/redirects",
        json={"fromPath": "/a/", "toPath": "/b"},
        headers=headers,
    )
    assert ok.status_code == 201, ok.text
    assert ok.json()["fromPath"] == "/a"

    # Resolve publicly
    resolved = await client.get("/api/public/redirects/resolve?path=/a/")
    assert resolved.status_code == 200
    assert resolved.json() == {"fromPath": "/a", "toPath": "/b", "permanent": True}

    # Chain /b -> /c and reverse loop /b -> /a are refused.
    assert (
        await client.post(
            "/api/admin/redirects",
            json={"fromPath": "/b", "toPath": "/c"},
            headers=headers,
        )
    ).status_code == 409
    assert (
        await client.post(
            "/api/admin/redirects",
            json={"fromPath": "/x", "toPath": "/a"},
            headers=headers,
        )
    ).status_code == 409


async def test_trip_slug_change_creates_redirect_and_collapses_chain(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    headers = await _content_headers(db_session)
    trip = Trip(
        slug="old-trek",
        title="Old Trek",
        location_summary="Kerala",
        duration_label="2D",
        base_price_inr=2000,
        cover_image_url="https://cdn.example.com/t.jpg",
        cover_image_alt="Trek",
        is_published=True,
    )
    db_session.add(trip)
    await db_session.commit()

    r1 = await client.patch(
        f"/api/admin/trips/{trip.id}", json={"slug": "mid-trek"}, headers=headers
    )
    assert r1.status_code == 200
    assert (
        await client.get("/api/public/redirects/resolve?path=/destinations/old-trek")
    ).json()["toPath"] == "/destinations/mid-trek"

    r2 = await client.patch(
        f"/api/admin/trips/{trip.id}", json={"slug": "new-trek"}, headers=headers
    )
    assert r2.status_code == 200
    # Chain collapsed: old-trek points directly to new-trek.
    assert (
        await client.get("/api/public/redirects/resolve?path=/destinations/old-trek")
    ).json()["toPath"] == "/destinations/new-trek"
    assert (
        await client.get("/api/public/redirects/resolve?path=/destinations/mid-trek")
    ).json()["toPath"] == "/destinations/new-trek"


async def test_renaming_a_trip_updates_leads_and_page_cards(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    headers = await _content_headers(db_session)
    trip = Trip(
        slug="old-trek",
        title="Trek",
        location_summary="Kerala",
        duration_label="2D",
        base_price_inr=2000,
        cover_image_url="https://cdn.example.com/t.jpg",
        cover_image_alt="Trek",
        is_published=True,
    )
    lead = EnquiryLead(
        full_name="Asha",
        phone="+919845300001",
        source_channel="WHATSAPP",
        lead_score="WARM",
        interested_trip_slug="old-trek",
    )
    page = ContentPage(
        kind="ARTICLE",
        slug="first-post",
        title="First post",
        blocks=[{"type": "trip_cards", "heading": None, "tripSlugs": ["old-trek", "other"]}],
        status="PUBLISHED",
    )
    db_session.add_all([trip, lead, page])
    await db_session.commit()
    res = await client.patch(
        f"/api/admin/trips/{trip.id}", json={"slug": "new-trek"}, headers=headers
    )
    assert res.status_code == 200, res.text
    await db_session.refresh(lead)
    await db_session.refresh(page)
    assert lead.interested_trip_slug == "new-trek"
    assert page.blocks[0]["tripSlugs"] == ["new-trek", "other"]

    # Renaming a published page keeps its old link working too.
    res = await client.patch(
        f"/api/admin/pages/{page.id}", json={"slug": "better-post"}, headers=headers
    )
    assert res.status_code == 200, res.text
    resolved = await client.get("/api/public/redirects/resolve?path=/journal/first-post")
    assert resolved.json()["toPath"] == "/journal/better-post"


async def test_publish_times_need_a_time_zone(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    headers = await _content_headers(db_session)
    trip = Trip(
        slug="trek",
        title="Trek",
        location_summary="Kerala",
        duration_label="2D",
        base_price_inr=2000,
        cover_image_url="https://cdn.example.com/t.jpg",
        cover_image_alt="Trek",
    )
    db_session.add(trip)
    await db_session.commit()
    res = await client.patch(
        f"/api/admin/trips/{trip.id}",
        json={"publishAt": "2027-01-01T10:00:00", "unpublishAt": "2027-01-02T10:00:00Z"},
        headers=headers,
    )
    assert res.status_code == 422
