"""Tests for Excel/CSV multi-booking import and Excel roster parsing."""

from __future__ import annotations

import io
import uuid
from datetime import date, timedelta

import openpyxl
import pytest
from httpx import AsyncClient
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import AdminRoleSlug, AuditLog, Batch, Booking, Trip
from tests.test_promo_codes import _auth_headers

_XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"


async def _seed_no_pkg_trip_and_batch(
    db: AsyncSession,
    *,
    total_seats: int = 220,
    price_inr: int = 3000,
    slug_suffix: str | None = None,
) -> tuple[Trip, Batch]:
    suffix = slug_suffix or uuid.uuid4().hex[:8]
    trip = Trip(
        slug=f"bulk-import-trek-{suffix}",
        title="Bulk Import Peak",
        location_summary="Wayanad",
        duration_label="2D/1N",
        difficulty="Moderate",
        base_price_inr=price_inr,
        cover_image_url="https://example.com/bulk.jpg",
        cover_image_alt="Bulk Peak",
        packages=[],
        gear_items=[],
        is_published=True,
    )
    db.add(trip)
    await db.flush()
    batch = Batch(
        trip_id=trip.id,
        batch_code=f"BLK-{suffix.upper()}",
        start_date=date.today() + timedelta(days=14),
        end_date=date.today() + timedelta(days=16),
        price_inr=price_inr,
        total_seats=total_seats,
        status="OPEN",
        is_published=True,
    )
    db.add(batch)
    await db.commit()
    await db.refresh(batch)
    return trip, batch


def _build_xlsx(rows: list[list[object]]) -> bytes:
    wb = openpyxl.Workbook()
    ws = wb.active
    assert ws is not None
    for row in rows:
        ws.append(row)
    buf = io.BytesIO()
    wb.save(buf)
    wb.close()
    return buf.getvalue()


def _valid_rows_from_preview(preview: dict) -> list[dict]:
    return [
        {
            "rowNumber": row["rowNumber"],
            "leadName": row["leadName"],
            "phone": row["phone"],
            "email": row["email"],
            "seats": row["seats"],
            "pickupPoint": row["pickupPoint"],
            "amountPaidInr": row["amountPaidInr"],
            "paymentMethod": row["paymentMethod"],
            "notes": row["notes"],
            "travellerNames": row["travellerNames"],
        }
        for row in preview["rows"]
        if not row["errors"]
    ]


