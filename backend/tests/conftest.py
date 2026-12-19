from collections.abc import AsyncGenerator
from pathlib import Path

import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.core.config import get_settings
from app.core.database import get_db
from app.core.rate_limit import (
    booking_rate_limiter,
    booking_update_rate_limiter,
    brochure_rate_limiter,
    certificate_verify_rate_limiter,
    document_open_rate_limiter,
    lead_submit_rate_limiter,
    login_rate_limiter,
    payment_rate_limiter,
    portal_session_rate_limiter,
    pricing_quote_rate_limiter,
    question_submit_rate_limiter,
    review_submit_rate_limiter,
    two_factor_rate_limiter,
    waitlist_rate_limiter,
    weather_preview_rate_limiter,
)
from app.integrations.razorpay.client import get_razorpay_gateway
from app.main import app
from app.models.base import Base


class BlockedRazorpayGateway:
    """Default gateway in tests: local .env keys must never create real Razorpay orders."""

    def __getattr__(self, name: str) -> None:
        raise AssertionError(f"Override get_razorpay_gateway before calling {name} in a test.")


@pytest.fixture(autouse=True)
def reset_rate_limiter() -> None:
    """Keep sliding-window rate limits isolated per test."""
    login_rate_limiter.reset()
    two_factor_rate_limiter.reset()
    booking_rate_limiter.reset()
    booking_update_rate_limiter.reset()
    brochure_rate_limiter.reset()
    pricing_quote_rate_limiter.reset()
    waitlist_rate_limiter.reset()
    certificate_verify_rate_limiter.reset()
    document_open_rate_limiter.reset()
    question_submit_rate_limiter.reset()
    review_submit_rate_limiter.reset()
    payment_rate_limiter.reset()
    portal_session_rate_limiter.reset()
    lead_submit_rate_limiter.reset()
    weather_preview_rate_limiter.reset()


@pytest.fixture(autouse=True)
def private_files(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    """Private documents go to a throwaway folder, never to a real bucket."""
    folder = tmp_path / "private"
    monkeypatch.setattr(get_settings(), "local_private_dir", str(folder))
    monkeypatch.setattr(get_settings(), "s3_private_bucket", "")
    return folder


@pytest.fixture
async def db_session() -> AsyncGenerator[AsyncSession, None]:
    """Provide an isolated in-memory async SQLite session for unit/API tests."""
    engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)

    session_factory = async_sessionmaker(bind=engine, class_=AsyncSession, expire_on_commit=False)
    async with session_factory() as session:
        yield session

    await engine.dispose()


@pytest.fixture
async def client(db_session: AsyncSession) -> AsyncGenerator[AsyncClient, None]:
    """Async HTTPX client wired to the FastAPI app with overridden test DB session."""

    async def override_get_db() -> AsyncGenerator[AsyncSession, None]:
        yield db_session

    app.dependency_overrides[get_db] = override_get_db
    app.dependency_overrides.setdefault(get_razorpay_gateway, BlockedRazorpayGateway)
    try:
        async with AsyncClient(
            transport=ASGITransport(app=app),
            base_url="http://testserver",
        ) as async_client:
            yield async_client
    finally:
        app.dependency_overrides.clear()
