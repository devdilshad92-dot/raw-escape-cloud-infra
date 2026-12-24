"""Shared XLSX/CSV parsing and header normalization for staff imports."""

from __future__ import annotations

import csv
import re
import zipfile
from collections.abc import Iterable
from io import BytesIO, StringIO

import openpyxl

from app.core.exceptions import AppError

MAX_IMPORT_BYTES = 2 * 1024 * 1024
MAX_IMPORT_ROWS = 1000
MAX_IMPORT_COLUMNS = 30
MAX_XLSX_UNCOMPRESSED_BYTES = 25 * 1024 * 1024

_HEADER_SEP_RE = re.compile(r"[\s_-]+")
_WS_RE = re.compile(r"\s+")

BOOKING_HEADER_ALIASES: dict[str, tuple[str, ...]] = {
    "lead_name": ("name", "lead name", "full name", "lead"),
    "phone": ("phone", "mobile", "whatsapp", "whatsapp number", "phone number"),
    "email": ("email", "email address"),
    "seats": ("seats", "seat count", "travellers", "travelers", "pax"),
    "pickup_point": ("pickup", "pickup point"),
    "amount_paid_inr": ("amount paid", "advance", "advance paid", "paid"),
    "payment_method": ("payment method", "method"),
    "notes": ("notes", "note"),
    "traveller_names": (
        "traveller names",
        "traveler names",
        "co travellers",
        "co-travellers",
        "participants",
    ),
}

REQUIRED_BOOKING_FIELDS: tuple[str, ...] = ("lead_name", "phone")
ROSTER_NAME_ALIASES: tuple[str, ...] = ("full name", "fullname", "name")


def normalize_header(raw: object) -> str:
    """Lowercase, strip, and collapse spaces, underscores, and hyphens to a single space."""
    text = _stringify_cell(raw).lower()
    return _HEADER_SEP_RE.sub(" ", text).strip()


def _stringify_cell(value: object) -> str:
    """Convert any spreadsheet cell value to clean plain text without formula evaluation."""
    if value is None:
        return ""
    if isinstance(value, bool):
        return "TRUE" if value else "FALSE"
    if isinstance(value, float):
        if value.is_integer():
            return str(int(value))
        return str(value)
    if isinstance(value, int):
        return str(value)
    return _WS_RE.sub(" ", str(value)).strip()


def _trim_trailing_empty(values: list[str]) -> list[str]:
    end = len(values)
    while end > 0 and values[end - 1] == "":
        end -= 1
    return values[:end]


def _rows_from_iter(raw_rows: list[tuple[int, list[object]]]) -> list[dict[str, str]]:
    header: list[str] | None = None
    parsed: list[dict[str, str]] = []

    for row_number, raw_cells in raw_rows:
        cells = [_stringify_cell(cell) for cell in raw_cells]
        if not any(cells):
            continue

        if header is None:
            trimmed = _trim_trailing_empty(cells)
            if len(trimmed) > MAX_IMPORT_COLUMNS:
                raise AppError(
                    f"Too many columns (maximum {MAX_IMPORT_COLUMNS}).",
                    status_code=422,
                    code="import_too_large",
                )
            header = [normalize_header(c) for c in trimmed]
            continue

        row_dict: dict[str, str] = {"__row__": str(row_number)}
        for idx, key in enumerate(header):
            if not key:
                continue
            val = cells[idx] if idx < len(cells) else ""
            if key not in row_dict:
                row_dict[key] = val

        # Skip rows where every mapped column is blank.
        if not any(v for k, v in row_dict.items() if k != "__row__"):
            continue

        parsed.append(row_dict)
        if len(parsed) > MAX_IMPORT_ROWS:
            raise AppError(
                f"Too many rows (maximum {MAX_IMPORT_ROWS} data rows).",
                status_code=422,
                code="import_too_large",
            )

    if header is None:
        raise AppError(
            "The file is empty.",
            status_code=422,
            code="validation_error",
        )
    return parsed


def _check_xlsx_expansion(data: bytes) -> None:
    """Refuse workbooks whose unpacked parts would be far larger than any real roster."""
    try:
        with zipfile.ZipFile(BytesIO(data)) as archive:
            total = sum(info.file_size for info in archive.infolist())
    except zipfile.BadZipFile as exc:
        raise AppError(
            "This is not a readable Excel (.xlsx) file.",
            status_code=422,
            code="validation_error",
        ) from exc
    if total > MAX_XLSX_UNCOMPRESSED_BYTES:
        raise AppError(
            "This workbook is too large to import.",
            status_code=422,
            code="import_too_large",
        )


