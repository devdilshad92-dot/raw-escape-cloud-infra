"""Per-admin inbox notifications written inside the caller's database transaction."""

import uuid
from collections.abc import Collection, Iterable
from dataclasses import dataclass
from datetime import UTC, datetime

from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import AdminNotification, AdminNotificationPref, AdminRoleSlug, AdminUser, AuditLog
from app.schemas.notification_prefs import (
    NotificationPreferenceItem,
    NotificationPreferencesResponse,
    NotificationPreferencesUpdateRequest,
)
from app.schemas.productivity import (
    AdminNotificationResponse,
    AdminNotificationsListResponse,
    AdminNotificationsReadRequest,
    AdminNotificationsReadResponse,
)

_ALL_ROLES = frozenset(role.value for role in AdminRoleSlug)
_OPS_AND_LEADER_ROLES = frozenset(
    {
        AdminRoleSlug.SUPER_ADMIN.value,
        AdminRoleSlug.OPERATIONS_MANAGER.value,
        AdminRoleSlug.TREK_LEADER.value,
    }
)
_EXPENSE_ROLES = frozenset(
    {
        AdminRoleSlug.SUPER_ADMIN.value,
        AdminRoleSlug.OPERATIONS_MANAGER.value,
        AdminRoleSlug.FINANCE_MANAGER.value,
        AdminRoleSlug.TREK_LEADER.value,
    }
)
_OPS_ROLES = frozenset(
    {
        AdminRoleSlug.SUPER_ADMIN.value,
        AdminRoleSlug.OPERATIONS_MANAGER.value,
    }
)


@dataclass(frozen=True)
class NotificationKindSpec:
    kind: str
    label: str
    description: str
    locked: bool
    roles: frozenset[str]


NOTIFICATION_KINDS: tuple[NotificationKindSpec, ...] = (
    NotificationKindSpec(
        kind="task.assigned",
        label="Task assigned to you",
        description="When someone gives you a task to complete.",
        locked=True,
        roles=_ALL_ROLES,
    ),
    NotificationKindSpec(
        kind="reimbursement.paid",
        label="Reimbursement paid",
        description="When finance marks your out-of-pocket expenses as paid.",
        locked=True,
        roles=_ALL_ROLES,
    ),
    NotificationKindSpec(
        kind="security",
        label="Security notices",
        description="Important account notices such as a two-factor reset.",
        locked=True,
        roles=_ALL_ROLES,
    ),
    NotificationKindSpec(
        kind="batch.coordinator_assigned",
        label="Assigned to a departure",
        description="When you are made the trek leader for a departure.",
        locked=False,
        roles=_OPS_AND_LEADER_ROLES,
    ),
    NotificationKindSpec(
        kind="batch.coordinator_removed",
        label="Removed from a departure",
        description="When you are taken off a departure as trek leader.",
        locked=False,
        roles=_OPS_AND_LEADER_ROLES,
    ),
    NotificationKindSpec(
        kind="booking.transferred_in",
        label="Booking moved into your departure",
        description="When a confirmed booking is transferred to a trip you lead.",
        locked=False,
        roles=_OPS_AND_LEADER_ROLES,
    ),
    NotificationKindSpec(
        kind="booking.transferred_out",
        label="Booking moved out of your departure",
        description="When a confirmed booking is moved away from a trip you lead.",
        locked=False,
        roles=_OPS_AND_LEADER_ROLES,
    ),
    NotificationKindSpec(
        kind="expense_approved",
        label="Expense approved",
        description="When finance approves an expense you logged.",
        locked=False,
        roles=_EXPENSE_ROLES,
    ),
    NotificationKindSpec(
        kind="expense_rejected",
        label="Expense rejected",
        description="When finance rejects an expense you logged.",
        locked=False,
        roles=_EXPENSE_ROLES,
    ),
    NotificationKindSpec(
        kind="incident.reported",
        label="Urgent incidents",
        description="When a high or critical incident is reported on a trip.",
        locked=False,
        roles=_OPS_ROLES,
    ),
    NotificationKindSpec(
        kind="change_request",
        label="Customer change requests",
        description="When a customer asks to change a booking.",
        locked=False,
        roles=_OPS_ROLES,
    ),
    NotificationKindSpec(
        kind="quotation.reply",
        label="Customer replies to quotations",
        description="When a customer accepts a quotation or asks for changes on their link.",
        locked=False,
        roles=_OPS_ROLES,
    ),
    NotificationKindSpec(
        kind="lead.assigned",
        label="Lead assigned to you",
        description="When an enquiry lead is assigned for you to follow up.",
        locked=False,
        roles=_OPS_ROLES,
    ),
    NotificationKindSpec(
        kind="automation.alert",
        label="Automation alerts",
        description="Alerts sent by active automation rules.",
        locked=False,
        roles=_ALL_ROLES,
    ),
)

NOTIFICATION_KIND_MAP: dict[str, NotificationKindSpec] = {
    spec.kind: spec for spec in NOTIFICATION_KINDS
}
LOCKED_NOTIFICATION_KINDS: frozenset[str] = frozenset(
    spec.kind for spec in NOTIFICATION_KINDS if spec.locked
)


