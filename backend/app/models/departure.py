import uuid
from datetime import datetime

from sqlalchemy import (
    CheckConstraint,
    DateTime,
    ForeignKey,
    Integer,
    String,
    Text,
    UniqueConstraint,
    Uuid,
    func,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base, TimestampMixin


class BatchOperations(TimestampMixin, Base):
    """Logistics, vehicle, stay, and minimum-seat configuration for a departure batch."""

    __tablename__ = "batch_operations"
    __table_args__ = (
        CheckConstraint("min_seats IS NULL OR min_seats > 0", name="positive_min_seats"),
    )

    batch_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("batches.id", ondelete="CASCADE"),
        primary_key=True,
    )
    vehicle_type: Mapped[str | None] = mapped_column(String(60), nullable=True)
    vehicle_registration: Mapped[str | None] = mapped_column(String(20), nullable=True)
    driver_name: Mapped[str | None] = mapped_column(String(150), nullable=True)
    driver_phone: Mapped[str | None] = mapped_column(String(20), nullable=True)
    stay_name: Mapped[str | None] = mapped_column(String(150), nullable=True)
    stay_contact_name: Mapped[str | None] = mapped_column(String(150), nullable=True)
    stay_contact_phone: Mapped[str | None] = mapped_column(String(20), nullable=True)
    reporting_note: Mapped[str | None] = mapped_column(Text, nullable=True)
    min_seats: Mapped[int | None] = mapped_column(Integer, nullable=True)
    updated_by_admin_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("admin_users.id", ondelete="SET NULL"),
        nullable=True,
    )


class BatchChecklistTick(Base):
    """Manual departure-readiness checklist completion recorded for a batch."""

    __tablename__ = "batch_checklist_ticks"
    __table_args__ = (
        UniqueConstraint(
            "batch_id",
            "item_key",
            name="uq_batch_checklist_ticks_batch_id_item_key",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    batch_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("batches.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    item_key: Mapped[str] = mapped_column(String(40), nullable=False)
    done_by_admin_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("admin_users.id", ondelete="SET NULL"),
        nullable=True,
    )
    done_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        nullable=False,
    )
