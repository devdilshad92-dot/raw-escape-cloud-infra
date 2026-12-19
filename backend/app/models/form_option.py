"""Editable dropdown option lists used by the trek editor."""

import uuid
from enum import StrEnum

from sqlalchemy import Boolean, CheckConstraint, Integer, String, UniqueConstraint, Uuid, true
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base, TimestampMixin


class FormOptionGroup(StrEnum):
    """Allowed option-list groups for trek authoring."""

    STAY = "STAY"
    MEAL = "MEAL"
    DIET = "DIET"
    TERRAIN = "TERRAIN"
    TRANSPORT = "TRANSPORT"
    SEASON = "SEASON"
    DIFFICULTY = "DIFFICULTY"


class FormOption(TimestampMixin, Base):
    """One editable suggestion label inside a trek-form dropdown group."""

    __tablename__ = "form_options"
    __table_args__ = (
        CheckConstraint(
            "option_group IN ("
            "'STAY', 'MEAL', 'DIET', 'TERRAIN', 'TRANSPORT', 'SEASON', 'DIFFICULTY')",
            name="valid_form_option_group",
        ),
        UniqueConstraint("option_group", "label_key", name="uq_form_options_group_key"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    option_group: Mapped[str] = mapped_column(String(20), nullable=False, index=True)
    label: Mapped[str] = mapped_column(String(60), nullable=False)
    # Casefolding can make the key up to three times longer than the label.
    label_key: Mapped[str] = mapped_column(String(180), nullable=False)
    display_order: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    is_active: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default=true()
    )