@pytest.mark.asyncio
async def test_csv_and_xlsx_previews_match_unicode_and_formula_text(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _trip, batch = await _seed_no_pkg_trip_and_batch(db_session, total_seats=20)
    ops_headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.OPERATIONS_MANAGER)

    header = [
        "Name",
        "Phone",
        "Email",
        "Seats",
        "Pickup Point",
        "Amount Paid",
        "Payment Method",
        "Notes",
        "Traveller names",
    ]
    data_rows = [
        [
            "Anaswara Ráj",
            "9845011101",
            "anaswara@example.com",
            2,
            "Kozhikode",
            1000,
            "upi",
            "=SUM(A1)",
            "Meera K",
        ],
        [
            "മലയാളം പേര്",
            "+91 98450 11102",
            "",
            1,
            "Kannur",
            0,
            "bank",
            "Window seat",
            "",
        ],
    ]

    xlsx_bytes = _build_xlsx([header, *data_rows])
    # Store "=SUM(A1)" as an Excel text cell (equivalent to typing '=SUM(A1) in Excel);
    # openpyxl writes bare "=..." strings as uncached formulas which data_only=True reads as None.
    wb_txt = openpyxl.load_workbook(io.BytesIO(xlsx_bytes))
    ws_txt = wb_txt.active
    assert ws_txt is not None
    note_cell = ws_txt.cell(row=2, column=8, value="=SUM(A1)")
    note_cell.data_type = "s"
    txt_buf = io.BytesIO()
    wb_txt.save(txt_buf)
    wb_txt.close()
    xlsx_bytes = txt_buf.getvalue()
    csv_lines = [",".join(header)]
    for row in data_rows:
        csv_lines.append(",".join(str(cell) for cell in row))
    csv_bytes = ("\ufeff" + "\n".join(csv_lines)).encode("utf-8")

    r_xlsx = await client.post(
        "/api/admin/bookings/import/preview",
        data={"batch_id": str(batch.id)},
        files={"file": ("students.xlsx", xlsx_bytes, _XLSX_MIME)},
        headers=ops_headers,
    )
    r_csv = await client.post(
        "/api/admin/bookings/import/preview",
        data={"batch_id": str(batch.id)},
        files={"file": ("students.csv", csv_bytes, "text/csv")},
        headers=ops_headers,
    )
    assert r_xlsx.status_code == 200
    assert r_csv.status_code == 200
    assert r_xlsx.headers.get("cache-control") == "no-store"
    assert r_csv.headers.get("cache-control") == "no-store"

    px = r_xlsx.json()
    pc = r_csv.json()
    assert px["rows"] == pc["rows"]
    assert px["contentHash"] == pc["contentHash"]
    assert px["rows"][0]["leadName"] == "Anaswara Ráj"
    assert px["rows"][0]["notes"] == "=SUM(A1)"
    assert px["rows"][0]["paymentMethod"] == "UPI_DIRECT"
    assert px["rows"][0]["travellerNames"] == ["Meera K"]
    assert px["rows"][1]["leadName"] == "മലയാളം പേര്"
    assert px["rows"][1]["phone"] == "+919845011102"
    assert px["rows"][1]["paymentMethod"] == "BANK_TRANSFER"
    assert px["totalSeats"] == 3
    assert px["seatsLeft"] == 20
    assert px["fitsCapacity"] is True
    assert px["batchOpen"] is True


@pytest.mark.asyncio
async def test_malformed_and_oversized_files_rejected(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _trip, batch = await _seed_no_pkg_trip_and_batch(db_session, total_seats=20)
    ops_headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.OPERATIONS_MANAGER)

    # Random bytes named .xlsx
    resp = await client.post(
        "/api/admin/bookings/import/preview",
        data={"batch_id": str(batch.id)},
        files={"file": ("bad.xlsx", b"not a real xlsx file", _XLSX_MIME)},
        headers=ops_headers,
    )
    assert resp.status_code == 422
    assert "readable Excel" in resp.json()["error"]["message"]

    # Empty file
    resp = await client.post(
        "/api/admin/bookings/import/preview",
        data={"batch_id": str(batch.id)},
        files={"file": ("empty.csv", b"", "text/csv")},
        headers=ops_headers,
    )
    assert resp.status_code == 422

    # Missing phone column lists aliases
    resp = await client.post(
        "/api/admin/bookings/import/preview",
        data={"batch_id": str(batch.id)},
        files={"file": ("nophone.csv", b"Name,Seats\nArun,1\n", "text/csv")},
        headers=ops_headers,
    )
    assert resp.status_code == 422
    msg = resp.json()["error"]["message"].lower()
    assert "phone" in msg
    assert "whatsapp" in msg

    # 1001 data rows
    too_many = ["Name,Phone"] + [f"User {i},98450{i:05d}" for i in range(1001)]
    resp = await client.post(
        "/api/admin/bookings/import/preview",
        data={"batch_id": str(batch.id)},
        files={"file": ("big.csv", "\n".join(too_many).encode("utf-8"), "text/csv")},
        headers=ops_headers,
    )
    assert resp.status_code == 422
    assert resp.json()["error"]["code"] == "import_too_large"

    # > 2 MB
    huge = b"Name,Phone\n" + (b"A" * (2 * 1024 * 1024 + 50))
    resp = await client.post(
        "/api/admin/bookings/import/preview",
        data={"batch_id": str(batch.id)},
        files={"file": ("huge.csv", huge, "text/csv")},
        headers=ops_headers,
    )
    assert resp.status_code == 422
    assert resp.json()["error"]["code"] == "import_too_large"

    # .txt extension
    resp = await client.post(
        "/api/admin/bookings/import/preview",
        data={"batch_id": str(batch.id)},
        files={"file": ("list.txt", b"Name,Phone\nArun,9845012345\n", "text/plain")},
        headers=ops_headers,
    )
    assert resp.status_code == 422


