from unittest.mock import AsyncMock

import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.main import app


@pytest.mark.asyncio
async def test_health_ok(client: AsyncClient) -> None:
    response = await client.get("/health")
    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "ok"
    assert body["database"] == "connected"
    assert "checked_at" in body


@pytest.mark.asyncio
async def test_health_degraded_when_db_unavailable() -> None:
    broken_session = AsyncMock(spec=AsyncSession)
    broken_session.execute.side_effect = RuntimeError("connection refused")

    async def override_broken_db():
        yield broken_session

    app.dependency_overrides[get_db] = override_broken_db
    try:
        async with AsyncClient(
            transport=ASGITransport(app=app),
            base_url="http://testserver",
        ) as client:
            response = await client.get("/health")
            assert response.status_code == 503
            body = response.json()
            assert body["status"] == "degraded"
            assert body["database"] == "unavailable"
    finally:
        app.dependency_overrides.clear()


@pytest.mark.asyncio
async def test_public_system_status_operational(client: AsyncClient) -> None:
    response = await client.get("/api/system/status")
    assert response.status_code == 200
    body = response.json()
    assert body["state"] == "operational"
    assert body["summary"] == "Booking API and database are reachable."
    assert body["lastCheckedAt"] is not None
    # Verify private infrastructure keys are never exposed publicly
    assert "database_url" not in body
    assert "latency" not in body


@pytest.mark.asyncio
async def test_public_system_status_degraded_when_db_fails() -> None:
    broken_session = AsyncMock(spec=AsyncSession)
    broken_session.execute.side_effect = RuntimeError("db down")

    async def override_broken_db():
        yield broken_session

    app.dependency_overrides[get_db] = override_broken_db
    try:
        async with AsyncClient(
            transport=ASGITransport(app=app),
            base_url="http://testserver",
        ) as client:
            response = await client.get("/api/system/status")
            assert response.status_code == 200
            body = response.json()
            assert body["state"] == "degraded"
            assert "database connectivity check failed" in body["summary"]
            assert body["lastCheckedAt"] is not None
    finally:
        app.dependency_overrides.clear()


@pytest.mark.asyncio
async def test_prometheus_metrics_exposed(client: AsyncClient) -> None:
    await client.get("/health")
    response = await client.get("/metrics")
    assert response.status_code == 200
    assert "http_requests_total" in response.text

