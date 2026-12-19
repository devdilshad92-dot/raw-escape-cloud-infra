"""Standard-library RFC 6238 TOTP and single-use recovery codes for staff accounts."""

import base64
import hashlib
import hmac
import secrets
import struct
import time
import uuid
from datetime import UTC, datetime
from urllib.parse import quote

from sqlalchemy import delete, func, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.models import AdminRecoveryCode, AdminTwoFactor

TOTP_PERIOD_SECONDS = 30
TOTP_DIGITS = 6
NONCE_BYTES = 32
RECOVERY_CODE_COUNT = 10
# Unambiguous uppercase alphanumeric alphabet (no 0/O/1/I).
_RECOVERY_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
_DERIVE_KEY_LABEL = b"raw-escape-two-factor-key"
_TOTP_SECRET_LABEL = b"raw-escape-totp:"
_RECOVERY_HASH_LABEL = b"raw-escape-recovery:"


def get_two_factor_key() -> bytes:
    """Return the signing key for TOTP secret derivation and recovery-code hashing."""
    settings = get_settings()
    if settings.two_factor_key:
        return settings.two_factor_key.encode("utf-8")
    return hmac.new(
        settings.jwt_secret_key.encode("utf-8"),
        _DERIVE_KEY_LABEL,
        hashlib.sha256,
    ).digest()


def derive_totp_secret(admin_id: uuid.UUID, nonce: bytes, *, key: bytes | None = None) -> bytes:
    """Derive a 20-byte TOTP secret from the admin id and stored 32-byte random nonce."""
    active_key = key if key is not None else get_two_factor_key()
    digest = hmac.new(
        active_key,
        _TOTP_SECRET_LABEL + admin_id.bytes + nonce,
        hashlib.sha256,
    ).digest()
    return digest[:20]


def encode_secret_base32(secret: bytes) -> str:
    """Encode raw secret bytes as unpadded uppercase Base32 for authenticator apps."""
    return base64.b32encode(secret).decode("ascii").rstrip("=")


def build_otpauth_uri(
    *,
    secret_b32: str,
    account_name: str,
    issuer: str = "Raw Escape",
) -> str:
    """Build an RFC-compatible otpauth:// URI for SHA1 6-digit 30-second TOTP."""
    label = quote(f"{issuer}:{account_name}", safe=":")
    return (
        f"otpauth://totp/{label}"
        f"?secret={quote(secret_b32, safe='')}"
        f"&issuer={quote(issuer, safe='')}"
        f"&algorithm=SHA1&digits={TOTP_DIGITS}&period={TOTP_PERIOD_SECONDS}"
    )


def compute_totp_at_step(secret: bytes, counter: int, *, digits: int = TOTP_DIGITS) -> str:
    """Compute an RFC 4226 / RFC 6238 HMAC-SHA1 OTP code for the given time step counter."""
    msg = struct.pack(">Q", counter)
    digest = hmac.new(secret, msg, hashlib.sha1).digest()
    offset = digest[-1] & 0x0F
    code_int = struct.unpack(">I", digest[offset : offset + 4])[0] & 0x7FFFFFFF
    return str(code_int % (10**digits)).zfill(digits)


