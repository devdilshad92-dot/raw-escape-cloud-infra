"""Issued quotations: frozen copies, options, payment schedule, revisions and designs."""

import uuid
from datetime import timedelta
from pathlib import Path
from typing import Any

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.clock import today_ist
from app.core.exceptions import ConflictError
from app.models import AdminRoleSlug, Quotation, QuotationVersion, SiteSettings
from app.schemas.quotation_document import QuotationDocument
from app.services import quotation_documents, quotations
from app.services.brochure import renderer
from app.services.brochure.quotation import quotation_view
from app.services.brochure.service import quotation_pdf
from tests.test_offline_bookings_and_exports import _seed_trip_and_batch
from tests.test_rbac_team import _make_admin

URL = "/api/admin/quotations"


async def _setup(db: AsyncSession) -> tuple[Any, Any, dict[str, str]]:
    trip, batch = await _seed_trip_and_batch(db, total_seats=10)
    batch.start_date = today_ist() + timedelta(days=12)
    batch.end_date = today_ist() + timedelta(days=14)
    trip.hotel_details = [
        {"city": "Kaza", "nights": 2, "propertyName": "SECRET SUPPLIER", "propertyCategory": "Camp"}
    ]
    db.add(
        SiteSettings(
            site_title="Raw Escape",
            contact_email="hello@example.com",
            contact_phone="+910000000000",
            brochure_cancellation_policy={"intro": "Refund rules apply.", "items": ["50% back."]},
        )
    )
    await db.commit()
    _, headers = await _make_admin(db, AdminRoleSlug.OPERATIONS_MANAGER)
    return trip, batch, headers


def _payload(trip: Any, batch: Any = None, **changes: Any) -> dict[str, Any]:
    return {
        "customerName": "Meera",
        "tripId": str(trip.id),
        "batchId": str(batch.id) if batch else None,
        "seatCount": 2,
        "items": [{"label": "Trek fee", "quantity": 2, "unitAmountInr": 5000}],
        "validUntil": str(today_ist() + timedelta(days=5)),
        **changes,
    }


OPTIONS = [
    {"name": "Classic", "items": [{"label": "Tent", "quantity": 2, "unitAmountInr": 5000}]},
    {
        "name": "Comfort",
        "description": "Homestays in place of tents",
        "recommended": True,
        "items": [{"label": "Homestay", "quantity": 2, "unitAmountInr": 8000}],
        "discountInr": 1000,
    },
]


async def _create(client: AsyncClient, headers: dict[str, str], payload: dict[str, Any]) -> Any:
    res = await client.post(URL, json=payload, headers=headers)
    assert res.status_code == 201, res.text
    return res.json()


async def _status(
    client: AsyncClient, headers: dict[str, str], quote_id: str, **body: Any
) -> Any:
    return await client.post(f"{URL}/{quote_id}/status", json=body, headers=headers)


@pytest.mark.asyncio
async def test_sent_quotation_keeps_its_copy_when_everything_else_changes(
    client: AsyncClient, db_session: AsyncSession, private_files: Path
) -> None:
    trip, batch, headers = await _setup(db_session)
    quote = await _create(client, headers, _payload(trip, batch))
    assert quote["versions"] == []
    assert (await _status(client, headers, quote["id"], status="SENT")).status_code == 200

    first = await client.get(f"{URL}/{quote['id']}/quotation.pdf", headers=headers)
    stored = [p for p in private_files.rglob("*.pdf")]
    assert len(stored) == 1
    assert first.content == stored[0].read_bytes()

    version = await db_session.scalar(select(QuotationVersion))
    assert version is not None
    document = QuotationDocument.model_validate(version.document)
    assert document.options[0].total_inr == 10_000
    assert document.stays[0].category == "Camp"
    assert "SECRET SUPPLIER" not in str(version.document)

    trip.title = "Renamed trek"
    trip.base_price_inr = 1
    batch.start_date = today_ist() + timedelta(days=40)
    batch.end_date = today_ist() + timedelta(days=41)
    await db_session.commit()
    again = await client.get(f"{URL}/{quote['id']}/quotation.pdf", headers=headers)
    assert again.content == first.content
    shown = (await client.get(f"{URL}/{quote['id']}", headers=headers)).json()
    assert [v["revision"] for v in shown["versions"]] == [1]
    assert shown["versions"][0]["pdfSizeBytes"] == len(first.content)


