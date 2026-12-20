"""Private quotation links: what customers can see and do, and what they cannot."""

from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from httpx import AsyncClient
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.clock import today_ist
from app.models import AdminNotification, AdminRoleSlug, Quotation, QuotationEvent
from tests.test_quotation_issue import OPTIONS, URL, _create, _payload, _setup, _status
from tests.test_rbac_team import _make_admin

PUBLIC = "/api/quotations"


async def _shared(
    client: AsyncClient, db: AsyncSession, **changes: Any
) -> tuple[dict[str, Any], str, dict[str, str]]:
    trip, batch, headers = await _setup(db)
    quote = await _create(
        client, headers, _payload(trip, batch, customerPhone="9833300001", **changes)
    )
    assert (await _status(client, headers, quote["id"], status="SENT")).status_code == 200
    res = await client.post(f"{URL}/{quote['id']}/share", headers=headers)
    assert res.status_code == 200, res.text
    path = res.json()["path"]
    assert path.startswith("/quotation#")
    return quote, path.split("#")[1], headers


async def _open(client: AsyncClient, token: str) -> Any:
    return await client.post(f"{PUBLIC}/open", json={"token": token})


def _accept(token: str, **changes: Any) -> dict[str, Any]:
    return {"token": token, "revision": 1, "name": "Meera Nair", "agreed": True, **changes}


