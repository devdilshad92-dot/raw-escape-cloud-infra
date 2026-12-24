import uuid
from datetime import date, datetime
from enum import StrEnum
from typing import TYPE_CHECKING, Any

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
)
from sqlalchemy.ext.orderinglist import ordering_list
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.models.base import Base, TimestampMixin

if TYPE_CHECKING:
    from app.models.batch import Batch
    from app.models.payment import Payment, Refund


def born_under_18(dob: date, day: date) -> bool:
    had_birthday = (day.month, day.day) >= (dob.month, dob.day)
    return day.year - dob.year - (not had_birthday) < 18


def same_person(one: str | None, other: str | None) -> bool:
    """Names match, ignoring capitals and spacing."""
    return " ".join((one or "").split()).casefold() == " ".join((other or "").split()).casefold()


class PaymentOption(StrEnum):
    """How much of the booking total is collected online at checkout."""

    FULL = "FULL"
    ADVANCE = "ADVANCE"


class BookingSource(StrEnum):
    """Acquisition channel for a booking (`WEBSITE` = self-serve online; others = manual admin)."""

    WEBSITE = "WEBSITE"
    WHATSAPP = "WHATSAPP"
    PHONE = "PHONE"
    WALK_IN = "WALK_IN"
    INSTAGRAM = "INSTAGRAM"


class BookingStatus(StrEnum):
    """Explicit internal booking lifecycle states (AGENTS.md Section 6)."""

    PENDING = "PENDING"
    RESERVED = "RESERVED"
    PAYMENT_PENDING = "PAYMENT_PENDING"
    CONFIRMED = "CONFIRMED"
    # The trek took place; completion certificates are issued.
    COMPLETED = "COMPLETED"
    PAYMENT_FAILED = "PAYMENT_FAILED"
    EXPIRED = "EXPIRED"
    CANCELLED = "CANCELLED"
    REFUND_PENDING = "REFUND_PENDING"
    REFUNDED = "REFUNDED"
    PARTIALLY_REFUNDED = "PARTIALLY_REFUNDED"


# The customer is still coming: a partial refund returns some money but keeps the seats.
TRAVELLING_STATUSES: frozenset[str] = frozenset(
    {BookingStatus.CONFIRMED.value, BookingStatus.PARTIALLY_REFUNDED.value}
)


def _default_subtotal(context) -> int:  # type: ignore[no-untyped-def]
    """Undiscounted bookings without add-ons: the subtotal equals the total."""
    params = context.get_current_parameters()
    return (
        params["total_amount_inr"]
        + (params.get("group_discount_inr") or 0)
        + (params.get("promo_discount_inr") or 0)
        + (params.get("referral_discount_inr") or 0)
        + (params.get("manual_discount_inr") or 0)
        - (params.get("addons_total_inr") or 0)
        - (params.get("cancellation_charges_inr") or 0)
    )


def _default_upfront(context) -> int:  # type: ignore[no-untyped-def]
    """Full-payment bookings collect the whole total online."""
    params = context.get_current_parameters()
    return params["total_amount_inr"] - (params.get("balance_due_inr") or 0)


