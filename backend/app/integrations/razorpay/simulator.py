"""In-memory Razorpay payment simulator for local browser E2E testing only."""

import hashlib
import hmac
import json
import secrets
from typing import Any, Literal

from app.core.config import get_settings
from app.core.exceptions import ConflictError, NotFoundError

SIMULATOR_KEY_ID = "rzp_sim_local"

_orders: dict[str, dict[str, Any]] = {}
_payments: dict[str, dict[str, Any]] = {}
_refunds: dict[str, dict[str, Any]] = {}


def _hmac_hex(secret: str, message: bytes) -> str:
    return hmac.new(secret.encode("utf-8"), message, hashlib.sha256).hexdigest()


class SimulatedRazorpayGateway:
    """Process-memory implementation of RazorpayGateway for local testing."""

    async def create_order(
        self,
        *,
        amount_paise: int,
        currency: str,
        receipt: str,
        notes: dict[str, str],
    ) -> dict[str, Any]:
        order_id = f"order_sim_{secrets.token_hex(8)}"
        order: dict[str, Any] = {
            "id": order_id,
            "amount": amount_paise,
            "currency": currency,
            "receipt": receipt,
            "notes": dict(notes),
            "status": "created",
        }
        _orders[order_id] = order
        return dict(order)

    async def fetch_payment(self, payment_id: str) -> dict[str, Any]:
        payment = _payments.get(payment_id)
        if payment is None:
            raise NotFoundError("Simulated payment not found.")
        return dict(payment)

    async def create_refund(
        self,
        *,
        payment_id: str,
        amount_paise: int,
        notes: dict[str, str],
        idempotency_key: str,
        receipt: str,
    ) -> dict[str, Any]:
        for existing in _refunds.values():
            if (
                existing.get("idempotency_key") == idempotency_key
                and existing.get("payment_id") == payment_id
            ):
                return dict(existing)
        refund_id = f"rfnd_sim_{secrets.token_hex(8)}"
        refund: dict[str, Any] = {
            "id": refund_id,
            "payment_id": payment_id,
            "amount": amount_paise,
            # Like a normal Razorpay refund: pending until the refund webhook settles it.
            "status": "pending",
            "notes": dict(notes),
            "receipt": receipt,
            "idempotency_key": idempotency_key,
        }
        _refunds[refund_id] = refund
        return dict(refund)


def simulate(
    order_id: str,
    outcome: Literal["captured", "failed"],
) -> tuple[dict[str, str] | None, bytes, str]:
    """Create a simulated payment outcome and return (callback_payload, raw_webhook, signature)."""
    order = _orders.get(order_id)
    if order is None:
        raise NotFoundError("Simulated payment order not found.")

    settings = get_settings()
    payment_id = f"pay_sim_{secrets.token_hex(8)}"
    payment: dict[str, Any] = {
        "id": payment_id,
        "status": outcome,
        "order_id": order_id,
        "amount": order["amount"],
        "currency": order["currency"],
        "method": "upi",
    }
    entity: dict[str, Any] = {
        "id": payment_id,
        "order_id": order_id,
        "amount": order["amount"],
        "currency": order["currency"],
    }
    if outcome == "failed":
        payment["error_description"] = "Simulated decline"
        entity["error_description"] = "Simulated decline"
    _payments[payment_id] = payment

    event = "payment.captured" if outcome == "captured" else "payment.failed"
    raw_webhook_body = json.dumps(
        {
            "event": event,
            "payload": {"payment": {"entity": entity}},
        }
    ).encode("utf-8")
    webhook_signature = _hmac_hex(settings.razorpay_webhook_secret, raw_webhook_body)

    callback_payload: dict[str, str] | None = None
    if outcome == "captured":
        checkout_signature = _hmac_hex(
            settings.razorpay_key_secret,
            f"{order_id}|{payment_id}".encode(),
        )
        callback_payload = {
            "razorpay_order_id": order_id,
            "razorpay_payment_id": payment_id,
            "razorpay_signature": checkout_signature,
        }

    return callback_payload, raw_webhook_body, webhook_signature


def list_refunds() -> list[dict[str, Any]]:
    """Return the simulated refunds created in this process, newest last."""
    return [dict(r) for r in _refunds.values()]


def simulate_refund(
    refund_id: str,
    outcome: Literal["processed", "failed"],
) -> tuple[bytes, str]:
    """Settle a simulated refund and return the signed (raw_webhook, signature) Razorpay sends."""
    refund = _refunds.get(refund_id)
    if refund is None:
        raise NotFoundError("Simulated refund not found.")
    if refund["status"] != "pending":
        raise ConflictError("This simulated refund is already settled.")
    entity = {
        "id": refund_id,
        "payment_id": refund["payment_id"],
        "amount": refund["amount"],
        "status": outcome,
        "notes": dict(refund.get("notes") or {}),
    }
    raw_webhook_body = json.dumps(
        {"event": f"refund.{outcome}", "payload": {"refund": {"entity": entity}}}
    ).encode("utf-8")
    settings = get_settings()
    return raw_webhook_body, _hmac_hex(settings.razorpay_webhook_secret, raw_webhook_body)


def mark_refund_settled(refund_id: str, outcome: Literal["processed", "failed"]) -> None:
    """Record the outcome only after the app has accepted the refund webhook."""
    refund = _refunds.get(refund_id)
    if refund is not None:
        refund["status"] = outcome
