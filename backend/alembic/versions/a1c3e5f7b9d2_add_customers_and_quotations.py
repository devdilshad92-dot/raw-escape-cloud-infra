"""Add customers, lead pipeline fields, and quotations tables.

Revision ID: a1c3e5f7b9d2
Revises: d5f7a9b1c3e6
Create Date: 2026-12-19 00:00:00.000000
"""

import re
import uuid
from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "a1c3e5f7b9d2"
down_revision: str | None = "d5f7a9b1c3e6"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_OLD_LEAD_STATUS_CHECK = "status IN ('NEW', 'CONTACTED', 'CONVERTED', 'CLOSED')"
_NEW_LEAD_STATUS_CHECK = (
    "status IN ('NEW', 'CONTACTED', 'QUALIFIED', 'QUOTED', 'CONVERTED', 'CLOSED')"
)
_QUOTATION_STATUS_CHECK = "status IN ('DRAFT', 'SENT', 'ACCEPTED', 'DECLINED')"

_DIGITS_RE = re.compile(r"\D+")
_BACKFILL_BATCH_SIZE = 500


def _to_e164(raw: str | None) -> str | None:
    """Self-contained E.164 normaliser copied for migration backfill (no app imports)."""
    if not raw:
        return None
    text = raw.strip()
    digits = _DIGITS_RE.sub("", text)
    if text.startswith("+") and not digits.startswith("91"):
        return f"+{digits}" if 8 <= len(digits) <= 15 else None
    if len(digits) == 12 and digits.startswith("91"):
        digits = digits[2:]
    elif len(digits) == 11 and digits.startswith("0"):
        digits = digits[1:]
    if len(digits) == 10 and digits[0] in "6789":
        return f"+91{digits}"
    return None


def _backfill_customers(bind: sa.engine.Connection) -> None:
    """Create customer profiles from bookings oldest-first; latest booking wins name/email."""
    bookings_t = sa.table(
        "bookings",
        sa.column("id", sa.Uuid(as_uuid=True)),
        sa.column("lead_phone", sa.String(32)),
        sa.column("lead_name", sa.String(150)),
        sa.column("lead_email", sa.String(255)),
        sa.column("customer_id", sa.Uuid(as_uuid=True)),
        sa.column("created_at", sa.DateTime(timezone=True)),
    )
    customers_t = sa.table(
        "customers",
        sa.column("id", sa.Uuid(as_uuid=True)),
        sa.column("phone", sa.String(16)),
        sa.column("full_name", sa.String(150)),
        sa.column("email", sa.String(254)),
        sa.column("tags", sa.JSON()),
        sa.column("marketing_consent", sa.Boolean()),
    )

    known_by_phone: dict[str, uuid.UUID] = {}
    existing_rows = bind.execute(sa.select(customers_t.c.id, customers_t.c.phone)).all()
    for cid, phone in existing_rows:
        known_by_phone[phone] = cid

    offset = 0
    while True:
        rows = bind.execute(
            sa.select(
                bookings_t.c.id,
                bookings_t.c.lead_phone,
                bookings_t.c.lead_name,
                bookings_t.c.lead_email,
            )
            .order_by(bookings_t.c.created_at.asc(), bookings_t.c.id.asc())
            .limit(_BACKFILL_BATCH_SIZE)
            .offset(offset)
        ).all()
        if not rows:
            break
        for booking_id, raw_phone, lead_name, lead_email in rows:
            e164 = _to_e164(raw_phone)
            if e164 is None:
                continue
            clean_name = (lead_name or "").strip()[:150] or "Customer"
            clean_email = (lead_email or "").strip()[:254] or None
            customer_id = known_by_phone.get(e164)
            if customer_id is None:
                customer_id = uuid.uuid4()
                bind.execute(
                    customers_t.insert().values(
                        id=customer_id,
                        phone=e164,
                        full_name=clean_name,
                        email=clean_email,
                        tags=[],
                        marketing_consent=False,
                    )
                )
                known_by_phone[e164] = customer_id
            else:
                values: dict[str, object] = {"full_name": clean_name}
                if clean_email is not None:
                    values["email"] = clean_email
                bind.execute(
                    customers_t.update().where(customers_t.c.id == customer_id).values(**values)
                )
            bind.execute(
                bookings_t.update()
                .where(bookings_t.c.id == booking_id)
                .values(customer_id=customer_id)
            )
        offset += _BACKFILL_BATCH_SIZE


