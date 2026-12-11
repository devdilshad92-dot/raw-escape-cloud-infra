"""Per-user capability overrides layered on top of role-based access."""

from app.models import AdminRoleSlug, AdminUser, StaffCapability


def capability_override(admin: AdminUser, capability: StaffCapability) -> bool | None:
    """The super admin's per-user override for a capability, or None for the role default."""
    value = (admin.permission_overrides or {}).get(capability.value)
    return value if isinstance(value, bool) else None


def has_capability(
    admin: AdminUser, capability: StaffCapability, base_roles: set[AdminRoleSlug]
) -> bool:
    """Role default for a capability, replaced by the user's override when one is set."""
    if admin.role.slug == AdminRoleSlug.SUPER_ADMIN.value:
        return True
    override = capability_override(admin, capability)
    if override is not None:
        return override
    return admin.role.slug in {role.value for role in base_roles}
