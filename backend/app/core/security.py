import hashlib
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any, Literal

import jwt
from jwt import InvalidTokenError
from pwdlib import PasswordHash

from app.core.config import get_settings
from app.core.exceptions import UnauthorizedError

_password_hasher = PasswordHash.recommended()
# Precomputed dummy hash prevents timing side-channels on unknown admin emails.
_DUMMY_HASH = _password_hasher.hash("dummy-timing-guard-password")


def hash_password(plain_password: str) -> str:
    """Hash a plaintext password using Argon2id."""
    return _password_hasher.hash(plain_password)


def verify_password(plain_password: str, password_hash: str) -> bool:
    """Verify a plaintext password against its stored Argon2 hash."""
    return _password_hasher.verify(plain_password, password_hash)


def verify_password_constant_time(plain_password: str, password_hash: str | None) -> bool:
    """Verify password against stored hash or dummy hash when user is missing."""
    if not password_hash:
        _password_hasher.verify(plain_password, _DUMMY_HASH)
        return False
    return _password_hasher.verify(plain_password, password_hash)


def create_access_token(
    subject: str,
    role: str,
    permissions: list[str],
    session_id: str | None = None,
) -> tuple[str, int]:
    """Create a short-lived signed JWT access token and return (token, expires_in_seconds)."""
    settings = get_settings()
    expires_delta = timedelta(minutes=settings.access_token_expire_minutes)
    now = datetime.now(UTC)
    payload: dict[str, Any] = {
        "sub": subject,
        "type": "access",
        "role": role,
        "permissions": permissions,
        "jti": str(uuid.uuid4()),
        "iat": now,
        "exp": now + expires_delta,
    }
    if session_id is not None:
        payload["sid"] = session_id
    token = jwt.encode(payload, settings.jwt_secret_key, algorithm=settings.jwt_algorithm)
    return token, int(expires_delta.total_seconds())


def create_refresh_token(subject: str, session_id: str) -> str:
    """Create a signed JWT refresh token bound to one stored, revocable sign-in session."""
    settings = get_settings()
    expires_delta = timedelta(days=settings.refresh_token_expire_days)
    now = datetime.now(UTC)
    payload: dict[str, Any] = {
        "sub": subject,
        "type": "refresh",
        "sid": session_id,
        "jti": str(uuid.uuid4()),
        "iat": now,
        "exp": now + expires_delta,
    }
    return jwt.encode(payload, settings.jwt_secret_key, algorithm=settings.jwt_algorithm)


def password_hash_fingerprint(password_hash: str) -> str:
    """Short SHA-256 fingerprint of a stored password hash to invalidate stale challenges."""
    return hashlib.sha256(password_hash.encode("utf-8")).hexdigest()[:16]


def create_two_factor_challenge_token(subject: str, password_hash: str) -> str:
    """Create a 5-minute JWT challenge accepted only by POST /admin/auth/login/two-factor."""
    settings = get_settings()
    now = datetime.now(UTC)
    payload: dict[str, Any] = {
        "sub": subject,
        "type": "two_factor",
        "pwd_fp": password_hash_fingerprint(password_hash),
        "jti": str(uuid.uuid4()),
        "iat": now,
        "exp": now + timedelta(minutes=5),
    }
    return jwt.encode(payload, settings.jwt_secret_key, algorithm=settings.jwt_algorithm)


def decode_token(
    token: str,
    expected_type: Literal[
        "access", "refresh", "two_factor", "booking_lookup", "marketing_opt_out", "portal_session"
    ],
) -> dict[str, Any]:
    """Decode and validate JWT signature, expiration, and expected token type."""
    settings = get_settings()
    try:
        payload = jwt.decode(
            token,
            settings.jwt_secret_key,
            algorithms=[settings.jwt_algorithm],
            options={"require": ["sub", "type", "exp", "iat"]},
        )
    except InvalidTokenError as exc:
        raise UnauthorizedError("Invalid or expired authentication token.") from exc

    if payload.get("type") != expected_type:
        raise UnauthorizedError("Invalid token type.")
    return payload


def create_booking_lookup_token(public_reference: str) -> str:
    """Create a scoped signed token allowing a customer to view their own booking."""
    settings = get_settings()
    now = datetime.now(UTC)
    payload: dict[str, Any] = {
        "sub": public_reference,
        "type": "booking_lookup",
        "iat": now,
        "exp": now + timedelta(days=30),
    }
    return jwt.encode(payload, settings.jwt_secret_key, algorithm=settings.jwt_algorithm)


def verify_booking_lookup_token(token: str, public_reference: str) -> bool:
    """Validate a booking lookup token against the requested public reference."""
    try:
        payload = decode_token(token, expected_type="booking_lookup")
    except UnauthorizedError:
        return False
    return payload.get("sub") == public_reference


def create_marketing_opt_out_token(customer_id: uuid.UUID) -> str:
    """Create a purpose-bound HMAC-signed token for one-click marketing opt-out."""
    settings = get_settings()
    now = datetime.now(UTC)
    payload: dict[str, Any] = {
        "sub": str(customer_id),
        "type": "marketing_opt_out",
        "purpose": "marketing_opt_out",
        "iat": now,
        "exp": now + timedelta(days=365),
    }
    return jwt.encode(payload, settings.jwt_secret_key, algorithm=settings.jwt_algorithm)


def verify_marketing_opt_out_token(token: str) -> uuid.UUID:
    """Validate a marketing opt-out token and return its customer UUID."""
    payload = decode_token(token, expected_type="marketing_opt_out")
    if payload.get("purpose") != "marketing_opt_out":
        raise UnauthorizedError("Invalid token purpose.")
    try:
        return uuid.UUID(str(payload["sub"]))
    except (ValueError, TypeError) as exc:
        raise UnauthorizedError("Invalid token subject.") from exc


PORTAL_SESSION_TTL_MINUTES = 30


def create_portal_session_token(
    public_reference: str,
    email: str,
    phone_normalized: str,
) -> tuple[str, int]:
    """Create a 30-minute purpose-bound signed token for the customer portal."""
    settings = get_settings()
    expires_delta = timedelta(minutes=PORTAL_SESSION_TTL_MINUTES)
    now = datetime.now(UTC)
    payload: dict[str, Any] = {
        "sub": public_reference,
        "type": "portal_session",
        "purpose": "portal_session",
        "email": email.strip().lower(),
        "phone": phone_normalized,
        "jti": str(uuid.uuid4()),
        "iat": now,
        "exp": now + expires_delta,
    }
    token = jwt.encode(payload, settings.jwt_secret_key, algorithm=settings.jwt_algorithm)
    return token, int(expires_delta.total_seconds())


def decode_portal_session_token(token: str) -> dict[str, Any]:
    """Validate a portal session token (signature, exp, type, and purpose)."""
    payload = decode_token(token, expected_type="portal_session")
    if payload.get("purpose") != "portal_session":
        raise UnauthorizedError("Invalid token purpose.")
    if not payload.get("email") or not payload.get("phone"):
        raise UnauthorizedError("Invalid portal session token.")
    return payload

