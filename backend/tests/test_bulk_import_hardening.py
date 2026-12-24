"""Regression tests for the bulk-import review fixes (key namespace, replay, phones, files)."""

from __future__ import annotations

import io
import zipfile

import pytest
from httpx import AsyncClient
from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import AdminRoleSlug, Batch, Booking
from tests.test_bulk_booking_import import _seed_no_pkg_trip_and_batch, _valid_rows_from_preview
from tests.test_promo_codes import _auth_headers

PREVIEW = "/api/admin/bookings/import/preview"
COMMIT = "/api/admin/bookings/import/commit"


async def _preview(client: AsyncClient, headers: dict, batch: Batch, body: bytes, name: str):
    return await client.post(
        PREVIEW,
        data={"batch_id": str(batch.id)},
        files={"file": (name, body, "application/octet-stream")},
        headers=headers,
    )


@pytest.mark.asyncio
async def test_public_checkout_cannot_use_the_import_key_prefix(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _trip, batch = await _seed_no_pkg_trip_and_batch(db_session, total_seats=10)
    res = await client.post(
        "/api/public/bookings",
        headers={"Idempotency-Key": "import:" + "a" * 40 + ":2"},
        json={
            "batchId": str(batch.id),
            "seatCount": 1,
            "leadName": "Public Buyer",
            "leadEmail": "buyer@example.com",
            "leadPhone": "+919845011225",
        },
    )
    assert res.status_code == 422, res.text


@pytest.mark.asyncio
async def test_repeated_row_numbers_are_rejected(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _trip, batch = await _seed_no_pkg_trip_and_batch(db_session, total_seats=10)
    ops = await _auth_headers(db_session, role_slug=AdminRoleSlug.OPERATIONS_MANAGER)
    prev = await _preview(client, ops, batch, b"Name,Phone\nAsha K,9845011301\n", "a.csv")
    assert prev.status_code == 200, prev.text
    row = _valid_rows_from_preview(prev.json())[0]
    res = await client.post(
        COMMIT,
        json={"batchId": str(batch.id), "contentHash": "0" * 64, "rows": [row, dict(row)]},
        headers=ops,
    )
    assert res.status_code == 422, res.text


@pytest.mark.asyncio
async def test_replay_refuses_a_partly_matching_earlier_import(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _trip, batch = await _seed_no_pkg_trip_and_batch(db_session, total_seats=10)
    ops = await _auth_headers(db_session, role_slug=AdminRoleSlug.OPERATIONS_MANAGER)
    csv_body = b"Name,Phone\nAsha K,9845011311\nBinu M,9845011312\n"
    preview = (await _preview(client, ops, batch, csv_body, "b.csv")).json()
    body = {
        "batchId": str(batch.id),
        "contentHash": preview["contentHash"],
        "rows": _valid_rows_from_preview(preview),
    }
    first = await client.post(COMMIT, json=body, headers=ops)
    assert first.status_code == 201, first.text

    # A matching replay returns the same bookings.
    again = await client.post(COMMIT, json=body, headers=ops)
    assert again.status_code == 200, again.text
    assert again.json()["replayed"] is True
    assert len(again.json()["created"]) == 2

    # If one booking no longer carries its import key, the replay must not pretend success.
    row3 = f"import:{preview['contentHash'][:40]}:3"
    await db_session.execute(
        update(Booking).where(Booking.idempotency_key == row3).values(idempotency_key=None)
    )
    await db_session.commit()
    partial = await client.post(COMMIT, json=body, headers=ops)
    assert partial.status_code == 409, partial.text
    count = (
        await db_session.execute(select(func.count()).where(Booking.batch_id == batch.id))
    ).scalar_one()
    assert count == 2


@pytest.mark.asyncio
async def test_duplicate_check_matches_phones_saved_in_other_formats(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _trip, batch = await _seed_no_pkg_trip_and_batch(db_session, total_seats=10)
    ops = await _auth_headers(db_session, role_slug=AdminRoleSlug.OPERATIONS_MANAGER)
    existing = await client.post(
        "/api/admin/bookings/offline",
        json={
            "batchId": str(batch.id),
            "bookingSource": "WHATSAPP",
            "seatCount": 1,
            "leadName": "Typed Locally",
            "leadPhone": "98450 11321",
            "amountPaidInr": 0,
            "paymentMethod": "UPI_DIRECT",
        },
        headers=ops,
    )
    assert existing.status_code == 201, existing.text
    ref = existing.json()["publicReference"]
    prev = await _preview(client, ops, batch, b"Name,Phone\nSame Person,+919845011321\n", "c.csv")
    assert prev.status_code == 200, prev.text
    warnings = prev.json()["rows"][0]["warnings"]
    assert any(ref in w for w in warnings), warnings


def _zip_bomb_xlsx() -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as archive:
        archive.writestr("[Content_Types].xml", "<Types/>")
        archive.writestr("xl/worksheets/sheet1.xml", b"\0" * (30 * 1024 * 1024))
    return buf.getvalue()


@pytest.mark.asyncio
async def test_damaged_and_expanding_files_get_a_clear_422(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _trip, batch = await _seed_no_pkg_trip_and_batch(db_session, total_seats=10)
    ops = await _auth_headers(db_session, role_slug=AdminRoleSlug.OPERATIONS_MANAGER)

    bomb = _zip_bomb_xlsx()
    assert len(bomb) < 2 * 1024 * 1024
    res = await _preview(client, ops, batch, bomb, "big.xlsx")
    assert res.status_code == 422, res.text
    assert res.json()["error"]["code"] == "import_too_large"

    damaged = io.BytesIO()
    with zipfile.ZipFile(damaged, "w") as archive:
        archive.writestr("[Content_Types].xml", "not xml at all <<<")
        archive.writestr("xl/workbook.xml", "<broken")
    res = await _preview(client, ops, batch, damaged.getvalue(), "damaged.xlsx")
    assert res.status_code == 422, res.text

    huge_field = b'Name,Phone\n"' + b"a" * 200_000 + b'",9845011331\n'
    res = await _preview(client, ops, batch, huge_field, "quote.csv")
    assert res.status_code == 422, res.text
