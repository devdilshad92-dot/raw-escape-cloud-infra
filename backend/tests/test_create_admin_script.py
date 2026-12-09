"""Tests for the admin bootstrap CLI helper."""

import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import verify_password
from app.models import AdminRoleSlug
from scripts.create_admin import create_or_update_admin


@pytest.mark.asyncio
async def test_create_admin_bootstraps_roles_and_is_idempotent(db_session: AsyncSession) -> None:
    user, created = await create_or_update_admin(
        db_session,
        email="Founder@RawEscape.in",
        full_name="Founder Admin",
        password="StrongPassword123",
        role_slug=AdminRoleSlug.SUPER_ADMIN,
    )
    assert created is True
    assert user.email == "founder@rawescape.in"
    assert verify_password("StrongPassword123", user.password_hash)

    # Re-running without reset_password preserves the original hash
    same_user, created_again = await create_or_update_admin(
        db_session,
        email="founder@rawescape.in",
        full_name="Founder Updated",
        password="AnotherPassword123",
        role_slug=AdminRoleSlug.SUPER_ADMIN,
        reset_password=False,
    )
    assert created_again is False
    assert same_user.full_name == "Founder Updated"
    assert verify_password("StrongPassword123", same_user.password_hash)

    # Re-running with reset_password updates the hash
    reset_user, _ = await create_or_update_admin(
        db_session,
        email="founder@rawescape.in",
        full_name="Founder Updated",
        password="NewPassword123",
        role_slug=AdminRoleSlug.SUPER_ADMIN,
        reset_password=True,
    )
    assert verify_password("NewPassword123", reset_user.password_hash)


@pytest.mark.asyncio
async def test_create_admin_rejects_short_password(db_session: AsyncSession) -> None:
    with pytest.raises(ValueError, match="at least 8 characters"):
        await create_or_update_admin(
            db_session,
            email="short@rawescape.in",
            full_name="Short Pass",
            password="short",
        )