def verify_totp_code(
    secret: bytes,
    code: str,
    *,
    now_timestamp: float | None = None,
    window: int = 1,
) -> int | None:
    """Verify a 6-digit TOTP code across [step-window, step+window]; return matched step."""
    cleaned = code.strip().replace(" ", "")
    # isdigit() alone also accepts non-ASCII digits, which compare_digest() cannot handle.
    if len(cleaned) != TOTP_DIGITS or not (cleaned.isascii() and cleaned.isdigit()):
        return None
    ts = time.time() if now_timestamp is None else now_timestamp
    current_step = int(ts // TOTP_PERIOD_SECONDS)
    matched: int | None = None
    for delta in range(-window, window + 1):
        step = current_step + delta
        if step < 0:
            continue
        candidate = compute_totp_at_step(secret, step)
        if hmac.compare_digest(candidate, cleaned):
            matched = step
    return matched


def normalize_recovery_code(raw: str) -> str:
    """Normalize a recovery code for hashing and comparison (uppercase, no spaces/dashes)."""
    return raw.strip().upper().replace(" ", "").replace("-", "")


def hash_recovery_code(admin_id: uuid.UUID, raw_code: str, *, key: bytes | None = None) -> str:
    """Compute the stored HMAC-SHA256 hex digest for one recovery code."""
    active_key = key if key is not None else get_two_factor_key()
    normalized = normalize_recovery_code(raw_code).encode("utf-8")
    return hmac.new(
        active_key,
        _RECOVERY_HASH_LABEL + admin_id.bytes + normalized,
        hashlib.sha256,
    ).hexdigest()


def generate_recovery_codes(count: int = RECOVERY_CODE_COUNT) -> list[str]:
    """Generate human-readable single-use recovery codes formatted as XXXX-XXXX."""
    codes: list[str] = []
    for _ in range(count):
        part1 = "".join(secrets.choice(_RECOVERY_ALPHABET) for _ in range(4))
        part2 = "".join(secrets.choice(_RECOVERY_ALPHABET) for _ in range(4))
        codes.append(f"{part1}-{part2}")
    return codes


async def get_two_factor_record(db: AsyncSession, admin_id: uuid.UUID) -> AdminTwoFactor | None:
    return await db.scalar(
        select(AdminTwoFactor).where(AdminTwoFactor.admin_user_id == admin_id)
    )


async def is_two_factor_confirmed(db: AsyncSession, admin_id: uuid.UUID) -> bool:
    confirmed_at = await db.scalar(
        select(AdminTwoFactor.confirmed_at).where(AdminTwoFactor.admin_user_id == admin_id)
    )
    return confirmed_at is not None


async def count_unused_recovery_codes(db: AsyncSession, admin_id: uuid.UUID) -> int:
    return int(
        (
            await db.scalar(
                select(func.count())
                .select_from(AdminRecoveryCode)
                .where(
                    AdminRecoveryCode.admin_user_id == admin_id,
                    AdminRecoveryCode.used_at.is_(None),
                )
            )
        )
        or 0
    )


async def replace_recovery_codes(db: AsyncSession, admin_id: uuid.UUID) -> list[str]:
    """Delete any existing recovery codes for an admin and insert 10 fresh ones."""
    await db.execute(
        delete(AdminRecoveryCode)
        .where(AdminRecoveryCode.admin_user_id == admin_id)
        .execution_options(synchronize_session=False)
    )
    plaintext_codes = generate_recovery_codes()
    for raw in plaintext_codes:
        db.add(
            AdminRecoveryCode(
                admin_user_id=admin_id,
                code_hash=hash_recovery_code(admin_id, raw),
            )
        )
    return plaintext_codes


async def consume_totp_code(
    db: AsyncSession,
    record: AdminTwoFactor,
    code: str,
    *,
    now_timestamp: float | None = None,
) -> bool:
    """Verify a TOTP code and atomically advance last_used_step to prevent replay."""
    secret = derive_totp_secret(record.admin_user_id, record.nonce)
    matched_step = verify_totp_code(secret, code, now_timestamp=now_timestamp)
    if matched_step is None:
        return False
    result = await db.execute(
        update(AdminTwoFactor)
        .where(
            AdminTwoFactor.id == record.id,
            or_(
                AdminTwoFactor.last_used_step.is_(None),
                AdminTwoFactor.last_used_step < matched_step,
            ),
        )
        .values(last_used_step=matched_step)
        .execution_options(synchronize_session=False)
    )
    return (result.rowcount or 0) == 1


async def consume_recovery_code(db: AsyncSession, admin_id: uuid.UUID, raw_code: str) -> bool:
    """Atomically mark one matching unused recovery code as used."""
    normalized = normalize_recovery_code(raw_code)
    if not normalized:
        return False
    digest = hash_recovery_code(admin_id, normalized)
    now = datetime.now(UTC)
    result = await db.execute(
        update(AdminRecoveryCode)
        .where(
            AdminRecoveryCode.admin_user_id == admin_id,
            AdminRecoveryCode.code_hash == digest,
            AdminRecoveryCode.used_at.is_(None),
        )
        .values(used_at=now)
        .execution_options(synchronize_session=False)
    )
    return (result.rowcount or 0) == 1


async def clear_two_factor(db: AsyncSession, admin_id: uuid.UUID) -> bool:
    """Delete an admin's two-factor record and all recovery codes. Returns True if enrolled."""
    rec_res = await db.execute(
        delete(AdminTwoFactor)
        .where(AdminTwoFactor.admin_user_id == admin_id)
        .execution_options(synchronize_session=False)
    )
    await db.execute(
        delete(AdminRecoveryCode)
        .where(AdminRecoveryCode.admin_user_id == admin_id)
        .execution_options(synchronize_session=False)
    )
    return (rec_res.rowcount or 0) > 0