async def load_muted_kinds(
    db: AsyncSession, admin_ids: Iterable[uuid.UUID | None]
) -> dict[uuid.UUID, frozenset[str]]:
    """Fetch muted notification kinds for one or more recipients in a single query."""
    unique_ids = {aid for aid in admin_ids if aid is not None}
    if not unique_ids:
        return {}
    rows = (
        await db.execute(
            select(AdminNotificationPref.admin_user_id, AdminNotificationPref.muted_kinds).where(
                AdminNotificationPref.admin_user_id.in_(unique_ids)
            )
        )
    ).all()
    return {
        uid: frozenset(
            k for k in (muted or []) if isinstance(k, str) and k not in LOCKED_NOTIFICATION_KINDS
        )
        for uid, muted in rows
    }


def notify(
    db: AsyncSession,
    admin_id: uuid.UUID | None,
    kind: str,
    title: str,
    tab: str,
    batch_id: uuid.UUID | None = None,
    task_id: uuid.UUID | None = None,
    *,
    actor_admin_id: uuid.UUID | None = None,
    muted_by_admin: dict[uuid.UUID, Collection[str]] | None = None,
) -> AdminNotification | None:
    """Queue a notification inside the caller's transaction, never notifying the actor."""
    if admin_id is None:
        return None
    if actor_admin_id is not None and admin_id == actor_admin_id:
        return None
    if (
        muted_by_admin is not None
        and kind not in LOCKED_NOTIFICATION_KINDS
        and kind in muted_by_admin.get(admin_id, ())
    ):
        return None
    note = AdminNotification(
        admin_user_id=admin_id,
        kind=kind[:40],
        title=title[:200],
        tab=tab[:20],
        batch_id=batch_id,
        task_id=task_id,
    )
    db.add(note)
    return note


def _build_prefs_response(role_slug: str, muted: set[str]) -> NotificationPreferencesResponse:
    items = [
        NotificationPreferenceItem(
            kind=spec.kind,
            label=spec.label,
            description=spec.description,
            locked=spec.locked,
            enabled=True if spec.locked else spec.kind not in muted,
        )
        for spec in NOTIFICATION_KINDS
        if role_slug in spec.roles
    ]
    return NotificationPreferencesResponse(items=items)


async def get_notification_preferences(
    db: AsyncSession, *, admin: AdminUser
) -> NotificationPreferencesResponse:
    pref = await db.get(AdminNotificationPref, admin.id)
    muted = {
        k
        for k in (pref.muted_kinds if pref is not None else [])
        if isinstance(k, str) and k not in LOCKED_NOTIFICATION_KINDS
    }
    return _build_prefs_response(admin.role.slug, muted)


async def update_notification_preferences(
    db: AsyncSession,
    payload: NotificationPreferencesUpdateRequest,
    *,
    admin: AdminUser,
) -> NotificationPreferencesResponse:
    # Ignore unknown kinds and never allow locked kinds to be muted.
    cleaned = sorted(
        {
            kind
            for kind in payload.muted_kinds
            if kind in NOTIFICATION_KIND_MAP and kind not in LOCKED_NOTIFICATION_KINDS
        }
    )
    pref = await db.get(AdminNotificationPref, admin.id)
    if pref is None:
        pref = AdminNotificationPref(admin_user_id=admin.id, muted_kinds=cleaned)
        db.add(pref)
    else:
        pref.muted_kinds = cleaned
    db.add(
        AuditLog(
            actor_admin_id=admin.id,
            action="notifications.preferences_updated",
            resource_type="admin_notification_pref",
            resource_id=str(admin.id),
            details={"muted_count": len(cleaned), "muted_kinds": cleaned},
        )
    )
    await db.commit()
    return _build_prefs_response(admin.role.slug, set(cleaned))


async def _unread_count(db: AsyncSession, admin_id: uuid.UUID) -> int:
    return int(
        (
            await db.execute(
                select(func.count())
                .select_from(AdminNotification)
                .where(
                    AdminNotification.admin_user_id == admin_id,
                    AdminNotification.read_at.is_(None),
                )
            )
        ).scalar_one()
    )


async def list_notifications(
    db: AsyncSession,
    *,
    admin: AdminUser,
    limit: int = 20,
) -> AdminNotificationsListResponse:
    clamped = max(1, min(limit, 50))
    rows = (
        await db.execute(
            select(AdminNotification)
            .where(AdminNotification.admin_user_id == admin.id)
            .order_by(AdminNotification.created_at.desc(), AdminNotification.id.desc())
            .limit(clamped)
        )
    ).scalars()
    unread = await _unread_count(db, admin.id)
    return AdminNotificationsListResponse(
        unread=unread,
        items=[AdminNotificationResponse.model_validate(row) for row in rows],
    )


async def mark_notifications_read(
    db: AsyncSession,
    payload: AdminNotificationsReadRequest,
    *,
    admin: AdminUser,
) -> AdminNotificationsReadResponse:
    now = datetime.now(UTC)
    stmt = (
        update(AdminNotification)
        .where(
            AdminNotification.admin_user_id == admin.id,
            AdminNotification.read_at.is_(None),
        )
        .values(read_at=now)
    )
    if not payload.all:
        stmt = stmt.where(AdminNotification.id.in_(payload.ids or []))
    await db.execute(stmt)
    await db.commit()
    return AdminNotificationsReadResponse(unread=await _unread_count(db, admin.id))