@pytest.mark.asyncio
async def test_row_validation_errors(client: AsyncClient, db_session: AsyncSession) -> None:
    _trip, batch = await _seed_no_pkg_trip_and_batch(db_session, total_seats=20)
    ops_headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.OPERATIONS_MANAGER)

    csv_body = "\n".join(
        [
            "Name,Phone,Seats,Traveller names",
            "Good Row,9845012345,2,Friend One",
            "Bad Phone,12345,1,",
            "Zero Seats,9845012346,0,",
            "Too Many Seats,9845012347,501,",
            "Too Many Travellers,9845012348,2,Friend A;Friend B",
        ]
    ).encode("utf-8")

    resp = await client.post(
        "/api/admin/bookings/import/preview",
        data={"batch_id": str(batch.id)},
        files={"file": ("errors.csv", csv_body, "text/csv")},
        headers=ops_headers,
    )
    assert resp.status_code == 200
    data = resp.json()
    assert data["totalRows"] == 5
    assert data["validRows"] == 1
    assert data["errorRows"] == 4
    assert data["rows"][0]["errors"] == []
    assert any(e["field"] == "phone" for e in data["rows"][1]["errors"])
    assert any(e["field"] == "seats" for e in data["rows"][2]["errors"])
    assert any(e["field"] == "seats" for e in data["rows"][3]["errors"])
    assert any(e["field"] == "travellerNames" for e in data["rows"][4]["errors"])


@pytest.mark.asyncio
async def test_duplicate_phone_warnings_require_confirmation(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _trip, batch = await _seed_no_pkg_trip_and_batch(db_session, total_seats=20)
    ops_headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.OPERATIONS_MANAGER)

    # Seed an existing active booking on this batch
    existing = await client.post(
        "/api/admin/bookings/offline",
        json={
            "batchId": str(batch.id),
            "bookingSource": "WHATSAPP",
            "seatCount": 1,
            "leadName": "Existing Guest",
            "leadPhone": "+919845099999",
            "amountPaidInr": 0,
            "paymentMethod": "UPI_DIRECT",
        },
        headers=ops_headers,
    )
    assert existing.status_code == 201
    existing_ref = existing.json()["publicReference"]

    csv_body = "\n".join(
        [
            "Name,Phone,Seats",
            "Dup In File A,9845011111,1",
            "Already Booked,9845099999,1",
            "Dup In File B,9845011111,1",
        ]
    ).encode("utf-8")

    prev = await client.post(
        "/api/admin/bookings/import/preview",
        data={"batch_id": str(batch.id)},
        files={"file": ("dups.csv", csv_body, "text/csv")},
        headers=ops_headers,
    )
    assert prev.status_code == 200
    preview = prev.json()
    assert preview["hasWarnings"] is True
    assert any("Same phone appears on rows 2, 4" in w for w in preview["rows"][0]["warnings"])
    assert any(
        f"Already booked on this departure as {existing_ref}" in w
        for w in preview["rows"][1]["warnings"]
    )
    assert any("Same phone appears on rows 2, 4" in w for w in preview["rows"][2]["warnings"])

    rows = _valid_rows_from_preview(preview)
    no_confirm = await client.post(
        "/api/admin/bookings/import/commit",
        json={
            "batchId": str(batch.id),
            "contentHash": preview["contentHash"],
            "rows": rows,
            "confirmDuplicates": False,
        },
        headers=ops_headers,
    )
    assert no_confirm.status_code == 409
    assert "duplicates" in no_confirm.json()["error"]["message"].lower()

    confirmed = await client.post(
        "/api/admin/bookings/import/commit",
        json={
            "batchId": str(batch.id),
            "contentHash": preview["contentHash"],
            "rows": rows,
            "confirmDuplicates": True,
        },
        headers=ops_headers,
    )
    assert confirmed.status_code == 201
    assert confirmed.json()["replayed"] is False
    assert len(confirmed.json()["created"]) == 3


