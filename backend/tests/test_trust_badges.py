import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import create_access_token, hash_password
from app.models import AdminRoleSlug, AdminUser, SiteSettings
from app.services.admin_auth import ensure_default_roles
from scripts.seed import TRUST_BADGE_SEEDS, seed_database

SETTINGS_URL = "/api/admin/settings"


async def _content_headers(db: AsyncSession) -> dict[str, str]:
    roles = await ensure_default_roles(db)
    role = roles[AdminRoleSlug.CONTENT_MANAGER.value]
    user = AdminUser(
        email="content@rawescape.in",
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


@pytest.mark.asyncio
async def test_trust_badges_round_trip_through_admin_and_public_apis(
    client: AsyncClient,
    db_session: AsyncSession,
) -> None:
    headers = await _content_headers(db_session)

    saved = await client.put(
        SETTINGS_URL,
        headers=headers,
        json={
            "siteTitle": "Raw Escape",
            "trustBadges": ["  Malayalam-speaking   guides ", "Kerala departures"],
        },
    )
    assert saved.status_code == 200
    # Whitespace is normalized before storage.
    assert saved.json()["trustBadges"] == ["Malayalam-speaking guides", "Kerala departures"]

    settings = (await client.get("/api/public/settings")).json()
    assert settings["trustBadges"] == ["Malayalam-speaking guides", "Kerala departures"]

    landing = (await client.get("/api/public/landing")).json()
    assert landing["siteSettings"]["trustBadges"] == settings["trustBadges"]

    cleared = await client.put(
        SETTINGS_URL, headers=headers, json={"siteTitle": "Raw Escape", "trustBadges": []}
    )
    assert cleared.status_code == 200
    assert (await client.get("/api/public/settings")).json()["trustBadges"] == []


@pytest.mark.parametrize(
    "badges",
    [
        ["   "],
        ["x" * 81],
        ["Group discounts", "group  DISCOUNTS"],
        [f"Badge {i}" for i in range(9)],
    ],
    ids=["blank", "too-long", "duplicate", "too-many"],
)
@pytest.mark.asyncio
async def test_invalid_trust_badges_are_rejected(
    client: AsyncClient,
    db_session: AsyncSession,
    badges: list[str],
) -> None:
    headers = await _content_headers(db_session)

    response = await client.put(
        SETTINGS_URL, headers=headers, json={"siteTitle": "Raw Escape", "trustBadges": badges}
    )

    assert response.status_code == 422
    assert response.json()["error"]["code"] == "validation_error"


@pytest.mark.asyncio
async def test_seed_populates_and_backfills_default_trust_badges(
    client: AsyncClient,
    db_session: AsyncSession,
) -> None:
    await seed_database(db_session)
    await db_session.commit()
    row = await db_session.scalar(select(SiteSettings))
    assert row is not None
    assert row.trust_badges == TRUST_BADGE_SEEDS

    # Databases seeded before trust badges existed get the defaults on the next seed run.
    row.trust_badges = []
    await db_session.commit()
    await seed_database(db_session)
    await db_session.commit()
    await db_session.refresh(row)
    assert row.trust_badges == TRUST_BADGE_SEEDS

    public = (await client.get("/api/public/settings")).json()
    assert public["trustBadges"] == TRUST_BADGE_SEEDS
