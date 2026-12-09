from fastapi import Request

from app.core.config import get_settings
from app.core.rate_limit import payment_rate_limiter


def client_ip(request: Request) -> str:
    return request.client.host if request.client else "unknown"


def limit_payment_calls(request: Request) -> None:
    """Per-client cap on payment and gear add-on order/verify calls (Razorpay API cost, abuse)."""
    settings = get_settings()
    payment_rate_limiter.check(
        f"payment:{client_ip(request)}",
        max_attempts=settings.payment_rate_limit_max_attempts,
        window_seconds=settings.payment_rate_limit_window_seconds,
    )