class Booking(TimestampMixin, Base):
    """Customer seat reservation and booking record tied to a specific departure batch."""

    __tablename__ = "bookings"
    __table_args__ = (
        CheckConstraint("seat_count > 0", name="positive_seat_count"),
        CheckConstraint("unit_price_inr >= 0", name="non_negative_unit_price"),
        CheckConstraint("total_amount_inr >= 0", name="non_negative_total_amount"),
        CheckConstraint(
            "group_discount_inr >= 0 AND promo_discount_inr >= 0"
            " AND referral_discount_inr >= 0 AND manual_discount_inr >= 0",
            name="non_negative_discounts",
        ),
        CheckConstraint(
            "total_amount_inr = subtotal_inr - group_discount_inr - promo_discount_inr"
            " - referral_discount_inr - manual_discount_inr + addons_total_inr"
            " + cancellation_charges_inr",
            name="total_matches_breakdown",
        ),
        CheckConstraint("addons_total_inr >= 0", name="non_negative_addons_total"),
        CheckConstraint(
            "cancellation_charges_inr >= 0", name="non_negative_cancellation_charges"
        ),
        CheckConstraint(
            "credit_applied_paise >= 0 AND credit_issued_paise >= 0"
            " AND moved_in_paise >= 0 AND moved_out_paise >= 0",
            name="non_negative_credit_figures",
        ),
        CheckConstraint("payment_option IN ('FULL', 'ADVANCE')", name="valid_payment_option"),
        CheckConstraint(
            "booking_source IN ('WEBSITE', 'WHATSAPP', 'PHONE', 'WALK_IN', 'INSTAGRAM')",
            name="valid_booking_source",
        ),
        CheckConstraint(
            "upfront_amount_inr >= 0 AND balance_due_inr >= 0"
            " AND upfront_amount_inr + balance_due_inr <= total_amount_inr",
            name="payment_split_within_total",
        ),
        CheckConstraint(
            "complimentary_seats >= 0 AND complimentary_seats < seat_count",
            name="complimentary_seats",
        ),
        Index("uq_bookings_quotation_id", "quotation_id", unique=True),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    public_reference: Mapped[str] = mapped_column(
        String(32), unique=True, index=True, nullable=False
    )
    batch_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("batches.id", ondelete="RESTRICT"),
        index=True,
        nullable=False,
    )
    idempotency_key: Mapped[str | None] = mapped_column(String(128), unique=True, nullable=True)
    status: Mapped[str] = mapped_column(
        String(30), index=True, nullable=False, default=BookingStatus.RESERVED.value
    )
    seat_count: Mapped[int] = mapped_column(Integer, nullable=False)
    complimentary_seats: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    # Bumped on every traveller-list change so a stale editor gets 409 instead of overwriting.
    roster_revision: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    organization_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("organizations.id", ondelete="SET NULL"),
        index=True,
        nullable=True,
    )
    # The person running the group for the organization. May not travel, and is not
    # assumed to be the lead traveller or the payer.
    coordinator_name: Mapped[str | None] = mapped_column(String(150), nullable=True)
    coordinator_phone: Mapped[str | None] = mapped_column(String(32), nullable=True)
    coordinator_email: Mapped[str | None] = mapped_column(String(255), nullable=True)
    # Bumped on every payment-schedule change, so a stale schedule form gets 409.
    payment_schedule_revision: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    # The departure the schedule was agreed for; a move to another batch needs a review.
    payment_schedule_batch_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True), nullable=True
    )
    unit_price_inr: Mapped[int] = mapped_column(Integer, nullable=False)
    # Price breakdown, fixed at reservation time: total = subtotal - group - promo discounts.
    subtotal_inr: Mapped[int] = mapped_column(Integer, nullable=False, default=_default_subtotal)
    group_discount_percent: Mapped[int | None] = mapped_column(Integer, nullable=True)
    group_discount_inr: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    promo_code_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("promo_codes.id", ondelete="SET NULL"),
        index=True,
        nullable=True,
    )
    # Snapshot of the code as applied, kept even if the promo is later edited.
    promo_code: Mapped[str | None] = mapped_column(String(32), nullable=True)
    promo_discount_inr: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    # Auto-generated squad referral code for confirmed bookings, plus applied friend referral.
    squad_referral_code: Mapped[str | None] = mapped_column(
        String(24), unique=True, index=True, nullable=True
    )
    referred_by_booking_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("bookings.id", ondelete="SET NULL"),
        index=True,
        nullable=True,
    )
    referral_code_used: Mapped[str | None] = mapped_column(String(24), nullable=True)
    referral_discount_inr: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    manual_discount_inr: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    manual_discount_reason: Mapped[str | None] = mapped_column(String(200), nullable=True)
    # Gear add-ons, priced by the server at reservation and never discounted:
    # [{"item_id", "name", "mode": "RENT"|"BUY", "quantity", "unit_price_inr", "line_total_inr"}].
    gear_addons: Mapped[list[dict[str, Any]]] = mapped_column(JSON, nullable=False, default=list)
    addons_total_inr: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    # Kept for seats cancelled while the rest of the group still travels.
    cancellation_charges_inr: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    # The refund rules this booking was made under; null when no policy was published then.
    cancellation_policy_snapshot: Mapped[dict[str, Any] | None] = mapped_column(
        JSON, nullable=True
    )
    cancellation_policy_accepted_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    # Money that is not a payment or refund of this booking: travel credit used on it or given
    # from it, and payments that followed seats moved in or out (see BookingTransfer).
    credit_applied_paise: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    credit_issued_paise: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    moved_in_paise: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    moved_out_paise: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    # Payable = discounted trip fare + add-ons + cancellation charges.
    total_amount_inr: Mapped[int] = mapped_column(Integer, nullable=False)
    currency: Mapped[str] = mapped_column(String(8), nullable=False, default="INR")
    # Payment split, fixed at reservation: `upfront_amount_inr` is charged online; the rest is
    # `balance_due_inr` until an admin records its collection (which sets it to zero).
    payment_option: Mapped[str] = mapped_column(
        String(10), nullable=False, default=PaymentOption.FULL.value
    )
    upfront_amount_inr: Mapped[int] = mapped_column(
        Integer, nullable=False, default=_default_upfront
    )
    balance_due_inr: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    balance_paid_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    lead_name: Mapped[str] = mapped_column(String(150), nullable=False)
    lead_email: Mapped[str] = mapped_column(String(255), nullable=False)
    lead_phone: Mapped[str] = mapped_column(String(32), nullable=False)
    customer_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("customers.id", ondelete="SET NULL"),
        index=True,
        nullable=True,
    )
    enquiry_lead_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("enquiry_leads.id", ondelete="SET NULL"),
        index=True,
        nullable=True,
    )
    quotation_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("quotations.id", ondelete="SET NULL"),
        nullable=True,
    )
    pickup_point: Mapped[str | None] = mapped_column(String(150), nullable=True)
    # Snapshot of the trip package chosen at reservation, kept even if the package changes.
    package_id: Mapped[str | None] = mapped_column(String(40), nullable=True)
    package_name: Mapped[str | None] = mapped_column(String(80), nullable=True)
    package_pickup_location: Mapped[str | None] = mapped_column(String(150), nullable=True)
    whatsapp_opt_in: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)

    reserved_until: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), index=True, nullable=True
    )
    confirmed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    cancelled_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    booking_source: Mapped[str] = mapped_column(
        String(20),
        index=True,
        nullable=False,
        default=BookingSource.WEBSITE.value,
        server_default=BookingSource.WEBSITE.value,
    )
    offline_payment_note: Mapped[str | None] = mapped_column(String(300), nullable=True)
    lead_referral_source: Mapped[str | None] = mapped_column(String(80), nullable=True)
    referred_by_admin_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("admin_users.id", ondelete="SET NULL"),
        index=True,
        nullable=True,
    )
    forest_permit_taken: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="false"
    )
    recorded_by_admin_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("admin_users.id", ondelete="SET NULL"),
        index=True,
        nullable=True,
    )
    checked_in_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    pass_access_token: Mapped[str | None] = mapped_column(String(64), nullable=True)
    blood_group: Mapped[str | None] = mapped_column(String(8), nullable=True)
    medical_notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    waiver_accepted_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )

    batch: Mapped["Batch"] = relationship()
    # People still coming. Cancelled travellers stay in the table but leave every roster,
    # check-in, permit and pass at once because this relationship skips them.
    travelers: Mapped[list["Traveler"]] = relationship(
        back_populates="booking",
        primaryjoin="and_(Booking.id == Traveler.booking_id, Traveler.cancelled_at.is_(None))",
        cascade="all, delete-orphan",
        order_by="Traveler.position, Traveler.created_at, Traveler.id",
        collection_class=ordering_list("position"),
    )
    status_history: Mapped[list["BookingStatusHistory"]] = relationship(
        back_populates="booking",
        cascade="all, delete-orphan",
    )
    payments: Mapped[list["Payment"]] = relationship(
        back_populates="booking",
        cascade="all, delete-orphan",
    )
    refunds: Mapped[list["Refund"]] = relationship(
        back_populates="booking",
        cascade="all, delete-orphan",
    )


