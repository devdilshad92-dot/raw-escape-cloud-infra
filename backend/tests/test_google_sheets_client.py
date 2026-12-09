import json
from typing import Any

import httpx
import pytest

from app.integrations.google_sheets import client as sheets

URL = "https://script.google.com/macros/s/AKfycbTEST/exec"
_REAL_CLIENT = httpx.AsyncClient


def _patch_transport(monkeypatch: pytest.MonkeyPatch, handler: Any) -> None:
    def factory(**kwargs: Any) -> httpx.AsyncClient:
        return _REAL_CLIENT(transport=httpx.MockTransport(handler), **kwargs)

    monkeypatch.setattr(sheets.httpx, "AsyncClient", factory)


@pytest.mark.asyncio
async def test_apps_script_redirect_counts_as_accepted_and_is_not_followed(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    seen: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return httpx.Response(302, headers={"Location": "https://evil.example.com/"})

    _patch_transport(monkeypatch, handler)
    assert await sheets.post_lead_row(URL, {"phone": "+919845012345"}) is True
    assert len(seen) == 1
    assert seen[0].method == "POST"
    assert json.loads(seen[0].content) == {"phone": "+919845012345"}


@pytest.mark.asyncio
async def test_server_errors_and_network_failures_are_reported(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _patch_transport(monkeypatch, lambda request: httpx.Response(500))
    assert await sheets.post_lead_row(URL, {}) is False

    def boom(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectTimeout("timeout")

    _patch_transport(monkeypatch, boom)
    assert await sheets.post_lead_row(URL, {}) is False
