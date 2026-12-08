import pytest
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import AdminRole, AdminRoleSlug, AdminUser, AuditLog


@pytest.mark.asyncio
async def test_admin_role_user_and_audit_log_persistence(db_session: AsyncSession) -> None:
    role = AdminRole(
        slug=AdminRoleSlug.SUPER_ADMIN,
        name="Super Admin",
        description="Full administrative access",
        permissions=["*"],
    )
    db_session.add(role)
    await db_session.flush()

    admin = AdminUser(
        email="ops@rawescape.in",
        full_name="Operations Lead",
        password_hash="hashed-secret-placeholder",
        role_id=role.id,
        is_active=True,
    )
    db_session.add(admin)
    await db_session.flush()

    audit = AuditLog(
        actor_admin_id=admin.id,
        action="admin.created",
        resource_type="admin_user",
        resource_id=str(admin.id),
        details={"role": AdminRoleSlug.SUPER_ADMIN},
    )
    db_session.add(audit)
    await db_session.commit()

    loaded = await db_session.scalar(
        select(AdminUser).where(AdminUser.email == "ops@rawescape.in")
    )
    assert loaded is not None
    assert loaded.role_id == role.id

    loaded_audit = await db_session.scalar(
        select(AuditLog).where(AuditLog.actor_admin_id == admin.id)
    )
    assert loaded_audit is not None
    assert loaded_audit.action == "admin.created"


@pytest.mark.asyncio
async def test_admin_email_uniqueness_enforced(db_session: AsyncSession) -> None:
    role = AdminRole(
        slug=AdminRoleSlug.CONTENT_MANAGER,
        name="Content Manager",
        permissions=["content:write"],
    )
    db_session.add(role)
    await db_session.flush()

    user_one = AdminUser(
        email="editor@rawescape.in",
        full_name="Editor One",
        password_hash="hash-1",
        role_id=role.id,
    )
    user_two = AdminUser(
        email="editor@rawescape.in",
        full_name="Editor Two",
        password_hash="hash-2",
        role_id=role.id,
    )
    db_session.add_all([user_one, user_two])

    with pytest.raises(IntegrityError):
        await db_session.commit()
    await db_session.rollback()

