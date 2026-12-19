"""Pydantic contracts for per-admin notification preferences."""

from pydantic import Field

from app.schemas.public import CamelModel


class NotificationPreferenceItem(CamelModel):
    kind: str
    label: str
    description: str
    locked: bool
    enabled: bool


class NotificationPreferencesResponse(CamelModel):
    items: list[NotificationPreferenceItem] = Field(default_factory=list)


class NotificationPreferencesUpdateRequest(CamelModel):
    muted_kinds: list[str] = Field(default_factory=list, max_length=50)
