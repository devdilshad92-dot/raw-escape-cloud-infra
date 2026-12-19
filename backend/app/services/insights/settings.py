from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import NotFoundError
from app.models import AdminUser, AuditLog, SiteSettings
from app.schemas.insights import InsightsConfig, resolve_insights_config


async def get_insights_config(db: AsyncSession) -> InsightsConfig:
    raw = await db.scalar(
        select(SiteSettings.insights_config).order_by(SiteSettings.id.asc()).limit(1)
    )
    return resolve_insights_config(raw)


async def update_insights_config(
    db: AsyncSession, payload: InsightsConfig, *, admin: AdminUser
) -> InsightsConfig:
    row = await db.scalar(select(SiteSettings).order_by(SiteSettings.id.asc()).limit(1))
    if row is None:
        raise NotFoundError("Site settings have not been initialized yet.")
    before = resolve_insights_config(row.insights_config).model_dump(mode="json")
    after = payload.model_dump(mode="json")
    row.insights_config = after
    db.add(
        AuditLog(
            actor_admin_id=admin.id,
            action="insights.settings_updated",
            resource_type="site_settings",
            resource_id=str(row.id),
            details={
                "changes": {
                    key: {"before": before.get(key), "after": value}
                    for key, value in after.items()
                    if before.get(key) != value
                }
            },
        )
    )
    await db.commit()
    return payload
