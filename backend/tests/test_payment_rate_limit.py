import pytest
from httpx import AsyncClient

from app.core.config import get_settings


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "path",
    [
        "/api/public/payments/order",
        "/api/public/payments/verify",
        "/api/public/bookings/RE-NOPE0001/addons/order",
        "/api/public/bookings/RE-NOPE0001/addons/verify",
    ],
)
async def test_payment_and_addon_calls_are_rate_limited(client: AsyncClient, path: str) -> None:
    limit = get_settings().payment_rate_limit_max_attempts
    for _ in range(limit):
        res = await client.post(path, json={})
        assert res.status_code != 429
    blocked = await client.post(path, json={})
    assert blocked.status_code == 429
    assert "retry-after" in {k.lower() for k in blocked.headers}
