"""Idempotent CLI to bootstrap or update administrator accounts.

Usage (from `/backend`):
    .venv/bin/python -m scripts.create_admin --email admin@rawescape.in --name "Raw Escape Admin"
"""

import argparse
import asyncio
import getpass
import os
import sys

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import AsyncSessionLocal
from app.core.security import hash_password
from app.models import AdminRole, AdminRoleSlug, AdminUser

ROLE_DEFINITIONS: dict[AdminRoleSlug, tuple[str, str, list[str]]] = {
    AdminRoleSlug.SUPER_ADMIN: (
        "Super Admin",
        "Full administrative access across CMS, catalog, bookings, finance, and audit logs.",
        ["*"],
    ),
    AdminRoleSlug.OPERATIONS_MANAGER: (
        "Operations Manager",
        "Manage trips, batches, waitlist, bookings, and operational telemetry.",
        ["trips:*", "batches:*", "bookings:*", "telemetry:read"],
    ),
    AdminRoleSlug.FINANCE_MANAGER: (
        "Finance Manager",
        "Manage payments, refunds, promo codes, and financial exports.",
        ["bookings:read", "refunds:*", "promos:*", "finance:*"],
    ),
    AdminRoleSlug.CONTENT_MANAGER: (
        "Content Manager",
        "Manage site settings, hero, gallery, reviews, FAQs, Q&A, and trip content.",
        ["settings:*", "gallery:*", "reviews:*", "faqs:*", "questions:*", "trips:*"],
    ),
    AdminRoleSlug.TREK_LEADER: (
        "Trek Leader",
        "Ground role: check-in, forest permits, balance collection, and desk bookings.",
        ["batches:read", "bookings:checkin", "bookings:offline", "balance:collect"],
    ),
}


async def ensure_roles(db: AsyncSession) -> dict[str, AdminRole]:
    """Ensure all canonical RBAC role rows exist and return them keyed by slug."""
    existing = (await db.execute(select(AdminRole))).scalars().all()
    by_slug = {role.slug: role for role in existing}

    for slug, (name, description, permissions) in ROLE_DEFINITIONS.items():
        if slug.value not in by_slug:
            role = AdminRole(
                slug=slug.value,
                name=name,
                description=description,
                permissions=permissions,
            )
            db.add(role)
            await db.flush()
            by_slug[slug.value] = role

    return by_slug


async def create_or_update_admin(
    db: AsyncSession,
    *,
    email: str,
    full_name: str,
    password: str,
    role_slug: AdminRoleSlug = AdminRoleSlug.SUPER_ADMIN,
    reset_password: bool = False,
    hidden: bool = False,
    can_view_devops: bool = False,
) -> tuple[AdminUser, bool]:
    """Create a new admin user (or optionally reset password for an existing one).

    `hidden` keeps the account out of the Team UI and every team-management API.
    `can_view_devops` grants the restricted DevOps telemetry view. These flags are
    only ever turned on here, never off, so a stray run cannot un-hide an account.

    Returns `(user, created)`.
    """
    normalized_email = email.strip().lower()
    if "@" not in normalized_email or "." not in normalized_email.partition("@")[2]:
        raise ValueError("Enter a valid administrator email address.")
    if len(password) < 8:
        raise ValueError("Password must be at least 8 characters.")
    cleaned_name = full_name.strip()
    if not cleaned_name:
        raise ValueError("Full name cannot be blank.")

    roles = await ensure_roles(db)
    role = roles[role_slug.value]

    existing = (
        await db.execute(select(AdminUser).where(AdminUser.email == normalized_email))
    ).scalar_one_or_none()

    if existing is not None:
        existing.full_name = cleaned_name
        existing.role_id = role.id
        existing.is_active = True
        if reset_password:
            existing.password_hash = hash_password(password)
        if hidden:
            existing.is_hidden = True
        if can_view_devops:
            existing.can_view_devops = True
        await db.commit()
        await db.refresh(existing)
        return existing, False

    user = AdminUser(
        email=normalized_email,
        full_name=cleaned_name,
        password_hash=hash_password(password),
        role_id=role.id,
        is_active=True,
        is_hidden=hidden,
        can_view_devops=can_view_devops,
    )
    db.add(user)
    await db.commit()
    await db.refresh(user)
    return user, True


def _parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Create or update a Raw Escape admin account.")
    parser.add_argument("--email", required=True, help="Administrator email address")
    parser.add_argument("--name", default="Raw Escape Admin", help="Administrator full name")
    parser.add_argument(
        "--role",
        default=AdminRoleSlug.SUPER_ADMIN.value,
        choices=[r.value for r in AdminRoleSlug],
        help="RBAC role slug (default: super_admin)",
    )
    parser.add_argument(
        "--password",
        default=None,
        help="Password (omit to enter interactively or read ADMIN_BOOTSTRAP_PASSWORD)",
    )
    parser.add_argument(
        "--reset-password",
        action="store_true",
        help="Update password if the email already exists",
    )
    parser.add_argument(
        "--hidden",
        action="store_true",
        help="Keep the account out of the Team UI and every team-management API",
    )
    parser.add_argument(
        "--devops",
        action="store_true",
        help="Grant the restricted DevOps telemetry view",
    )
    parser.add_argument(
        "--platform-admin",
        action="store_true",
        help="Shortcut: a hidden Super Admin with DevOps telemetry (implies --hidden --devops)",
    )
    return parser.parse_args(argv)


async def _run_cli(argv: list[str] | None = None) -> int:
    args = _parse_args(argv)
    password = args.password or os.environ.get("ADMIN_BOOTSTRAP_PASSWORD")
    if not password:
        password = getpass.getpass("Admin password (min 8 chars): ")
        confirm = getpass.getpass("Confirm password: ")
        if password != confirm:
            print("Error: passwords do not match.", file=sys.stderr)
            return 1

    hidden = args.hidden or args.platform_admin
    can_view_devops = args.devops or args.platform_admin
    role_slug = AdminRoleSlug.SUPER_ADMIN if args.platform_admin else AdminRoleSlug(args.role)

    async with AsyncSessionLocal() as db:
        user, created = await create_or_update_admin(
            db,
            email=args.email,
            full_name=args.name,
            password=password,
            role_slug=role_slug,
            reset_password=args.reset_password,
            hidden=hidden,
            can_view_devops=can_view_devops,
        )
    action = "Created" if created else "Updated"
    flags = []
    if user.is_hidden:
        flags.append("hidden")
    if user.can_view_devops:
        flags.append("devops")
    suffix = f" [{', '.join(flags)}]" if flags else ""
    print(f"{action} {role_slug.value} account: {user.email}{suffix}")
    return 0


if __name__ == "__main__":
    raise SystemExit(asyncio.run(_run_cli()))
