"""Schemas for editable trek-form dropdown option lists."""

import uuid

from pydantic import Field, field_validator, model_validator

from app.schemas.public import CamelModel

MAX_FORM_OPTIONS_PER_GROUP = 60
MAX_FORM_OPTION_LENGTH = 60


def normalize_option_label(value: object) -> object:
    if isinstance(value, str):
        return " ".join(value.split())
    return value


def option_label_key(label: str) -> str:
    return " ".join(label.split()).casefold()


class FormOptionItemResponse(CamelModel):
    id: uuid.UUID
    label: str
    is_active: bool


class FormOptionsAllResponse(CamelModel):
    groups: dict[str, list[FormOptionItemResponse]]


class FormOptionAddRequest(CamelModel):
    label: str = Field(min_length=1, max_length=MAX_FORM_OPTION_LENGTH)

    _label = field_validator("label", mode="before")(normalize_option_label)


class FormOptionReplaceItem(CamelModel):
    id: uuid.UUID | None = None
    label: str = Field(min_length=1, max_length=MAX_FORM_OPTION_LENGTH)
    is_active: bool = True

    _label = field_validator("label", mode="before")(normalize_option_label)


class FormOptionReplaceRequest(CamelModel):
    items: list[FormOptionReplaceItem] = Field(max_length=MAX_FORM_OPTIONS_PER_GROUP)

    @model_validator(mode="after")
    def validate_unique(self) -> "FormOptionReplaceRequest":
        seen_keys: set[str] = set()
        seen_ids: set[uuid.UUID] = set()
        for item in self.items:
            key = option_label_key(item.label)
            if key in seen_keys:
                raise ValueError(f"Duplicate option label: {item.label}.")
            seen_keys.add(key)
            if item.id is not None:
                if item.id in seen_ids:
                    raise ValueError("Duplicate option id in items.")
                seen_ids.add(item.id)
        return self
