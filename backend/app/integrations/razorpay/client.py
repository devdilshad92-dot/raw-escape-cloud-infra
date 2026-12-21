import hashlib
import hmac
from typing import Any, Protocol

import httpx

from app.core.config import get_settings
from app.core.exceptions import AppError


class RazorpayGateway(Protocol):
    """Protocol for Razorpay order creation, payment lookup, and refund initiation."""

    async def create_order(
        self,
        *,
        amount_paise: int,
        currency: str,
        receipt: str,
        notes: dict[str, str],
    ) -> dict[str, Any]: ...

    async def fetch_payment(self, payment_id: str) -> dict[str, Any]: ...

    async def create_refund(
        self,
        *,
        payment_id: str,
        amount_paise: int,
        notes: dict[str, str],
        idempotency_key: str,
        receipt: str,
    ) -> dict[str, Any]: ...


class RefundRejectedError(AppError):
    """Razorpay refused the refund, so no money moved and a new attempt is safe."""

    def __init__(self) -> None:
        super().__init__(
            "Razorpay refused this refund. No money was sent.",
            status_code=502,
            code="refund_rejected",
        )


class RefundUnconfirmedError(AppError):
    """No clear answer: the refund may or may not exist, so only a same-key retry is safe."""

    def __init__(self) -> None:
        super().__init__(
            "Razorpay did not confirm this refund. It is saved as pending; retry it from the "
            "booking instead of starting another.",
            status_code=502,
            code="refund_unconfirmed",
        )


class HttpRazorpayGateway:
    """Async HTTP client talking to Razorpay REST APIs with configured merchant keys."""

    def __init__(self, key_id: str, key_secret: str) -> None:
        self._key_id = key_id
        self._key_secret = key_secret
        self._base_url = "https://api.razorpay.com/v1"

    def _require_credentials(self) -> tuple[str, str]:
        if not self._key_id or not self._key_secret:
            raise AppError(
                "Payment gateway credentials are not configured.",
                status_code=503,
                code="payment_gateway_unconfigured",
            )
        return self._key_id, self._key_secret

    async def create_order(
        self,
        *,
        amount_paise: int,
        currency: str,
        receipt: str,
        notes: dict[str, str],
    ) -> dict[str, Any]:
        auth = self._require_credentials()
        async with httpx.AsyncClient(timeout=15.0) as client:
            resp = await client.post(
                f"{self._base_url}/orders",
                auth=auth,
                json={
                    "amount": amount_paise,
                    "currency": currency,
                    "receipt": receipt,
                    "notes": notes,
                },
            )
        if resp.status_code >= 400:
            raise AppError(
                "Unable to create payment order with gateway.",
                status_code=502,
                code="payment_gateway_error",
            )
        return resp.json()  # type: ignore[no-any-return]

    async def fetch_payment(self, payment_id: str) -> dict[str, Any]:
        auth = self._require_credentials()
        async with httpx.AsyncClient(timeout=15.0) as client:
            resp = await client.get(f"{self._base_url}/payments/{payment_id}", auth=auth)
        if resp.status_code >= 400:
            raise AppError(
                "Unable to verify payment status with gateway.",
                status_code=502,
                code="payment_gateway_error",
            )
        return resp.json()  # type: ignore[no-any-return]

    async def create_refund(
        self,
        *,
        payment_id: str,
        amount_paise: int,
        notes: dict[str, str],
        idempotency_key: str,
        receipt: str,
    ) -> dict[str, Any]:
        """Request a refund that is safe to repeat with the same key, receipt and body.

        Razorpay does not state how long it remembers the key, so the receipt is the second
        guard: it refuses a receipt already used on the payment.
        """
        auth = self._require_credentials()
        try:
            async with httpx.AsyncClient(timeout=15.0) as client:
                resp = await client.post(
                    f"{self._base_url}/payments/{payment_id}/refund",
                    auth=auth,
                    headers={"X-Refund-Idempotency": idempotency_key},
                    json={"amount": amount_paise, "notes": notes, "receipt": receipt},
                )
        except httpx.HTTPError as exc:
            raise RefundUnconfirmedError() from exc
        if resp.status_code in {408, 409, 429} or resp.status_code >= 500:
            raise RefundUnconfirmedError()
        if resp.status_code >= 400:
            if "duplicate receipt" in resp.text.lower():
                # An earlier attempt already created this refund; its webhook completes it.
                raise RefundUnconfirmedError()
            raise RefundRejectedError()
        return resp.json()  # type: ignore[no-any-return]


_simulator_gateway: RazorpayGateway | None = None


def checkout_key_id() -> str:
    """Public key id the browser checkout uses; the simulator's marks it as a test-only flow."""
    settings = get_settings()
    if settings.payment_simulator_enabled:
        from app.integrations.razorpay.simulator import SIMULATOR_KEY_ID

        return SIMULATOR_KEY_ID
    return settings.razorpay_key_id


def get_razorpay_gateway() -> RazorpayGateway:
    """FastAPI dependency returning the configured Razorpay gateway."""
    global _simulator_gateway
    settings = get_settings()
    if settings.payment_simulator_enabled:
        if _simulator_gateway is None:
            from app.integrations.razorpay.simulator import SimulatedRazorpayGateway

            _simulator_gateway = SimulatedRazorpayGateway()
        return _simulator_gateway
    return HttpRazorpayGateway(settings.razorpay_key_id, settings.razorpay_key_secret)


def verify_razorpay_payment_signature(
    *,
    order_id: str,
    payment_id: str,
    signature: str,
    key_secret: str,
) -> bool:
    """Verify checkout signature (`order_id|payment_id`) with constant-time HMAC-SHA256."""
    if not key_secret or not signature:
        return False
    message = f"{order_id}|{payment_id}".encode()
    expected = hmac.new(key_secret.encode("utf-8"), message, hashlib.sha256).hexdigest()
    return hmac.compare_digest(expected, signature)


def verify_razorpay_webhook_signature(
    *,
    raw_body: bytes,
    signature: str | None,
    webhook_secret: str,
) -> bool:
    """Verify Razorpay webhook signature using the unmodified raw request body."""
    if not webhook_secret or not signature:
        return False
    expected = hmac.new(
        webhook_secret.encode("utf-8"),
        raw_body,
        hashlib.sha256,
    ).hexdigest()
    return hmac.compare_digest(expected, signature)
