import pytest
from httpx import AsyncClient


@pytest.mark.asyncio
async def test_unknown_route_returns_error_envelope(client: AsyncClient) -> None:
    response = await client.get("/api/does-not-exist")

    assert response.status_code == 404
    assert response.json() == {"error": {"code": "not_found", "message": "Resource not found."}}


@pytest.mark.asyncio
async def test_wrong_method_returns_error_envelope_and_allow_header(
    client: AsyncClient,
) -> None:
    response = await client.delete("/health")

    assert response.status_code == 405
    body = response.json()
    assert body["error"]["code"] == "method_not_allowed"
    assert "detail" not in body
    assert "GET" in response.headers["allow"]


@pytest.mark.asyncio
async def test_app_errors_keep_their_specific_code(client: AsyncClient) -> None:
    response = await client.get("/api/public/trips/no-such-trip")

    assert response.status_code == 404
    assert response.json()["error"]["code"] == "not_found"


@pytest.mark.asyncio
async def test_custom_validator_errors_return_422_without_echoing_input(
    client: AsyncClient,
) -> None:
    response = await client.post(
        "/api/admin/auth/login",
        json={"email": "not-an-email", "password": "SuperSecret123!"},
    )

    assert response.status_code == 422
    body = response.json()
    assert body["error"]["code"] == "validation_error"
    assert body["error"]["details"][0]["loc"] == ["body", "email"]
    assert set(body["error"]["details"][0]) == {"type", "loc", "msg"}
    assert "SuperSecret123!" not in response.text
    assert "not-an-email" not in response.text