class Traveler(TimestampMixin, Base):
    """Individual trek participant associated with a booking."""

    __tablename__ = "travelers"
    __table_args__ = (
        CheckConstraint("age IS NULL OR (age >= 1 AND age <= 120)", name="valid_age"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    booking_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("bookings.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    position: Mapped[int] = mapped_column(
        Integer,
        nullable=False,
        default=0,
        server_default="0",
    )
    full_name: Mapped[str] = mapped_column(String(150), nullable=False)
    age: Mapped[int | None] = mapped_column(Integer, nullable=True)
    dob: Mapped[date | None] = mapped_column(Date, nullable=True)
    gender: Mapped[str | None] = mapped_column(String(32), nullable=True)
    phone: Mapped[str | None] = mapped_column(String(32), nullable=True)
    id_proof_type: Mapped[str | None] = mapped_column(String(32), nullable=True)
    id_proof_number: Mapped[str | None] = mapped_column(String(64), nullable=True)
    forest_permit_taken: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="false"
    )
    checked_in_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    no_show_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    emergency_contact_name: Mapped[str | None] = mapped_column(String(150), nullable=True)
    emergency_contact_phone: Mapped[str | None] = mapped_column(String(32), nullable=True)
    emergency_contact_relationship: Mapped[str | None] = mapped_column(String(40), nullable=True)
    medical_notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    # Copied from the latest WaiverSignature; see `waiver_signed`.
    waiver_signed_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    waiver_signed_name: Mapped[str | None] = mapped_column(String(150), nullable=True)
    waiver_signed_as_minor: Mapped[bool | None] = mapped_column(Boolean, nullable=True)
    # Private S3 key of the traveller's ID photo for forest permits; never exposed or logged.
    id_photo_object_key: Mapped[str | None] = mapped_column(String(300), nullable=True)
    vehicle_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("batch_vehicles.id", ondelete="SET NULL"),
        index=True,
        nullable=True,
    )
    room_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("batch_rooms.id", ondelete="SET NULL"),
        index=True,
        nullable=True,
    )

    # Set when this person's seat was cancelled; the row is kept for records.
    cancelled_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    cancellation_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("booking_cancellations.id", ondelete="SET NULL"),
        index=True,
        nullable=True,
    )
    # Set with cancelled_at when another person took this seat (no cancellation, no refund).
    replaced_by_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("travelers.id", ondelete="SET NULL"),
        nullable=True,
    )

    booking: Mapped["Booking"] = relationship(back_populates="travelers")

    def is_minor_on(self, day: date) -> bool | None:
        """Under 18 on that day; null when neither date of birth nor age is known."""
        if self.dob is not None:
            return born_under_18(self.dob, day)
        return None if self.age is None else self.age < 18

    def waiver_signed(self, trek_start: date) -> bool:
        """The signature is still this person's: same name, and signed as adult or minor."""
        return (
            self.waiver_signed_at is not None
            and same_person(self.waiver_signed_name, self.full_name)
            and self.waiver_signed_as_minor == bool(self.is_minor_on(trek_start))
        )

    @property
    def has_emergency_contact(self) -> bool:
        return bool(
            (self.emergency_contact_name or "").strip()
            and (self.emergency_contact_phone or "").strip()
        )

    @property
    def id_photo_uploaded(self) -> bool:
        return bool(self.id_photo_object_key)


class BookingStatusHistory(Base):
    """Immutable log of booking lifecycle state transitions."""

    __tablename__ = "booking_status_history"

    id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    booking_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("bookings.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    from_status: Mapped[str | None] = mapped_column(String(30), nullable=True)
    to_status: Mapped[str] = mapped_column(String(30), nullable=False)
    reason: Mapped[str | None] = mapped_column(String(255), nullable=True)
    actor_type: Mapped[str] = mapped_column(String(30), nullable=False, default="system")
    actor_id: Mapped[str | None] = mapped_column(String(120), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        nullable=False,
    )

    booking: Mapped["Booking"] = relationship(back_populates="status_history")