def _iter_xlsx_rows(data: bytes) -> list[tuple[int, list[object]]]:
    _check_xlsx_expansion(data)
    try:
        wb = openpyxl.load_workbook(BytesIO(data), read_only=True, data_only=True)
    except Exception as exc:  # openpyxl raises many types for damaged workbooks
        raise AppError(
            "This is not a readable Excel (.xlsx) file.",
            status_code=422,
            code="validation_error",
        ) from exc

    try:
        if not wb.worksheets:
            raise AppError(
                "This is not a readable Excel (.xlsx) file.",
                status_code=422,
                code="validation_error",
            )
        ws = wb.worksheets[0]
        rows: list[tuple[int, list[object]]] = []
        data_count = 0
        header_seen = False
        for row_number, values in enumerate(ws.iter_rows(values_only=True), start=1):
            row_list = list(values)
            if not any(_stringify_cell(v) for v in row_list):
                continue
            if not header_seen:
                header_seen = True
                trimmed_len = len(_trim_trailing_empty([_stringify_cell(v) for v in row_list]))
                if trimmed_len > MAX_IMPORT_COLUMNS:
                    raise AppError(
                        f"Too many columns (maximum {MAX_IMPORT_COLUMNS}).",
                        status_code=422,
                        code="import_too_large",
                    )
            else:
                data_count += 1
                if data_count > MAX_IMPORT_ROWS:
                    raise AppError(
                        f"Too many rows (maximum {MAX_IMPORT_ROWS} data rows).",
                        status_code=422,
                        code="import_too_large",
                    )
            rows.append((row_number, row_list))
        return rows
    except AppError:
        raise
    except Exception as exc:  # openpyxl raises many types for damaged parts
        raise AppError(
            "This is not a readable Excel (.xlsx) file.",
            status_code=422,
            code="validation_error",
        ) from exc
    finally:
        wb.close()


def _iter_csv_rows(data: bytes) -> list[tuple[int, list[object]]]:
    try:
        text = data.decode("utf-8-sig")
    except UnicodeDecodeError as exc:
        raise AppError(
            "Save the CSV as UTF-8.",
            status_code=422,
            code="validation_error",
        ) from exc

    if not text.strip():
        raise AppError(
            "The file is empty.",
            status_code=422,
            code="validation_error",
        )

    sample = text[:8192]
    try:
        dialect = csv.Sniffer().sniff(sample, delimiters=",;\t")
        delimiter = dialect.delimiter
    except csv.Error:
        delimiter = ","

    reader = csv.reader(StringIO(text), delimiter=delimiter)
    try:
        return _collect_csv_rows(reader)
    except csv.Error as exc:
        raise AppError(
            "This CSV file could not be read. Check for broken quotes.",
            status_code=422,
            code="validation_error",
        ) from exc


def _collect_csv_rows(reader: Iterable[list[str]]) -> list[tuple[int, list[object]]]:
    rows: list[tuple[int, list[object]]] = []
    data_count = 0
    header_seen = False
    for row_number, values in enumerate(reader, start=1):
        if not any(_stringify_cell(v) for v in values):
            continue
        if not header_seen:
            header_seen = True
            trimmed_len = len(_trim_trailing_empty([_stringify_cell(v) for v in values]))
            if trimmed_len > MAX_IMPORT_COLUMNS:
                raise AppError(
                    f"Too many columns (maximum {MAX_IMPORT_COLUMNS}).",
                    status_code=422,
                    code="import_too_large",
                )
        else:
            data_count += 1
            if data_count > MAX_IMPORT_ROWS:
                raise AppError(
                    f"Too many rows (maximum {MAX_IMPORT_ROWS} data rows).",
                    status_code=422,
                    code="import_too_large",
                )
        rows.append((row_number, list(values)))
    return rows


def parse_table(data: bytes, filename: str) -> list[dict[str, str]]:
    """Parse an uploaded .xlsx or .csv file into normalized row dictionaries."""
    if len(data) > MAX_IMPORT_BYTES:
        raise AppError(
            "File is too large (maximum 2 MB).",
            status_code=422,
            code="import_too_large",
        )
    if not data:
        raise AppError(
            "The file is empty.",
            status_code=422,
            code="validation_error",
        )

    lower_name = (filename or "").strip().lower()
    if lower_name.endswith(".xlsx"):
        raw_rows = _iter_xlsx_rows(data)
    elif lower_name.endswith(".csv"):
        raw_rows = _iter_csv_rows(data)
    else:
        raise AppError(
            "Only .xlsx and .csv files are supported.",
            status_code=422,
            code="validation_error",
        )

    return _rows_from_iter(raw_rows)


def resolve_booking_columns(headers: set[str]) -> dict[str, str]:
    """Map canonical booking import fields to the matched normalized header name."""
    matched: dict[str, str] = {}
    for field, aliases in BOOKING_HEADER_ALIASES.items():
        norm_aliases = tuple(normalize_header(a) for a in aliases)
        for alias in norm_aliases:
            if alias in headers:
                matched[field] = alias
                break

    missing = [f for f in REQUIRED_BOOKING_FIELDS if f not in matched]
    if missing:
        parts = []
        for field in missing:
            label = "name" if field == "lead_name" else field
            accepted = ", ".join(f'"{a}"' for a in BOOKING_HEADER_ALIASES[field])
            parts.append(f"{label} (accepted: {accepted})")
        raise AppError(
            f"Missing required column(s): {'; '.join(parts)}.",
            status_code=422,
            code="validation_error",
        )
    return matched


def resolve_roster_column(headers: set[str]) -> str:
    """Find the full name column for a roster spreadsheet import."""
    for alias in ROSTER_NAME_ALIASES:
        norm = normalize_header(alias)
        if norm in headers:
            return norm
    accepted = ", ".join(f'"{a}"' for a in ROSTER_NAME_ALIASES)
    raise AppError(
        f"Missing required name column. Accepted headers: {accepted}.",
        status_code=422,
        code="validation_error",
    )
