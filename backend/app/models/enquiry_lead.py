import uuid
from datetime import date, datetime
from enum import StrEnum

from sqlalchemy import (
    CheckConstraint,
    Date,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    Uuid,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base, TimestampMixin


class LeadSourceChannel(StrEnum):
    WEBSITE_POPUP = "WEBSITE_POPUP"
    ENQUIRE_LINK = "ENQUIRE_LINK"
    INSTAGRAM = "INSTAGRAM"
    WHATSAPP = "WHATSAPP"
    META_AD = "META_AD"
    # "Notify me when the season opens" on a seasonally closed trek.
    SEASON_NOTIFY = "SEASON_NOTIFY"


class LeadScore(StrEnum):
    HOT = "HOT"
    WARM = "WARM"
    LOW = "LOW"


class LeadStatus(StrEnum):
    NEW = "NEW"
    CONTACTED = "CONTACTED"
    QUALIFIED = "QUALIFIED"
    QUOTED = "QUOTED"
    CONVERTED = "CONVERTED"
    CLOSED = "CLOSED"


class LeadGroupSize(StrEnum):
    SOLO = "1"
    SMALL = "2-3"
    MEDIUM = "4-6"
    LARGE = "7+"


def _in(values: type[StrEnum]) -> str:
    return ", ".join(f"'{member.value}'" for member in values)


class EnquiryLead(TimestampMixin, Base):
    """A sales enquiry from the website popup, /enquire funnel or a social DM bot.

    `phone` is stored in E.164 form so repeat enquiries (24h dedupe) and later bookings
    (auto-conversion) match regardless of how the number was typed.
    """

    __tablename__ = "enquiry_leads"
    __table_args__ = (
        CheckConstraint(f"source_channel IN ({_in(LeadSourceChannel)})", name="valid_source"),
        CheckConstraint(f"lead_score IN ({_in(LeadScore)})", name="valid_score"),
        CheckConstraint(f"status IN ({_in(LeadStatus)})", name="valid_status"),
        CheckConstraint(
            f"group_size IS NULL OR group_size IN ({_in(LeadGroupSize)})", name="valid_group_size"
        ),
        CheckConstraint(
            "preferred_month IS NULL OR preferred_month BETWEEN 1 AND 12",
            name="valid_preferred_month",
        ),
        Index("ix_enquiry_leads_phone_created_at", "phone", "created_at"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    full_name: Mapped[str] = mapped_column(String(120), nullable=False)
    phone: Mapped[str] = mapped_column(String(16), nullable=False)
    interested_trip_slug: Mapped[str | None] = mapped_column(String(120), nullable=True)
    preferred_month: Mapped[int | None] = mapped_column(Integer, nullable=True)
    group_size: Mapped[str | None] = mapped_column(String(4), nullable=True)
    organization: Mapped[str | None] = mapped_column(String(150), nullable=True)
    organization_type: Mapped[str | None] = mapped_column(String(10), nullable=True)
    headcount: Mapped[int | None] = mapped_column(Integer, nullable=True)
    organization_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("organizations.id", ondelete="SET NULL"),
        index=True,
        nullable=True,
    )
    source_channel: Mapped[str] = mapped_column(String(20), nullable=False)
    source_page: Mapped[str | None] = mapped_column(String(300), nullable=True)
    lead_score: Mapped[str] = mapped_column(String(4), nullable=False, index=True)
    status: Mapped[str] = mapped_column(
        String(10), nullable=False, default=LeadStatus.NEW.value, index=True
    )
    agent_notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    assignee_admin_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("admin_users.id", ondelete="SET NULL"),
        index=True,
        nullable=True,
    )
    follow_up_on: Mapped[date | None] = mapped_column(Date, index=True, nullable=True)
    # What staff will do on the follow-up date, e.g. "Send revised quote to the HOD".
    next_action: Mapped[str | None] = mapped_column(String(200), nullable=True)
    lost_reason: Mapped[str | None] = mapped_column(String(200), nullable=True)
    customer_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("customers.id", ondelete="SET NULL"),
        nullable=True,
    )
    google_sheet_synced_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