@pytest.mark.asyncio
async def test_link_needs_a_sent_quotation_and_stores_only_a_hash(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    trip, batch, headers = await _setup(db_session)
    quote = await _create(client, headers, _payload(trip, batch))
    assert (await client.post(f"{URL}/{quote['id']}/share", headers=headers)).status_code == 409
    await _status(client, headers, quote["id"], status="SENT")
    token = (
        (await client.post(f"{URL}/{quote['id']}/share", headers=headers))
        .json()["path"]
        .split("#")[1]
    )
    row = await db_session.scalar(select(Quotation))
    assert row is not None and row.share_token_hash
    assert token not in row.share_token_hash

    _, finance = await _make_admin(db_session, AdminRoleSlug.FINANCE_MANAGER)
    assert (await client.post(f"{URL}/{quote['id']}/share", headers=finance)).status_code == 403


@pytest.mark.asyncio
async def test_customer_sees_the_issued_copy_without_internal_details(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    quote, token, headers = await _shared(client, db_session)
    res = await _open(client, token)
    assert res.status_code == 200
    assert res.headers["cache-control"] == "no-store"
    body = res.json()
    assert body["state"] == "OPEN"
    assert body["document"]["options"][0]["totalInr"] == 10_000
    assert "SECRET SUPPLIER" not in res.text
    assert "9833300001" not in res.text
    assert quote["id"] not in res.text

    pdf = await client.post(f"{PUBLIC}/pdf", json={"token": token})
    issued = await client.get(f"{URL}/{quote['id']}/quotation.pdf", headers=headers)
    assert pdf.content == issued.content

    await _open(client, token)
    shown = (await client.get(f"{URL}/{quote['id']}", headers=headers)).json()
    assert shown["activity"]["openCount"] == 1  # a reload is not a second visit
    assert shown["activity"]["downloadCount"] == 1


@pytest.mark.asyncio
async def test_replaced_removed_expired_and_unknown_links_all_look_the_same(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    quote, first, headers = await _shared(client, db_session)
    again = await client.post(f"{URL}/{quote['id']}/share", headers=headers)
    second = again.json()["path"].split("#")[1]
    assert (await _open(client, second)).status_code == 200
    answers = [await _open(client, first), await _open(client, "x" * 43)]

    row = await db_session.scalar(select(Quotation))
    assert row is not None
    row.share_expires_at = datetime.now(UTC) - timedelta(minutes=1)
    await db_session.commit()
    answers.append(await _open(client, second))
    row.share_expires_at = datetime.now(UTC) + timedelta(days=1)
    await db_session.commit()
    assert (
        await client.post(f"{URL}/{quote['id']}/unshare", headers=headers)
    ).status_code == 204
    answers.append(await _open(client, second))
    answers.append(await client.post(f"{PUBLIC}/accept", json=_accept(second)))
    assert {a.status_code for a in answers} == {404}
    assert len({a.json()["error"]["message"] for a in answers}) == 1


@pytest.mark.asyncio
async def test_customer_accepts_one_option_once(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    quote, token, headers = await _shared(client, db_session, items=[], options=OPTIONS)
    assert (
        await client.post(f"{PUBLIC}/accept", json=_accept(token))
    ).status_code == 422  # which option?
    assert (
        await client.post(f"{PUBLIC}/accept", json=_accept(token, optionKey="A", agreed=False))
    ).status_code == 422

    done = await client.post(f"{PUBLIC}/accept", json=_accept(token, optionKey="A"))
    assert done.status_code == 200
    assert (done.json()["state"], done.json()["acceptedOptionKey"]) == ("ACCEPTED", "A")
    repeat = await client.post(f"{PUBLIC}/accept", json=_accept(token, optionKey="A"))
    assert repeat.status_code == 200
    other = await client.post(f"{PUBLIC}/accept", json=_accept(token, optionKey="B"))
    assert other.status_code == 409

    accepted = await db_session.scalar(
        select(func.count(QuotationEvent.id)).where(QuotationEvent.kind == "ACCEPTED")
    )
    assert accepted == 1
    shown = (await client.get(f"{URL}/{quote['id']}", headers=headers)).json()
    assert (shown["status"], shown["totalInr"]) == ("ACCEPTED", 10_000)
    note = await db_session.scalar(select(AdminNotification))
    assert note is not None and note.tab == "quotations"
    assert "Meera" not in note.title


@pytest.mark.asyncio
async def test_expired_quotation_cannot_be_accepted_but_can_be_asked_about(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _, token, _ = await _shared(client, db_session)
    row = await db_session.scalar(select(Quotation))
    assert row is not None
    row.valid_until = today_ist() - timedelta(days=1)
    await db_session.commit()
    assert (await _open(client, token)).json()["state"] == "EXPIRED"
    assert (await client.post(f"{PUBLIC}/accept", json=_accept(token))).status_code == 409
    asked = await client.post(
        f"{PUBLIC}/request-changes",
        json={"token": token, "revision": 1, "message": "Can you extend this?"},
    )
    assert asked.status_code == 200
    assert asked.json()["changeRequestedAt"]


@pytest.mark.asyncio
async def test_change_request_then_revision(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    quote, token, headers = await _shared(client, db_session)
    ask = {"token": token, "revision": 1, "message": "  One more night, please.  "}
    assert (await client.post(f"{PUBLIC}/request-changes", json=ask)).status_code == 200
    url = f"{URL}/{quote['id']}"
    shown = (await client.get(url, headers=headers)).json()
    assert shown["activity"]["changeRequest"] == "One more night, please."

    await client.post(f"{url}/revise", headers=headers)
    seen = (await _open(client, token)).json()
    assert (seen["state"], seen["document"]["revision"]) == ("UPDATING", 1)
    assert (await client.post(f"{PUBLIC}/accept", json=_accept(token))).status_code == 409

    await client.patch(url, json={"discountInr": 500}, headers=headers)
    await _status(client, headers, quote["id"], status="SENT")
    seen = (await _open(client, token)).json()
    assert (seen["state"], seen["document"]["revision"]) == ("OPEN", 2)
    # Still looking at revision 1: the customer must reload before accepting.
    stale = await client.post(f"{PUBLIC}/accept", json=_accept(token))
    assert stale.status_code == 409
    assert "Reload" in stale.text
    assert (
        await client.post(f"{PUBLIC}/accept", json=_accept(token, revision=2))
    ).status_code == 200
    events = (await client.get(f"{url}/events", headers=headers)).json()
    assert {e["kind"] for e in events} == {"OPENED", "CHANGES_REQUESTED", "ACCEPTED"}


@pytest.mark.asyncio
async def test_replies_are_rate_limited(client: AsyncClient, db_session: AsyncSession) -> None:
    _, token, _ = await _shared(client, db_session)
    ask = {"token": token, "revision": 1, "message": "Please call me."}
    codes = [
        (await client.post(f"{PUBLIC}/request-changes", json=ask)).status_code for _ in range(11)
    ]
    assert codes[:10] == [200] * 10
    assert codes[10] == 429


@pytest.mark.asyncio
async def test_analytics_count_each_quotation_once(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    quote, token, headers = await _shared(client, db_session)
    url = f"{URL}/analytics"
    start = (await client.get(url, headers=headers)).json()
    assert (start["sent"], start["opened"], start["accepted"]) == (1, 0, 0)
    assert start["medianHoursToOpen"] is None

    await _open(client, token)
    for _ in range(2):
        await client.post(f"{PUBLIC}/pdf", json={"token": token})
    await client.post(
        f"{PUBLIC}/request-changes",
        json={"token": token, "revision": 1, "message": "Please add a rest day."},
    )
    assert (await client.post(f"{PUBLIC}/accept", json=_accept(token))).status_code == 200
    done = (await client.get(url, headers=headers)).json()
    assert {k: done[k] for k in ("sent", "opened", "downloaded", "changesRequested")} == {
        "sent": 1,
        "opened": 1,
        "downloaded": 1,
        "changesRequested": 1,
    }
    assert (done["accepted"], done["acceptedOnline"]) == (1, 1)
    assert done["acceptedTotalInr"] == quote["totalInr"]
    assert done["medianHoursToAccept"] == 0.0

    assert (await client.get(url, headers=headers, params={"days": 0})).status_code == 422
    _, finance = await _make_admin(db_session, AdminRoleSlug.FINANCE_MANAGER)
    assert (await client.get(url, headers=finance)).status_code == 403
