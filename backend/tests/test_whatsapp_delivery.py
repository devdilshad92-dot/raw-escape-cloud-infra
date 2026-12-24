"""Automated WhatsApp sends: send once, signed Meta delivery updates and STOP replies."""

import hashlib
import hmac
import json
from collections.abc import Generator
from typing import Any

import pytest
from httpx import AsyncClient
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.integrations.whatsapp.client import NotificationResult
from app.models import Customer, MessageLog, WebhookEvent
from app.services.follow_up_consent import has_opted_out
from app.services.outbound_messages import send_once
from app.services.waitlist import notify_waitlist_for_batch
from tests.test_promo_codes import _batch
from tests.test_waitlist import FakeNotifier, _entry

URL = "/api/webhooks/whatsapp"
SECRET = "meta_app_secret_for_tests"


@pytest.fixture
def meta_on(monkeypatch: pytest.MonkeyPatch) -> Generator[None, None, None]:
    monkeypatch.setenv("WHATSAPP_APP_SECRET", SECRET)
    monkeypatch.setenv("WHATSAPP_WEBHOOK_VERIFY_TOKEN", "verify-me")
    get_settings.cache_clear()
    yield
    get_settings.cache_clear()


def _signed(body: dict[str, Any]) -> tuple[bytes, dict[str, str]]:
    raw = json.dumps(body).encode()
    digest = hmac.new(SECRET.encode(), raw, hashlib.sha256).hexdigest()
    return raw, {"X-Hub-Signature-256": f"sha256={digest}", "Content-Type": "application/json"}


def _payload(*, statuses: list[dict] | None = None, messages: list[dict] | None = None) -> dict:
    value: dict[str, Any] = {"messaging_product": "whatsapp"}
    if statuses is not None:
        value["statuses"] = statuses
    if messages is not None:
        value["messages"] = messages
    return {
        "object": "whatsapp_business_account",
        "entry": [{"id": "waba", "changes": [{"field": "messages", "value": value}]}],
    }


async def _post(client: AsyncClient, body: dict) -> dict:
    raw, headers = _signed(body)
    res = await client.post(URL, content=raw, headers=headers)
    assert res.status_code == 200, res.text
    return res.json()


class _Counting:
    def __init__(self, message_id: str | None = "wamid.TEST1") -> None:
        self.calls = 0
        self.message_id = message_id

    async def __call__(self) -> NotificationResult:
        self.calls += 1
        return NotificationResult(
            sent=True, channel="whatsapp", template_name="t", provider_message_id=self.message_id
        )


@pytest.mark.asyncio
async def test_webhook_is_off_until_configured(client: AsyncClient) -> None:
    raw, headers = _signed(_payload(statuses=[]))
    assert (await client.post(URL, content=raw, headers=headers)).status_code == 404
    query = {"hub.mode": "subscribe", "hub.verify_token": "x", "hub.challenge": "1"}
    assert (await client.get(URL, params=query)).status_code == 404


@pytest.mark.asyncio
async def test_subscription_check_and_signature(client: AsyncClient, meta_on: None) -> None:
    query = {"hub.mode": "subscribe", "hub.verify_token": "verify-me", "hub.challenge": "8812"}
    ok = await client.get(URL, params=query)
    assert ok.status_code == 200 and ok.text == "8812"
    bad = await client.get(URL, params={**query, "hub.verify_token": "nope"})
    assert bad.status_code == 403

    raw, headers = _signed(_payload(statuses=[]))
    forged = {**headers, "X-Hub-Signature-256": "sha256=" + "0" * 64}
    assert (await client.post(URL, content=raw, headers=forged)).status_code == 401
    missing = {"Content-Type": "application/json"}
    assert (await client.post(URL, content=raw, headers=missing)).status_code == 401
    # The signature covers the exact bytes: re-encoding the same JSON breaks it.
    tampered = json.dumps(json.loads(raw), indent=2).encode()
    assert (await client.post(URL, content=tampered, headers=headers)).status_code == 401


@pytest.mark.asyncio
async def test_send_once_never_sends_a_key_twice(db_session: AsyncSession) -> None:
    send = _Counting()
    row, sent_now = await send_once(db_session, key="test:one", send=send)
    assert sent_now and send.calls == 1
    assert (row.status, row.provider_message_id, row.delivery_status) == (
        "SENT",
        "wamid.TEST1",
        "SENT",
    )
    again, sent_again = await send_once(db_session, key="test:one", send=send)
    assert not sent_again and send.calls == 1 and again.id == row.id

    async def skipped() -> NotificationResult:
        return NotificationResult(
            sent=False,
            channel="whatsapp",
            template_name="t",
            skipped_reason="whatsapp_unconfigured",
        )

    async def refused() -> NotificationResult:
        return NotificationResult(
            sent=False, channel="whatsapp", template_name="t", skipped_reason="provider_http_400"
        )

    off, _ = await send_once(db_session, key="test:off", send=skipped)
    down, _ = await send_once(db_session, key="test:down", send=refused)
    assert (off.status, off.failure_code) == ("SKIPPED", "whatsapp_unconfigured")
    assert (down.status, down.failure_code) == ("FAILED", "provider_http_400")


