"""CRUD service for reusable brochure studio presets."""

import uuid
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import ConflictError, NotFoundError
from app.models import AdminUser, AuditLog, BrochurePreset
from app.schemas.brochure import AdminBrochureRequest
from app.schemas.cms_depth import (
    BrochurePresetCreateRequest,
    BrochurePresetResponse,
    BrochurePresetUpdateRequest,
)

# One customer's quote details: a reusable look must not carry them to the next brochure.
_QUOTE_FIELDS = {
    "prepared_for",
    "custom_price_inr",
    "custom_original_price_inr",
    "custom_batch_dates",
    "group_size",
    "client_logo_url",
    "price_tiers",
    "custom_note",
    "quote_valid_until",
}


def _preset_config(config: AdminBrochureRequest) -> dict[str, Any]:
    return config.model_dump(
        mode="json", by_alias=True, exclude_none=True, exclude=_QUOTE_FIELDS
    )


def _audit(
    db: AsyncSession, admin: AdminUser, action: str, preset_id: uuid.UUID, details: dict
) -> None:
    db.add(
        AuditLog(
            actor_admin_id=admin.id,
            action=action,
            resource_type="brochure_preset",
            resource_id=str(preset_id),
            details=details,
        )
    )


async def list_brochure_presets(db: AsyncSession) -> list[BrochurePresetResponse]:
    rows = (
        await db.execute(select(BrochurePreset).order_by(BrochurePreset.name.asc()))
    ).scalars().all()
    return [BrochurePresetResponse.model_validate(r) for r in rows]


async def create_brochure_preset(
    db: AsyncSession,
    payload: BrochurePresetCreateRequest,
    *,
    admin: AdminUser,
) -> BrochurePresetResponse:
    existing = await db.scalar(
        select(BrochurePreset.id).where(BrochurePreset.name == payload.name)
    )
    if existing is not None:
        raise ConflictError(f"A brochure preset named '{payload.name}' already exists.")
    preset = BrochurePreset(
        name=payload.name,
        config=_preset_config(payload.config),
        created_by=admin.id,
    )
    db.add(preset)
    await db.flush()
    _audit(db, admin, "brochure_preset.created", preset.id, {"name": preset.name})
    await db.commit()
    await db.refresh(preset)
    return BrochurePresetResponse.model_validate(preset)


async def update_brochure_preset(
    db: AsyncSession,
    preset_id: uuid.UUID,
    payload: BrochurePresetUpdateRequest,
    *,
    admin: AdminUser,
) -> BrochurePresetResponse:
    preset = await db.get(BrochurePreset, preset_id)
    if preset is None:
        raise NotFoundError("Brochure preset was not found.")
    if "name" in payload.model_fields_set and payload.name and payload.name != preset.name:
        dup = await db.scalar(
            select(BrochurePreset.id).where(
                BrochurePreset.name == payload.name,
                BrochurePreset.id != preset.id,
            )
        )
        if dup is not None:
            raise ConflictError(f"A brochure preset named '{payload.name}' already exists.")
        preset.name = payload.name
    if "config" in payload.model_fields_set and payload.config is not None:
        preset.config = _preset_config(payload.config)
    _audit(db, admin, "brochure_preset.updated", preset.id, {"name": preset.name})
    await db.commit()
    await db.refresh(preset)
    return BrochurePresetResponse.model_validate(preset)


async def delete_brochure_preset(
    db: AsyncSession,
    preset_id: uuid.UUID,
    *,
    admin: AdminUser,
) -> None:
    preset = await db.get(BrochurePreset, preset_id)
    if preset is None:
        raise NotFoundError("Brochure preset was not found.")
    name = preset.name
    await db.delete(preset)
    _audit(db, admin, "brochure_preset.deleted", preset_id, {"name": name})
    await db.commit()