def upgrade() -> None:
    bind = op.get_bind()
    is_sqlite = bind.dialect.name == "sqlite"

    op.create_table(
        "customers",
        sa.Column("id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("phone", sa.String(length=16), nullable=False),
        sa.Column("full_name", sa.String(length=150), nullable=False),
        sa.Column("email", sa.String(length=254), nullable=True),
        sa.Column("tags", sa.JSON(), server_default="[]", nullable=False),
        sa.Column("notes", sa.Text(), nullable=True),
        sa.Column(
            "marketing_consent",
            sa.Boolean(),
            server_default=sa.false(),
            nullable=False,
        ),
        sa.Column("marketing_consent_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("marketing_consent_source", sa.String(length=40), nullable=True),
        sa.Column("merged_into_id", sa.Uuid(as_uuid=True), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(
            ["merged_into_id"],
            ["customers.id"],
            name=op.f("fk_customers_merged_into_id_customers"),
            ondelete="SET NULL",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_customers")),
    )
    op.create_index(op.f("ix_customers_phone"), "customers", ["phone"], unique=True)
    op.create_index(
        op.f("ix_customers_merged_into_id"), "customers", ["merged_into_id"], unique=False
    )

    if is_sqlite:
        with op.batch_alter_table("bookings") as batch_op:
            batch_op.add_column(sa.Column("customer_id", sa.Uuid(as_uuid=True), nullable=True))
            batch_op.create_foreign_key(
                op.f("fk_bookings_customer_id_customers"),
                "customers",
                ["customer_id"],
                ["id"],
                ondelete="SET NULL",
            )
            batch_op.create_index(
                op.f("ix_bookings_customer_id"), ["customer_id"], unique=False
            )
    else:
        op.add_column("bookings", sa.Column("customer_id", sa.Uuid(as_uuid=True), nullable=True))
        op.create_foreign_key(
            op.f("fk_bookings_customer_id_customers"),
            "bookings",
            "customers",
            ["customer_id"],
            ["id"],
            ondelete="SET NULL",
        )
        op.create_index(op.f("ix_bookings_customer_id"), "bookings", ["customer_id"], unique=False)

    if is_sqlite:
        with op.batch_alter_table("enquiry_leads") as batch_op:
            batch_op.add_column(
                sa.Column("assignee_admin_id", sa.Uuid(as_uuid=True), nullable=True)
            )
            batch_op.add_column(sa.Column("follow_up_on", sa.Date(), nullable=True))
            batch_op.add_column(sa.Column("lost_reason", sa.String(length=200), nullable=True))
            batch_op.add_column(sa.Column("customer_id", sa.Uuid(as_uuid=True), nullable=True))
            batch_op.create_foreign_key(
                op.f("fk_enquiry_leads_assignee_admin_id_admin_users"),
                "admin_users",
                ["assignee_admin_id"],
                ["id"],
                ondelete="SET NULL",
            )
            batch_op.create_foreign_key(
                op.f("fk_enquiry_leads_customer_id_customers"),
                "customers",
                ["customer_id"],
                ["id"],
                ondelete="SET NULL",
            )
            batch_op.create_index(
                op.f("ix_enquiry_leads_assignee_admin_id"),
                ["assignee_admin_id"],
                unique=False,
            )
            batch_op.create_index(
                op.f("ix_enquiry_leads_follow_up_on"),
                ["follow_up_on"],
                unique=False,
            )
            batch_op.drop_constraint(op.f("ck_enquiry_leads_valid_status"), type_="check")
            batch_op.create_check_constraint("valid_status", _NEW_LEAD_STATUS_CHECK)
    else:
        op.add_column(
            "enquiry_leads",
            sa.Column("assignee_admin_id", sa.Uuid(as_uuid=True), nullable=True),
        )
        op.add_column("enquiry_leads", sa.Column("follow_up_on", sa.Date(), nullable=True))
        op.add_column(
            "enquiry_leads", sa.Column("lost_reason", sa.String(length=200), nullable=True)
        )
        op.add_column(
            "enquiry_leads", sa.Column("customer_id", sa.Uuid(as_uuid=True), nullable=True)
        )
        op.create_foreign_key(
            op.f("fk_enquiry_leads_assignee_admin_id_admin_users"),
            "enquiry_leads",
            "admin_users",
            ["assignee_admin_id"],
            ["id"],
            ondelete="SET NULL",
        )
        op.create_foreign_key(
            op.f("fk_enquiry_leads_customer_id_customers"),
            "enquiry_leads",
            "customers",
            ["customer_id"],
            ["id"],
            ondelete="SET NULL",
        )
        op.create_index(
            op.f("ix_enquiry_leads_assignee_admin_id"),
            "enquiry_leads",
            ["assignee_admin_id"],
            unique=False,
        )
        op.create_index(
            op.f("ix_enquiry_leads_follow_up_on"),
            "enquiry_leads",
            ["follow_up_on"],
            unique=False,
        )
        op.drop_constraint(op.f("ck_enquiry_leads_valid_status"), "enquiry_leads", type_="check")
        op.create_check_constraint(
            op.f("ck_enquiry_leads_valid_status"), "enquiry_leads", _NEW_LEAD_STATUS_CHECK
        )

    op.create_table(
        "quotations",
        sa.Column("id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("reference", sa.String(length=20), nullable=False),
        sa.Column("lead_id", sa.Uuid(as_uuid=True), nullable=True),
        sa.Column("customer_id", sa.Uuid(as_uuid=True), nullable=True),
        sa.Column("customer_name", sa.String(length=150), nullable=False),
        sa.Column("customer_phone", sa.String(length=16), nullable=True),
        sa.Column("trip_id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("batch_id", sa.Uuid(as_uuid=True), nullable=True),
        sa.Column("seat_count", sa.Integer(), nullable=False),
        sa.Column("items", sa.JSON(), nullable=False),
        sa.Column("discount_inr", sa.Integer(), nullable=False),
        sa.Column("total_inr", sa.Integer(), nullable=False),
        sa.Column("valid_until", sa.Date(), nullable=False),
        sa.Column("status", sa.String(length=10), nullable=False),
        sa.Column("note", sa.String(length=500), nullable=True),
        sa.Column("sent_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_by_admin_id", sa.Uuid(as_uuid=True), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.CheckConstraint("seat_count > 0", name=op.f("ck_quotations_positive_seat_count")),
        sa.CheckConstraint(
            "discount_inr >= 0", name=op.f("ck_quotations_non_negative_discount")
        ),
        sa.CheckConstraint("total_inr >= 0", name=op.f("ck_quotations_non_negative_total")),
        sa.CheckConstraint(_QUOTATION_STATUS_CHECK, name=op.f("ck_quotations_valid_status")),
        sa.ForeignKeyConstraint(
            ["lead_id"],
            ["enquiry_leads.id"],
            name=op.f("fk_quotations_lead_id_enquiry_leads"),
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["customer_id"],
            ["customers.id"],
            name=op.f("fk_quotations_customer_id_customers"),
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["trip_id"],
            ["trips.id"],
            name=op.f("fk_quotations_trip_id_trips"),
            ondelete="RESTRICT",
        ),
        sa.ForeignKeyConstraint(
            ["batch_id"],
            ["batches.id"],
            name=op.f("fk_quotations_batch_id_batches"),
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["created_by_admin_id"],
            ["admin_users.id"],
            name=op.f("fk_quotations_created_by_admin_id_admin_users"),
            ondelete="SET NULL",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_quotations")),
    )
    op.create_index(op.f("ix_quotations_reference"), "quotations", ["reference"], unique=True)
    op.create_index(op.f("ix_quotations_lead_id"), "quotations", ["lead_id"], unique=False)
    op.create_index(op.f("ix_quotations_customer_id"), "quotations", ["customer_id"], unique=False)
    op.create_index(op.f("ix_quotations_trip_id"), "quotations", ["trip_id"], unique=False)
    op.create_index(op.f("ix_quotations_batch_id"), "quotations", ["batch_id"], unique=False)
    op.create_index(op.f("ix_quotations_status"), "quotations", ["status"], unique=False)

    _backfill_customers(bind)


def downgrade() -> None:
    bind = op.get_bind()
    is_sqlite = bind.dialect.name == "sqlite"

    op.drop_index(op.f("ix_quotations_status"), table_name="quotations")
    op.drop_index(op.f("ix_quotations_batch_id"), table_name="quotations")
    op.drop_index(op.f("ix_quotations_trip_id"), table_name="quotations")
    op.drop_index(op.f("ix_quotations_customer_id"), table_name="quotations")
    op.drop_index(op.f("ix_quotations_lead_id"), table_name="quotations")
    op.drop_index(op.f("ix_quotations_reference"), table_name="quotations")
    op.drop_table("quotations")

    # Map new pipeline statuses back to CONTACTED before restoring the old CHECK.
    op.execute(
        sa.text(
            "UPDATE enquiry_leads SET status = 'CONTACTED' WHERE status IN ('QUALIFIED', 'QUOTED')"
        )
    )

    if is_sqlite:
        with op.batch_alter_table("enquiry_leads") as batch_op:
            batch_op.drop_constraint(op.f("ck_enquiry_leads_valid_status"), type_="check")
            batch_op.create_check_constraint("valid_status", _OLD_LEAD_STATUS_CHECK)
            batch_op.drop_index(op.f("ix_enquiry_leads_follow_up_on"))
            batch_op.drop_index(op.f("ix_enquiry_leads_assignee_admin_id"))
            batch_op.drop_constraint(
                op.f("fk_enquiry_leads_customer_id_customers"), type_="foreignkey"
            )
            batch_op.drop_constraint(
                op.f("fk_enquiry_leads_assignee_admin_id_admin_users"), type_="foreignkey"
            )
            batch_op.drop_column("customer_id")
            batch_op.drop_column("lost_reason")
            batch_op.drop_column("follow_up_on")
            batch_op.drop_column("assignee_admin_id")
    else:
        op.drop_constraint(op.f("ck_enquiry_leads_valid_status"), "enquiry_leads", type_="check")
        op.create_check_constraint(
            op.f("ck_enquiry_leads_valid_status"), "enquiry_leads", _OLD_LEAD_STATUS_CHECK
        )
        op.drop_index(op.f("ix_enquiry_leads_follow_up_on"), table_name="enquiry_leads")
        op.drop_index(op.f("ix_enquiry_leads_assignee_admin_id"), table_name="enquiry_leads")
        op.drop_constraint(
            op.f("fk_enquiry_leads_customer_id_customers"), "enquiry_leads", type_="foreignkey"
        )
        op.drop_constraint(
            op.f("fk_enquiry_leads_assignee_admin_id_admin_users"),
            "enquiry_leads",
            type_="foreignkey",
        )
        op.drop_column("enquiry_leads", "customer_id")
        op.drop_column("enquiry_leads", "lost_reason")
        op.drop_column("enquiry_leads", "follow_up_on")
        op.drop_column("enquiry_leads", "assignee_admin_id")

    if is_sqlite:
        with op.batch_alter_table("bookings") as batch_op:
            batch_op.drop_index(op.f("ix_bookings_customer_id"))
            batch_op.drop_constraint(
                op.f("fk_bookings_customer_id_customers"), type_="foreignkey"
            )
            batch_op.drop_column("customer_id")
    else:
        op.drop_index(op.f("ix_bookings_customer_id"), table_name="bookings")
        op.drop_constraint(
            op.f("fk_bookings_customer_id_customers"), "bookings", type_="foreignkey"
        )
        op.drop_column("bookings", "customer_id")

    op.drop_index(op.f("ix_customers_merged_into_id"), table_name="customers")
    op.drop_index(op.f("ix_customers_phone"), table_name="customers")
    op.drop_table("customers")
