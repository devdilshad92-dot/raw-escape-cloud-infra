import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import create_access_token, hash_password
from app.models import AdminRoleSlug, AdminUser, AuditLog, SiteSettings
from app.models.settings import with_default_sections
from app.services.admin_auth import ensure_default_roles

REVIEWS_URL = "/api/admin/reviews"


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


def _review(**overrides: object) -> dict[str, object]:
    payload: dict[str, object] = {
        "authorName": "Anjali R.",
        "tripTitle": "Netravathi Peak Trek",
        "rating": 5,
        "comment": "Well-paced climb and a patient trek leader.",
        "isVerified": True,
        "sortOrder": 1,
    }
    payload.update(overrides)
    return payload


@pytest.mark.asyncio
async def test_admin_reviews_require_content_role(
    client: AsyncClient,
    db_session: AsyncSession,
) -> None:
    assert (await client.get(REVIEWS_URL)).status_code == 401
    assert (await client.post(REVIEWS_URL, json=_review())).status_code == 401

    for role in (AdminRoleSlug.OPERATIONS_MANAGER, AdminRoleSlug.FINANCE_MANAGER):
        headers = await _auth_headers(db_session, role_slug=role)
        assert (await client.get(REVIEWS_URL, headers=headers)).status_code == 403
        denied = await client.post(REVIEWS_URL, headers=headers, json=_review())
        assert denied.status_code == 403

    for role in (AdminRoleSlug.CONTENT_MANAGER, AdminRoleSlug.SUPER_ADMIN):
        headers = await _auth_headers(db_session, role_slug=role)
        assert (await client.get(REVIEWS_URL, headers=headers)).status_code == 200
        assert (await client.post(REVIEWS_URL, headers=headers, json=_review())).status_code == 201


@pytest.mark.parametrize(
    "overrides",
    [
        {"rating": 0},
        {"rating": 6},
        {"authorName": "   "},
        {"comment": ""},
        {"comment": "x" * 1001},
    ],
    ids=["rating-low", "rating-high", "blank-author", "empty-comment", "long-comment"],
)
@pytest.mark.asyncio
async def test_invalid_reviews_are_rejected(
    client: AsyncClient,
    db_session: AsyncSession,
    overrides: dict[str, object],
) -> None:
    headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.CONTENT_MANAGER)

    response = await client.post(REVIEWS_URL, headers=headers, json=_review(**overrides))

    assert response.status_code == 422
    assert response.json()["error"]["code"] == "validation_error"


@pytest.mark.asyncio
async def test_review_crud_updates_public_and_landing_payloads(
    client: AsyncClient,
    db_session: AsyncSession,
) -> None:
    db_session.add(SiteSettings(site_title="Raw Escape"))
    await db_session.commit()
    headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.CONTENT_MANAGER)

    first = await client.post(REVIEWS_URL, headers=headers, json=_review(sortOrder=2))
    second = await client.post(
        REVIEWS_URL,
        headers=headers,
        json=_review(authorName="  Rahul K. ", rating=4, isVerified=False, sortOrder=1),
    )
    hidden = await client.post(
        REVIEWS_URL, headers=headers, json=_review(authorName="Draft", isActive=False)
    )
    assert first.status_code == second.status_code == hidden.status_code == 201
    assert second.json()["authorName"] == "Rahul K."

    public = (await client.get("/api/public/reviews")).json()
    assert [r["authorName"] for r in public] == ["Rahul K.", "Anjali R."]
    assert public[0]["isVerified"] is False
    assert "isActive" not in public[0]
    assert "sortOrder" not in public[0]

    landing = (await client.get("/api/public/landing")).json()
    assert [r["authorName"] for r in landing["reviews"]] == ["Rahul K.", "Anjali R."]

    patched = await client.patch(
        f"{REVIEWS_URL}/{hidden.json()['id']}",
        headers=headers,
        json={"isActive": True, "sortOrder": 0, "rating": 3},
    )
    assert patched.status_code == 200
    assert patched.json()["rating"] == 3
    public = (await client.get("/api/public/reviews")).json()
    assert public[0]["authorName"] == "Draft"

    null_patch = await client.patch(
        f"{REVIEWS_URL}/{hidden.json()['id']}", headers=headers, json={"comment": None}
    )
    assert null_patch.status_code == 422

    deleted = await client.delete(f"{REVIEWS_URL}/{first.json()['id']}", headers=headers)
    assert deleted.status_code == 204
    assert (
        await client.delete(f"{REVIEWS_URL}/{first.json()['id']}", headers=headers)
    ).status_code == 404

    actions = (await db_session.scalars(select(AuditLog.action))).all()
    assert {"review.created", "review.updated", "review.deleted"} <= set(actions)


@pytest.mark.asyncio
async def test_public_reviews_empty_without_rows(client: AsyncClient) -> None:
    response = await client.get("/api/public/reviews")

    assert response.status_code == 200
    assert response.json() == []


def test_with_default_sections_appends_missing_and_drops_unknown_keys() -> None:
    stored = [
        {"key": "upcoming_batches", "visible": True, "order": 1},
        {"key": "hero", "visible": False, "order": 2},
        {"key": "legacy_banner", "visible": True, "order": 9},
    ]

    merged = with_default_sections(stored)

    assert merged[:2] == stored[:2]
    assert [item["key"] for item in merged] == [
        "upcoming_batches",
        "hero",
        "social_gallery",
        "reviews",
        "beginner_guide",
        "faqs",
    ]
    assert [item["order"] for item in merged[2:]] == [3, 4, 5, 6]
    assert with_default_sections(None)[-1] == {"key": "faqs", "visible": True, "order": 6}
