"""Bulk Excel/CSV booking import (one row = one booking) and Excel roster parsing."""

from __future__ import annotations

import hashlib
import json
import uuid
from collections import defaultdict

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import AppError, ConflictError, NotFoundError
from app.core.phone import to_e164
from app.models import AdminUser, Batch, Booking, BookingStatus
from app.schemas.admin_cms import AdminOfflineBookingCreateRequest
from app.schemas.booking import TravelerCreateSchema
from app.schemas.booking_import import (
    BulkImportCreatedItem,
    BulkImportPreview,
    BulkImportPreviewRow,
    BulkImportResult,
    BulkImportRow,
    BulkImportRowError,
    RosterParseError,
    RosterParseResponse,
    normalize_payment_method,
)
from app.services.admin_cms import _create_offline_booking_core, _record_audit
from app.services.tabular_import import resolve_booking_columns, resolve_roster_column

_INACTIVE_BOOKING_STATUSES: frozenset[str] = frozenset(
    {
        BookingStatus.CANCELLED.value,
        BookingStatus.EXPIRED.value,
        BookingStatus.PAYMENT_FAILED.value,
        BookingStatus.REFUNDED.value,
    }
)
_MAX_ROSTER_NAMES = 499


def compute_content_hash(batch_id: uuid.UUID, rows: list[BulkImportRow]) -> str:
    """Compute SHA-256 hex digest of canonical JSON for batch_id + normalized rows."""
    payload = {
        "batchId": str(batch_id),
        "rows": [row.model_dump(mode="json") for row in rows],
    }
    encoded = json.dumps(payload, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode(
        "utf-8"
    )
    return hashlib.sha256(encoded).hexdigest()


def _parse_int_field(
    raw: str,
    *,
    default: int,
    field: str,
    label: str,
    minimum: int,
    maximum: int | None = None,
) -> tuple[int, BulkImportRowError | None]:
    if raw == "":
        return default, None
    cleaned = raw.replace(",", "").strip()
    try:
        # Accept strings like "3.0" from spreadsheet exports cleanly.
        if cleaned.endswith(".0") and cleaned[:-2].lstrip("+-").isdigit():
            cleaned = cleaned[:-2]
        value = int(cleaned)
    except ValueError:
        return default, BulkImportRowError(field=field, message=f"{label} must be a whole number.")
    if value < minimum:
        return value, BulkImportRowError(
            field=field, message=f"{label} must be at least {minimum}."
        )
    if maximum is not None and value > maximum:
        return value, BulkImportRowError(field=field, message=f"{label} cannot exceed {maximum}.")
    return value, None


def _build_preview_row(
    raw_row: dict[str, str],
    col_map: dict[str, str],
) -> tuple[BulkImportPreviewRow, BulkImportRow | None]:
    row_number = int(raw_row.get("__row__", "0"))
    errors: list[BulkImportRowError] = []

    def val(field: str) -> str:
        header = col_map.get(field)
        return raw_row.get(header, "") if header else ""

    lead_name = " ".join(val("lead_name").split())
    if len(lead_name) < 2 or len(lead_name) > 150:
        errors.append(
            BulkImportRowError(
                field="leadName", message="Name must be between 2 and 150 characters."
            )
        )

    raw_phone = val("phone")
    norm_phone = to_e164(raw_phone) if raw_phone else None
    if norm_phone is None:
        errors.append(BulkImportRowError(field="phone", message="Enter a valid phone number."))
    display_phone = norm_phone or raw_phone

    email = val("email").strip().lower()
    if email:
        local, sep, domain = email.partition("@")
        if not sep or not local or "." not in domain or len(email) > 255:
            errors.append(BulkImportRowError(field="email", message="Enter a valid email address."))

    seats, seats_err = _parse_int_field(
        val("seats"), default=1, field="seats", label="Seats", minimum=1, maximum=500
    )
    if seats_err is not None:
        errors.append(seats_err)

    pickup_point = " ".join(val("pickup_point").split())
    if len(pickup_point) > 150:
        errors.append(
            BulkImportRowError(
                field="pickupPoint", message="Pickup point must be 150 characters or fewer."
            )
        )

    amount_paid_inr, amount_err = _parse_int_field(
        val("amount_paid_inr"),
        default=0,
        field="amountPaidInr",
        label="Amount paid",
        minimum=0,
    )
    if amount_err is not None:
        errors.append(amount_err)

    raw_method = val("payment_method")
    parsed_method = normalize_payment_method(raw_method)
    if parsed_method is None:
        errors.append(
            BulkImportRowError(
                field="paymentMethod",
                message="Payment method must be UPI, Bank Transfer, or Cash.",
            )
        )
    display_method = parsed_method or raw_method

    notes = " ".join(val("notes").split())
    if len(notes) > 500:
        errors.append(
            BulkImportRowError(field="notes", message="Notes must be 500 characters or fewer.")
        )

    raw_travellers = val("traveller_names")
    traveller_names = [" ".join(part.split()) for part in raw_travellers.split(";") if part.strip()]
    if seats_err is None and len(traveller_names) > max(0, seats - 1):
        errors.append(
            BulkImportRowError(
                field="travellerNames",
                message=(
                    f"Traveller names ({len(traveller_names)}) cannot exceed seats - 1 "
                    f"({max(0, seats - 1)})."
                ),
            )
        )
    for idx, tname in enumerate(traveller_names, start=1):
        if len(tname) < 2 or len(tname) > 150:
            errors.append(
                BulkImportRowError(
                    field="travellerNames",
                    message=f"Co-traveller {idx} name must be between 2 and 150 characters.",
                )
            )

    preview_row = BulkImportPreviewRow(
        row_number=row_number,
        lead_name=lead_name,
        phone=display_phone,
        email=email,
        seats=seats,
        pickup_point=pickup_point,
        amount_paid_inr=amount_paid_inr,
        payment_method=display_method,
        notes=notes,
        traveller_names=traveller_names,
        errors=errors,
    )

    if errors:
        return preview_row, None

    assert norm_phone is not None
    assert parsed_method is not None
    valid_row = BulkImportRow(
        row_number=row_number,
        lead_name=lead_name,
        phone=norm_phone,
        email=email,
        seats=seats,
        pickup_point=pickup_point,
        amount_paid_inr=amount_paid_inr,
        payment_method=parsed_method,
        notes=notes,
        traveller_names=traveller_names,
    )
    return preview_row, valid_row


async def _collect_duplicate_warnings(
    db: AsyncSession,
    *,
    batch_id: uuid.UUID,
    phones_by_row: list[tuple[int, str | None]],
) -> dict[int, list[str]]:
    warnings_by_row: dict[int, list[str]] = defaultdict(list)

    rows_for_phone: dict[str, list[int]] = defaultdict(list)
    for row_number, phone in phones_by_row:
        if phone:
            rows_for_phone[phone].append(row_number)

    for _phone, row_nums in rows_for_phone.items():
        if len(row_nums) > 1:
            msg = f"Same phone appears on rows {', '.join(str(n) for n in row_nums)}"
            for row_num in row_nums:
                warnings_by_row[row_num].append(msg)

    unique_phones = list(rows_for_phone.keys())
    if unique_phones:
        # Older desk and website bookings store phones as typed, so compare in E.164.
        existing_rows = (
            await db.execute(
                select(Booking.lead_phone, Booking.public_reference).where(
                    Booking.batch_id == batch_id,
                    Booking.status.not_in(_INACTIVE_BOOKING_STATUSES),
                )
            )
        ).all()
        wanted = set(unique_phones)
        refs_by_phone: dict[str, list[str]] = defaultdict(list)
        for phone, ref in existing_rows:
            normalized = (to_e164(phone) if phone else None) or phone
            if normalized in wanted:
                refs_by_phone[normalized].append(ref)
        for phone, refs in refs_by_phone.items():
            for ref in sorted(refs):
                msg = f"Already booked on this departure as {ref}"
                for row_num in rows_for_phone[phone]:
                    warnings_by_row[row_num].append(msg)

    return warnings_by_row


async def preview_import(
    db: AsyncSession,
    *,
    batch_id: uuid.UUID,
    rows_raw: list[dict[str, str]],
) -> BulkImportPreview:
    """Validate uploaded rows against a batch and return a preview without writing."""
    batch = await db.get(Batch, batch_id)
    if batch is None:
        raise NotFoundError("Batch was not found.")
    if not rows_raw:
        raise AppError("The file has no data rows.", status_code=422, code="validation_error")

    headers = {key for row in rows_raw for key in row if key != "__row__"}
    col_map = resolve_booking_columns(headers)

    preview_rows: list[BulkImportPreviewRow] = []
    valid_rows: list[BulkImportRow] = []
    phones_by_row: list[tuple[int, str | None]] = []

    for raw in rows_raw:
        p_row, v_row = _build_preview_row(raw, col_map)
        preview_rows.append(p_row)
        if v_row is not None:
            valid_rows.append(v_row)
            phones_by_row.append((p_row.row_number, v_row.phone))
        else:
            phones_by_row.append((p_row.row_number, to_e164(p_row.phone)))

    dup_warnings = await _collect_duplicate_warnings(
        db, batch_id=batch_id, phones_by_row=phones_by_row
    )
    has_warnings = False
    for p_row in preview_rows:
        row_warnings = dup_warnings.get(p_row.row_number, [])
        if row_warnings:
            p_row.warnings = row_warnings
            has_warnings = True

    error_rows = sum(1 for r in preview_rows if r.errors)
    total_seats = sum(r.seats for r in valid_rows)
    seats_left = batch.total_seats - batch.booked_seats - batch.reserved_seats - batch.blocked_seats
    batch_open = batch.status not in {"CANCELLED", "CLOSED"}
    fits_capacity = batch_open and total_seats <= seats_left

    return BulkImportPreview(
        batch_id=batch.id,
        batch_code=batch.batch_code,
        batch_status=batch.status,
        batch_open=batch_open,
        total_rows=len(preview_rows),
        valid_rows=len(valid_rows),
        error_rows=error_rows,
        total_seats=total_seats,
        seats_left=seats_left,
        fits_capacity=fits_capacity,
        has_warnings=has_warnings,
        content_hash=compute_content_hash(batch.id, valid_rows),
        rows=preview_rows,
    )


async def commit_import(
    db: AsyncSession,
    *,
    batch_id: uuid.UUID,
    rows: list[BulkImportRow],
    content_hash: str,
    confirm_duplicates: bool,
    admin: AdminUser,
) -> BulkImportResult:
    """Create all bookings from a previewed import atomically, or replay safely."""
    if not rows:
        raise AppError("No rows to import.", status_code=422, code="validation_error")

    expected_hash = compute_content_hash(batch_id, rows)
    if content_hash != expected_hash:
        raise ConflictError("The file changed after preview; preview it again.")

    # Re-validate defensively in case this service is invoked outside FastAPI parsing.
    invalid_rows: list[int] = []
    for row in rows:
        try:
            BulkImportRow.model_validate(row.model_dump())
        except Exception:
            invalid_rows.append(row.row_number)
    if invalid_rows:
        raise AppError(
            f"Invalid data in row(s): {', '.join(str(n) for n in invalid_rows)}.",
            status_code=422,
            code="validation_error",
        )

    batch = (
        await db.execute(select(Batch).where(Batch.id == batch_id).with_for_update())
    ).scalar_one_or_none()
    if batch is None:
        raise NotFoundError("Batch was not found.")

    hash40 = content_hash[:40]
    first_key = f"import:{hash40}:{rows[0].row_number}"
    existing_first = (
        await db.execute(select(Booking.id).where(Booking.idempotency_key == first_key))
    ).scalar_one_or_none()
    if existing_first is not None:
        prefix = f"import:{hash40}:"
        replayed_bookings = list(
            (
                await db.execute(
                    select(Booking).where(
                        Booking.batch_id == batch_id,
                        Booking.idempotency_key.like(f"{prefix}%"),
                    )
                )
            ).scalars()
        )
        expected_keys = {f"{prefix}{row.row_number}" for row in rows}
        if {bk.idempotency_key for bk in replayed_bookings} != expected_keys:
            raise ConflictError(
                "This file matches an earlier import only partly. Preview it again."
            )
        items: list[BulkImportCreatedItem] = []
        for bk in replayed_bookings:
            key = bk.idempotency_key or ""
            try:
                row_num = int(key.rsplit(":", 1)[-1])
            except ValueError:
                row_num = 0
            items.append(
                BulkImportCreatedItem(
                    row_number=row_num,
                    booking_id=bk.id,
                    public_reference=bk.public_reference,
                    seat_count=bk.seat_count,
                )
            )
        items.sort(key=lambda item: item.row_number)
        return BulkImportResult(
            replayed=True,
            created=items,
            total_seats=sum(item.seat_count for item in items),
        )

    dup_warnings = await _collect_duplicate_warnings(
        db,
        batch_id=batch_id,
        phones_by_row=[(row.row_number, row.phone) for row in rows],
    )
    if dup_warnings and not confirm_duplicates:
        raise ConflictError("Review the possible duplicates first.")

    if batch.status in {"CANCELLED", "CLOSED"}:
        raise ConflictError(f"Batch is {batch.status} and cannot accept offline bookings.")

    created_items: list[BulkImportCreatedItem] = []
    try:
        for row in rows:
            travelers = (
                [
                    TravelerCreateSchema(full_name=row.lead_name, phone=row.phone),
                    *(TravelerCreateSchema(full_name=name) for name in row.traveller_names),
                ]
                if row.traveller_names
                else []
            )
            payload = AdminOfflineBookingCreateRequest(
                batch_id=batch_id,
                booking_source="WHATSAPP",
                seat_count=row.seats,
                lead_name=row.lead_name,
                lead_email=row.email,
                lead_phone=row.phone,
                pickup_point=row.pickup_point or None,
                amount_paid_inr=row.amount_paid_inr,
                payment_method=row.payment_method,
                notes=row.notes or None,
                travelers=travelers,
            )
            try:
                booking = await _create_offline_booking_core(
                    db,
                    payload,
                    admin=admin,
                    idempotency_key=f"import:{hash40}:{row.row_number}",
                    idempotency_is_scoped=True,
                )
            except ConflictError as exc:
                raise ConflictError(
                    f"Row {row.row_number}: {exc.message} Nothing was imported."
                ) from exc
            created_items.append(
                BulkImportCreatedItem(
                    row_number=row.row_number,
                    booking_id=booking.id,
                    public_reference=booking.public_reference,
                    seat_count=booking.seat_count,
                )
            )

        total_seats = sum(item.seat_count for item in created_items)
        _record_audit(
            db,
            admin=admin,
            action="booking.import",
            resource_type="batch",
            resource_id=str(batch_id),
            details={
                "batch_id": str(batch_id),
                "rows": len(created_items),
                "seats": total_seats,
                "content_hash": content_hash,
            },
        )
        await db.commit()
    except Exception:
        await db.rollback()
        raise

    return BulkImportResult(
        replayed=False,
        created=created_items,
        total_seats=total_seats,
    )


def parse_roster_rows(rows_raw: list[dict[str, str]]) -> RosterParseResponse:
    """Extract co-traveller names from a parsed roster table."""
    if not rows_raw:
        raise AppError("Add at least one co-traveller.", status_code=422, code="validation_error")

    headers = {key for row in rows_raw for key in row if key != "__row__"}
    name_col = resolve_roster_column(headers)

    names: list[str] = []
    errors: list[RosterParseError] = []
    for raw in rows_raw:
        row_number = int(raw.get("__row__", "0"))
        name = " ".join(raw.get(name_col, "").split())
        if not name:
            continue
        if len(name) < 2 or len(name) > 150:
            errors.append(
                RosterParseError(
                    row_number=row_number,
                    message=f"Row {row_number}: name must be between 2 and 150 characters.",
                )
            )
            continue
        names.append(name)

    if len(names) > _MAX_ROSTER_NAMES:
        raise AppError(
            f"Too many co-travellers (maximum {_MAX_ROSTER_NAMES}).",
            status_code=422,
            code="import_too_large",
        )
    if not names and not errors:
        raise AppError("Add at least one co-traveller.", status_code=422, code="validation_error")

    return RosterParseResponse(names=names, errors=errors)