@pytest.mark.asyncio
async def test_waitlist_offer_logs_one_automated_message(db_session: AsyncSession) -> None:
    batch = await _batch(db_session, seats=5)
    await _entry(db_session, batch, "a@example.com", 1, minutes_ago=5)
    notifier = FakeNotifier()
    assert await notify_waitlist_for_batch(db_session, batch.id, notifier=notifier) == 1
    assert await notify_waitlist_for_batch(db_session, batch.id, notifier=notifier) == 0
    rows = (await db_session.scalars(select(MessageLog))).all()
    assert len(rows) == 1 and len(notifier.sent) == 1
    assert rows[0].status == "SENT" and rows[0].idempotency_key.startswith("waitlist_offer:")


@pytest.mark.asyncio
async def test_delivery_updates_move_forward_once(
    client: AsyncClient, db_session: AsyncSession, meta_on: None
) -> None:
    row, _ = await send_once(db_session, key="test:delivery", send=_Counting("wamid.D1"))
    row_id = row.id

    def status(state: str, ts: int, **extra: Any) -> dict:
        return {
            "id": "wamid.D1",
            "status": state,
            "timestamp": str(ts),
            "recipient_id": "91",
            **extra,
        }

    first = await _post(client, _payload(statuses=[status("delivered", 1_800_000_000)]))
    assert first["applied"] == 1
    repeat = await _post(client, _payload(statuses=[status("delivered", 1_800_000_000)]))
    assert repeat["duplicates"] == 1 and repeat["applied"] == 0
    read = await _post(client, _payload(statuses=[status("read", 1_800_000_100)]))
    assert read["applied"] == 1
    # Late or out of order: neither "sent" nor "failed" may undo "read".
    late = await _post(
        client,
        _payload(
            statuses=[
                status("sent", 1_799_999_000),
                status("failed", 1_800_000_200, errors=[{"code": 131026}]),
            ]
        ),
    )
    assert late["applied"] == 0 and late["ignored"] == 2
    unknown = await _post(client, _payload(statuses=[{"id": "wamid.OTHER", "status": "read"}]))
    assert unknown["ignored"] == 1

    fresh = await db_session.get(MessageLog, row_id, populate_existing=True)
    assert fresh.delivery_status == "READ" and fresh.failure_code is None

    other, _ = await send_once(db_session, key="test:fail", send=_Counting("wamid.F1"))
    failed = await _post(
        client,
        _payload(
            statuses=[
                {
                    "id": "wamid.F1",
                    "status": "failed",
                    "timestamp": "1800000000",
                    "errors": [{"code": 131026, "title": "Undeliverable"}],
                }
            ]
        ),
    )
    assert failed["applied"] == 1
    other = await db_session.get(MessageLog, other.id, populate_existing=True)
    assert (other.delivery_status, other.failure_code) == ("FAILED", "meta_131026")


@pytest.mark.asyncio
async def test_stop_reply_opts_the_customer_out_without_storing_text(
    client: AsyncClient, db_session: AsyncSession, meta_on: None
) -> None:
    customer = Customer(phone="+919800055501", full_name="Stop Person", marketing_consent=True)
    db_session.add(customer)
    await db_session.commit()
    customer_id = customer.id

    stop = {
        "from": "919800055501",
        "id": "wamid.IN1",
        "timestamp": "1800000000",
        "type": "text",
        "text": {"body": "  stop "},
    }
    hello = {
        "from": "919800055501",
        "id": "wamid.IN2",
        "type": "text",
        "text": {"body": "Is the Kedarkantha trek full?"},
    }
    result = await _post(client, _payload(messages=[stop, hello]))
    assert result["optedOut"] == 1 and result["ignored"] == 1
    again = await _post(client, _payload(messages=[stop]))
    assert again["duplicates"] == 1 and again["optedOut"] == 0

    fresh = await db_session.get(Customer, customer_id, populate_existing=True)
    assert fresh.marketing_consent is False and has_opted_out(fresh)
    events = (
        await db_session.scalars(select(WebhookEvent).where(WebhookEvent.provider == "whatsapp"))
    ).all()
    assert {e.event_type for e in events} == {"message.stop", "message.other"}
    # Only ids, types and hashes are kept, never what the person wrote.
    dumped = json.dumps([[e.event_id, e.event_type, e.payload_sha256, e.status] for e in events])
    assert "Kedarkantha" not in dumped and "stop " not in dumped
    assert await db_session.scalar(select(func.count()).select_from(MessageLog)) == 0
