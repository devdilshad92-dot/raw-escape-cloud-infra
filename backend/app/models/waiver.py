"""Waiver texts and the travellers' signatures on them."""

import uuid
from datetime import date, datetime
from enum import StrEnum
from typing import Any

from sqlalchemy import (
    JSON,
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    Uuid,
    func,
    text,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base, TimestampMixin


class WaiverStatus(StrEnum):
    DRAFT = "DRAFT"
    PUBLISHED = "PUBLISHED"
    RETIRED = "RETIRED"


class WaiverVersion(TimestampMixin, Base):
    """One version of the waiver. A published version is never edited, only replaced or retired.

    With none published, waivers are switched off and nobody is asked to sign.
    """

    __tablename__ = "waiver_versions"
    __table_args__ = (
        CheckConstraint("status IN ('DRAFT', 'PUBLISHED', 'RETIRED')", name="valid_waiver_status"),
        CheckConstraint(
            "status = 'DRAFT' OR (version IS NOT NULL AND published_at IS NOT NULL)",
            name="published_has_version",
        ),
        Index(
            "uq_waiver_versions_one_published",
            "status",
            unique=True,
            postgresql_where=text("status = 'PUBLISHED'"),
            sqlite_where=text("status = 'PUBLISHED'"),
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    # Given when published, so drafts never use up a number.
    version: Mapped[int | None] = mapped_column(Integer, unique=True, nullable=True)
    status: Mapped[str] = mapped_column(
        String(12), nullable=False, default=WaiverStatus.DRAFT.value
    )
    title: Mapped[str] = mapped_column(String(150), nullable=False)
    body: Mapped[str] = mapped_column(Text, nullable=False)
    # What a parent or guardian agrees to for a traveller under 18.
    guardian_statement: Mapped[str] = mapped_column(Text, nullable=False)
    published_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    published_by_admin_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("admin_users.id", ondelete="SET NULL"), nullable=True
    )


class WaiverSignature(Base):
    """One signature, with the details as they were when it was signed. Never edited."""

    __tablename__ = "waiver_signatures"
    __table_args__ = (
        CheckConstraint("signature_kind IN ('DRAWN', 'TYPED')", name="valid_signature_kind"),
        CheckConstraint(
            "NOT is_minor OR (guardian_relationship IS NOT NULL AND guardian_phone IS NOT NULL)",
            name="minor_has_guardian",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    waiver_version_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("waiver_versions.id", ondelete="RESTRICT"),
        index=True,
        nullable=False,
    )
    # The signature outlives the traveller row, so the names below are copies.
    traveler_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("travelers.id", ondelete="SET NULL"),
        index=True,
        nullable=True,
    )
    booking_reference: Mapped[str] = mapped_column(String(32), index=True, nullable=False)
    trip_title: Mapped[str] = mapped_column(String(200), nullable=False)
    trek_start_date: Mapped[date] = mapped_column(Date, nullable=False)
    traveler_name: Mapped[str] = mapped_column(String(150), nullable=False)
    is_minor: Mapped[bool] = mapped_column(Boolean, nullable=False)
    # The traveller, or the guardian of a minor.
    signer_name: Mapped[str] = mapped_column(String(150), nullable=False)
    guardian_relationship: Mapped[str | None] = mapped_column(String(40), nullable=True)
    guardian_phone: Mapped[str | None] = mapped_column(String(32), nullable=True)
    signature_kind: Mapped[str] = mapped_column(String(8), nullable=False)
    # Drawn lines as [[x, y, x, y, ...], ...] on a 1000 x 400 canvas; empty when typed.
    strokes: Mapped[list[list[int]]] = mapped_column(JSON, nullable=False, default=list)
    # Set when a staff member collected the signature on their own device.
    collected_by_admin_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("admin_users.id", ondelete="SET NULL"), nullable=True
    )
    signed_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )

    def drawing(self) -> list[list[Any]]:
        return [list(zip(line[::2], line[1::2], strict=True)) for line in self.strokes]