@pytest.mark.asyncio
async def test_issued_copy_is_protected_and_tampering_is_noticed(
    client: AsyncClient, db_session: AsyncSession, private_files: Path
) -> None:
    trip, batch, headers = await _setup(db_session)
    quote = await _create(client, headers, _payload(trip, batch))
    await _status(client, headers, quote["id"], status="SENT")

    stored = next(private_files.rglob("*.pdf"))
    stored.write_bytes(b"%PDF-1.7 something else")
    res = await client.get(f"{URL}/{quote['id']}/quotation.pdf", headers=headers)
    assert res.status_code == 500
    assert res.json()["error"]["code"] == "document_mismatch"

    version = await db_session.scalar(select(QuotationVersion))
    assert version is not None
    version.total_inr = 1
    with pytest.raises(ValueError, match="cannot be changed"):
        await db_session.flush()
    await db_session.rollback()


@pytest.mark.asyncio
async def test_storage_failure_means_the_quotation_is_not_sent(
    client: AsyncClient, db_session: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    trip, batch, headers = await _setup(db_session)
    quote = await _create(client, headers, _payload(trip, batch))

    class Broken:
        async def save(self, key: str, data: bytes, content_type: str) -> None:
            raise OSError("disk full")

    monkeypatch.setattr(quotation_documents, "get_private_storage", lambda: Broken())
    res = await _status(client, headers, quote["id"], status="SENT")
    assert res.status_code == 503
    shown = (await client.get(f"{URL}/{quote['id']}", headers=headers)).json()
    assert shown["status"] == "DRAFT"
    assert shown["versions"] == []


@pytest.mark.asyncio
async def test_an_edit_during_sending_cancels_it_and_removes_the_file(
    client: AsyncClient,
    db_session: AsyncSession,
    private_files: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    trip, batch, headers = await _setup(db_session)
    quote = await _create(client, headers, _payload(trip, batch))
    admin, _ = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)
    real_issue = quotations.issue_version

    async def edited_meanwhile(db: AsyncSession, quotation: Quotation, **kwargs: Any) -> Any:
        result = await real_issue(db, quotation, **kwargs)
        quotation.updated_at = quotation.updated_at + timedelta(seconds=5)
        await db.commit()
        return result

    monkeypatch.setattr(quotations, "issue_version", edited_meanwhile)
    with pytest.raises(ConflictError, match="changed while"):
        await quotations._send_quotation(db_session, uuid.UUID(quote["id"]), admin=admin)
    assert list(private_files.rglob("*.pdf")) == []
    assert await db_session.scalar(select(QuotationVersion.id)) is None


@pytest.mark.asyncio
async def test_options_mirror_the_recommended_then_the_accepted_one(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    trip, batch, headers = await _setup(db_session)
    schedule = [
        {"label": "Advance", "percent": 33},
        {"label": "Balance", "percent": 67, "dueDate": str(today_ist() + timedelta(days=9))},
    ]
    quote = await _create(
        client, headers, _payload(trip, batch, items=[], options=OPTIONS, paymentSchedule=schedule)
    )
    assert [(o["key"], o["totalInr"]) for o in quote["options"]] == [("A", 10_000), ("B", 15_000)]
    assert quote["totalInr"] == 15_000
    assert quote["items"][0]["label"] == "Homestay"

    assert (await _status(client, headers, quote["id"], status="SENT")).status_code == 200
    version = await db_session.scalar(select(QuotationVersion))
    assert version is not None
    for option in QuotationDocument.model_validate(version.document).options:
        assert sum(part.amount_inr for part in option.schedule) == option.total_inr

    unnamed = await _status(client, headers, quote["id"], status="ACCEPTED")
    assert unnamed.status_code == 422
    accepted = await _status(client, headers, quote["id"], status="ACCEPTED", optionKey="A")
    body = accepted.json()
    assert body["acceptedOptionKey"] == "A"
    assert body["totalInr"] == 10_000
    assert body["acceptedAt"]


@pytest.mark.asyncio
async def test_bad_options_and_schedules_are_refused(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    trip, batch, headers = await _setup(db_session)
    twice = [{**OPTIONS[0], "recommended": True}, OPTIONS[1]]
    too_cheap = [{**OPTIONS[0], "discountInr": 99_999}, OPTIONS[1]]
    late_first = [
        {"label": "A", "percent": 50, "dueDate": "2030-02-01"},
        {"label": "B", "percent": 50, "dueDate": "2030-01-01"},
    ]
    for change in (
        {"items": []},
        {"options": OPTIONS[:1]},
        {"options": [OPTIONS[0], OPTIONS[0]]},
        {"options": twice},
        {"options": too_cheap},
        {"options": [OPTIONS[0]] * 5},
        {"paymentSchedule": [{"label": "Advance", "percent": 90}]},
        {"paymentSchedule": late_first},
        {"design": "../etc/passwd"},
    ):
        res = await client.post(URL, json=_payload(trip, batch, **change), headers=headers)
        assert res.status_code == 422, change


@pytest.mark.asyncio
async def test_revisions_keep_every_issued_copy(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    trip, batch, headers = await _setup(db_session)
    quote = await _create(client, headers, _payload(trip, batch))
    url = f"{URL}/{quote['id']}"
    assert (await client.post(f"{url}/revise", headers=headers)).status_code == 409
    await _status(client, headers, quote["id"], status="SENT")
    first = (await client.get(f"{url}/quotation.pdf", headers=headers)).content

    revised = (await client.post(f"{url}/revise", headers=headers)).json()
    assert (revised["status"], revised["revision"]) == ("DRAFT", 2)
    changed = await client.patch(url, json={"discountInr": 2000}, headers=headers)
    assert changed.json()["totalInr"] == 8000
    sent = (await _status(client, headers, quote["id"], status="SENT")).json()
    assert [(v["revision"], v["totalInr"]) for v in sent["versions"]] == [(2, 8000), (1, 10_000)]

    old = await client.get(f"{url}/quotation.pdf?revision=1", headers=headers)
    assert old.content == first
    latest = await client.get(f"{url}/quotation.pdf", headers=headers)
    assert latest.content != first
    assert "-r2.pdf" in latest.headers["content-disposition"]
    missing = await client.get(f"{url}/quotation.pdf?revision=9", headers=headers)
    assert missing.status_code == 404

    await _status(client, headers, quote["id"], status="ACCEPTED")
    assert (await client.post(f"{url}/revise", headers=headers)).status_code == 409


@pytest.mark.asyncio
async def test_quotation_sent_before_copies_were_kept_is_marked_as_a_reprint(
    client: AsyncClient, db_session: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    trip, batch, headers = await _setup(db_session)
    quote = await _create(client, headers, _payload(trip, batch))
    row = await db_session.get(Quotation, uuid.UUID(quote["id"]))
    assert row is not None
    row.status = "SENT"
    await db_session.commit()
    seen: dict[str, Any] = {}

    async def capture(_db: AsyncSession, _trip: uuid.UUID, _doc: Any, **state: Any) -> bytes:
        seen.update(state)
        return b"%PDF"

    monkeypatch.setattr(quotation_documents, "quotation_pdf", capture)
    res = await client.get(f"{URL}/{quote['id']}/quotation.pdf", headers=headers)
    assert res.status_code == 200
    assert seen["state_mark"] == "REPRINT"
    assert "may differ" in seen["state_label"]


def _document(**changes: Any) -> QuotationDocument:
    option = {
        "key": "A",
        "name": "Classic",
        "recommended": True,
        "items": [
            {"label": "Trek <b>fee</b>", "quantity": 2, "unitAmountInr": 5000, "amountInr": 10000}
        ],
        "subtotalInr": 10000,
        "discountInr": 0,
        "totalInr": 10000,
        "schedule": [{"label": "Advance", "percent": 100, "amountInr": 10000}],
    }
    base = {
        "reference": "QT-ABCDEFGH",
        "revision": 2,
        "customerName": "Meera <script>",
        "issuedOn": "2026-12-20",
        "validUntil": "2027-01-05",
        "design": "SIMPLE",
        "tripTitle": "Trek",
        "seatCount": 2,
        "options": [option],
        "note": "First line\nSecond line",
        "company": {"name": "Raw Escape"},
    }
    return QuotationDocument.model_validate({**base, **changes})


def test_plain_sheet_escapes_text_and_shows_the_schedule() -> None:
    html = renderer.render_quotation_html(quotation_view(_document(), state_mark="DRAFT"))
    assert "Meera &lt;script&gt;" in html
    assert "Trek &lt;b&gt;fee&lt;/b&gt;" in html
    assert "revision 2" in html
    assert ">DRAFT<" in html
    assert "100%" in html
    assert "does not reserve seats" in html
    assert "GST" not in html


@pytest.mark.parametrize(
    "design", ["emerald_expedition", "alpine_minimal", "signature_editorial"]
)
@pytest.mark.asyncio
async def test_every_design_family_prints_only_the_quoted_price(
    db_session: AsyncSession, monkeypatch: pytest.MonkeyPatch, design: str
) -> None:
    from app.services.brochure import service

    trip, batch, _ = await _setup(db_session)
    trip.base_price_inr = 4321
    await db_session.commit()
    pages: list[str] = []

    async def capture(html: str, profile: str = "standard") -> bytes:
        pages.append(html)
        return b"%PDF"

    monkeypatch.setattr(service, "_to_pdf", capture)
    await quotation_pdf(db_session, trip.id, _document(design=design), state_mark="DRAFT")
    html = pages[0]
    assert "₹10,000" in html
    assert "for 2 travellers" in html
    assert "QT-ABCDEFGH" in html
    assert ">DRAFT<" in html
    assert "4,321" not in html
    assert batch.batch_code not in html
    assert "SECRET SUPPLIER" not in html
    assert "Book now" not in html
    # What the customer accepts must always carry the refund rules.
    assert "Refund rules apply." in html