@pytest.mark.asyncio
async def test_220_row_import_gate_replay_and_221_rollback(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _trip, batch_220 = await _seed_no_pkg_trip_and_batch(
        db_session, total_seats=220, slug_suffix="gate220"
    )
    _trip2, batch_221 = await _seed_no_pkg_trip_and_batch(
        db_session, total_seats=220, slug_suffix="gate221"
    )
    ops_headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.OPERATIONS_MANAGER)

    batch_220_id = batch_220.id
    batch_221_id = batch_221.id

    # 220 one-seat rows
    lines_220 = ["Name,Phone,Seats"] + [
        f"Student {i},98450{i:05d},1" for i in range(10000, 10220)
    ]
    prev_220 = await client.post(
        "/api/admin/bookings/import/preview",
        data={"batch_id": str(batch_220_id)},
        files={"file": ("batch220.csv", "\n".join(lines_220).encode("utf-8"), "text/csv")},
        headers=ops_headers,
    )
    assert prev_220.status_code == 200
    preview_220 = prev_220.json()
    assert preview_220["totalRows"] == 220
    assert preview_220["validRows"] == 220
    assert preview_220["fitsCapacity"] is True

    rows_220 = _valid_rows_from_preview(preview_220)
    commit_1 = await client.post(
        "/api/admin/bookings/import/commit",
        json={
            "batchId": str(batch_220_id),
            "contentHash": preview_220["contentHash"],
            "rows": rows_220,
            "confirmDuplicates": False,
        },
        headers=ops_headers,
    )
    assert commit_1.status_code == 201
    res_1 = commit_1.json()
    assert res_1["replayed"] is False
    assert res_1["totalSeats"] == 220
    refs_1 = {item["publicReference"] for item in res_1["created"]}
    assert len(refs_1) == 220

    db_session.expire_all()
    refreshed_batch = await db_session.get(Batch, batch_220_id)
    assert refreshed_batch is not None
    assert refreshed_batch.booked_seats == 220
    audit_count = await db_session.scalar(
        select(func.count(AuditLog.id)).where(
            AuditLog.action == "booking.import",
            AuditLog.resource_id == str(batch_220_id),
        )
    )
    assert audit_count == 1

    # Repeating same commit replays with 200 and creates no duplicates
    commit_2 = await client.post(
        "/api/admin/bookings/import/commit",
        json={
            "batchId": str(batch_220_id),
            "contentHash": preview_220["contentHash"],
            "rows": rows_220,
            "confirmDuplicates": False,
        },
        headers=ops_headers,
    )
    assert commit_2.status_code == 200
    assert commit_2.headers.get("cache-control") == "no-store"
    res_2 = commit_2.json()
    assert res_2["replayed"] is True
    assert len(res_2["created"]) == 220
    assert {item["publicReference"] for item in res_2["created"]} == refs_1

    total_bookings = await db_session.scalar(
        select(func.count(Booking.id)).where(Booking.batch_id == batch_220_id)
    )
    assert total_bookings == 220

    # 221-row file on a fresh 220-seat batch
    lines_221 = ["Name,Phone,Seats"] + [
        f"Student {i},98451{i:05d},1" for i in range(10000, 10221)
    ]
    prev_221 = await client.post(
        "/api/admin/bookings/import/preview",
        data={"batch_id": str(batch_221_id)},
        files={"file": ("batch221.csv", "\n".join(lines_221).encode("utf-8"), "text/csv")},
        headers=ops_headers,
    )
    assert prev_221.status_code == 200
    preview_221 = prev_221.json()
    assert preview_221["fitsCapacity"] is False

    commit_221 = await client.post(
        "/api/admin/bookings/import/commit",
        json={
            "batchId": str(batch_221_id),
            "contentHash": preview_221["contentHash"],
            "rows": _valid_rows_from_preview(preview_221),
            "confirmDuplicates": False,
        },
        headers=ops_headers,
    )
    assert commit_221.status_code == 409
    assert "Nothing was imported." in commit_221.json()["error"]["message"]
    assert "Row 222:" in commit_221.json()["error"]["message"]

    db_session.expire_all()
    zero_count = await db_session.scalar(
        select(func.count(Booking.id)).where(Booking.batch_id == batch_221_id)
    )
    assert zero_count == 0
    batch_221_after = await db_session.get(Batch, batch_221_id)
    assert batch_221_after is not None
    assert batch_221_after.booked_seats == 0


