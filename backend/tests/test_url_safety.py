import pytest
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import create_access_token, hash_password
from app.core.url_safety import validate_link
from app.models import AdminRoleSlug, AdminUser, SiteSettings
from app.services.admin_auth import ensure_default_roles

UNSAFE_VALUES = [
    "javascript:alert(1)",
    "JavaScript:alert(1)",
    " javascript:alert(1)",
    "java\tscript:alert(1)",
    "data:text/html,<script>alert(1)</script>",
    "vbscript:msgbox(1)",
    "//evil.com",
    "/\\evil.com",
    "\\\\evil.com",
    "http://insecure.example.com",
    "https:/missing-slash.com",
    "https://",
    "https://user:pass@evil.com",
    "https://exa mple.com",
    "ftp://files.example.com",
    "mailto:hello@rawescape.in",
    "destinations",
    "#",
    "#bad anchor",
]


@pytest.mark.parametrize("value", UNSAFE_VALUES)
def test_unsafe_links_are_rejected_even_when_relative_and_anchors_allowed(value: str) -> None:
    with pytest.raises(ValueError):
        validate_link(value, allow_relative=True, allow_anchor=True)


@pytest.mark.parametrize(
    ("value", "allow_relative", "allow_anchor"),
    [
        ("https://rawescape.in", False, False),
        ("https://wa.me/919800000000?text=Hi", False, False),
        ("  https://instagram.com/rawescape.in  ", False, False),
        ("/destinations", True, False),
        ("/destinations/netravathi-peak?batch=38", True, False),
        ("#upcoming-treks-heading", False, True),
    ],
)
def test_safe_links_are_accepted_and_trimmed(
    value: str, allow_relative: bool, allow_anchor: bool
) -> None:
    result = validate_link(value, allow_relative=allow_relative, allow_anchor=allow_anchor)
    assert result == value.strip()


def test_relative_paths_and_anchors_require_opt_in() -> None:
    with pytest.raises(ValueError, match="https:// URL"):
        validate_link("/destinations")
    with pytest.raises(ValueError, match="https:// URL"):
        validate_link("#top", allow_relative=True)


def test_empty_values_pass_through() -> None:
    assert validate_link(None) is None
    assert validate_link("   ") == ""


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
        subject=str(user.id), role=role.slug, permissions=list(role.permissions or [])
    )
    return {"Authorization": f"Bearer {token}"}


@pytest.mark.parametrize(
    ("field", "value"),
    [
        ("heroCtaHref", "javascript:alert(1)"),
        ("announcementCtaHref", "//evil.com"),
        ("whatsappUrl", "/relative-not-allowed"),
        ("logoUrl", "data:image/svg+xml,<svg onload=alert(1)>"),
        ("heroImageUrl", "#not-an-image"),
        (
            "socialLinks",
            [{"id": "ig", "platform": "instagram", "label": "IG", "url": "javascript:x"}],
        ),
        ("socialGallery", {"heading": "Moments", "ctaUrl": "javascript:alert(1)"}),
    ],
)
@pytest.mark.asyncio
async def test_settings_update_rejects_unsafe_links(
    client: AsyncClient, db_session: AsyncSession, field: str, value: object
) -> None:
    headers = await _content_headers(db_session)

    response = await client.put(
        "/api/admin/settings", headers=headers, json={"siteTitle": "Raw Escape", field: value}
    )

    assert response.status_code == 422
    assert response.json()["error"]["code"] == "validation_error"


@pytest.mark.asyncio
async def test_settings_update_accepts_and_trims_safe_links(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    headers = await _content_headers(db_session)

    response = await client.put(
        "/api/admin/settings",
        headers=headers,
        json={
            "siteTitle": "Raw Escape",
            "logoUrl": "/raw-escape-logo-badge.svg",
            "whatsappUrl": " https://wa.me/919800000000 ",
            "heroImageUrl": "https://cdn.rawescape.in/hero.jpg",
            "heroCtaHref": "/destinations",
            "announcementCtaHref": "#upcoming-treks-heading",
            "announcementCtaLabel": "View",
            "socialLinks": [
                {
                    "id": "ig",
                    "platform": "instagram",
                    "label": "Instagram",
                    "url": "https://instagram.com/rawescape.in",
                }
            ],
            "socialGallery": {"heading": "Moments", "ctaUrl": "", "ctaLabel": ""},
        },
    )

    assert response.status_code == 200
    body = response.json()
    assert body["whatsappUrl"] == "https://wa.me/919800000000"
    assert body["heroCtaHref"] == "/destinations"
    assert body["announcementCtaHref"] == "#upcoming-treks-heading"


@pytest.mark.asyncio
async def test_legacy_unsafe_stored_value_does_not_block_admin_settings_read(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    db_session.add(SiteSettings(site_title="Raw Escape", hero_cta_href="javascript:alert(1)"))
    await db_session.commit()
    headers = await _content_headers(db_session)

    response = await client.get("/api/admin/settings", headers=headers)

    assert response.status_code == 200
    assert response.json()["heroCtaHref"] == "javascript:alert(1)"