@pytest.mark.asyncio
async def test_hash_mismatch_batch_scoping_and_trek_leader_forbidden(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _trip1, batch_a = await _seed_no_pkg_trip_and_batch(db_session, slug_suffix="hasha")
    _trip2, batch_b = await _seed_no_pkg_trip_and_batch(db_session, slug_suffix="hashb")
    ops_headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.OPERATIONS_MANAGER)
    leader_headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.TREK_LEADER)

    csv_bytes = b"Name,Phone,Seats\nArun Kumar,9845012345,1\n"

    # Trek leader gets 403 on bulk import endpoints
    r_leader_prev = await client.post(
        "/api/admin/bookings/import/preview",
        data={"batch_id": str(batch_a.id)},
        files={"file": ("a.csv", csv_bytes, "text/csv")},
        headers=leader_headers,
    )
    assert r_leader_prev.status_code == 403

    r_a = await client.post(
        "/api/admin/bookings/import/preview",
        data={"batch_id": str(batch_a.id)},
        files={"file": ("a.csv", csv_bytes, "text/csv")},
        headers=ops_headers,
    )
    r_b = await client.post(
        "/api/admin/bookings/import/preview",
        data={"batch_id": str(batch_b.id)},
        files={"file": ("a.csv", csv_bytes, "text/csv")},
        headers=ops_headers,
    )
    assert r_a.status_code == 200
    assert r_b.status_code == 200
    assert r_a.json()["contentHash"] != r_b.json()["contentHash"]

    rows = _valid_rows_from_preview(r_a.json())
    rows[0]["leadName"] = "Tampered Name"
    r_tampered = await client.post(
        "/api/admin/bookings/import/commit",
        json={
            "batchId": str(batch_a.id),
            "contentHash": r_a.json()["contentHash"],
            "rows": rows,
            "confirmDuplicates": False,
        },
        headers=ops_headers,
    )
    assert r_tampered.status_code == 409
    assert "changed after preview" in r_tampered.json()["error"]["message"].lower()

    r_leader_commit = await client.post(
        "/api/admin/bookings/import/commit",
        json={
            "batchId": str(batch_a.id),
            "contentHash": r_a.json()["contentHash"],
            "rows": _valid_rows_from_preview(r_a.json()),
            "confirmDuplicates": False,
        },
        headers=leader_headers,
    )
    assert r_leader_commit.status_code == 403


@pytest.mark.asyncio
async def test_roster_parse_xlsx_unicode_blanks_and_limit(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    leader_headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.TREK_LEADER)

    good_xlsx = _build_xlsx(
        [
            ["Full name"],
            ["Anaswara Ráj"],
            [""],
            ["മലയാളം പേര്"],
            ["A"],
        ]
    )
    resp = await client.post(
        "/api/admin/imports/roster-parse",
        files={"file": ("roster.xlsx", good_xlsx, _XLSX_MIME)},
        headers=leader_headers,
    )
    assert resp.status_code == 200
    assert resp.headers.get("cache-control") == "no-store"
    data = resp.json()
    assert data["names"] == ["Anaswara Ráj", "മലയാളം പേര്"]
    assert len(data["errors"]) == 1
    assert data["errors"][0]["rowNumber"] == 5

    # 500 names exceeds max 499
    too_many = _build_xlsx([["Full name"], *[[f"Traveller {i}"] for i in range(500)]])
    resp_500 = await client.post(
        "/api/admin/imports/roster-parse",
        files={"file": ("roster500.xlsx", too_many, _XLSX_MIME)},
        headers=leader_headers,
    )
    assert resp_500.status_code == 422
    assert resp_500.json()["error"]["code"] == "import_too_large"
