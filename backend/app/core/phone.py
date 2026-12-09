"""Phone normalisation for enquiry leads and lead-to-booking matching."""

import re

_DIGITS = re.compile(r"\D+")
_SEQUENCES = ("0123456789", "1234567890", "9876543210", "0987654321")


def to_e164(raw: str) -> str | None:
    """Return an E.164 number (`+<digits>`), or None when it cannot be one.

    Indian numbers may be typed as 10 digits, with a leading 0, or with 91/+91; they must be
    mobile numbers (starting 6-9). Other countries need an explicit `+` and 8-15 digits.
    """
    text = raw.strip()
    digits = _DIGITS.sub("", text)
    if text.startswith("+") and not digits.startswith("91"):
        return f"+{digits}" if 8 <= len(digits) <= 15 else None
    if len(digits) == 12 and digits.startswith("91"):
        digits = digits[2:]
    elif len(digits) == 11 and digits.startswith("0"):
        digits = digits[1:]
    if len(digits) == 10 and digits[0] in "6789":
        return f"+91{digits}"
    return None


def is_spam_number(e164: str) -> bool:
    """Obvious junk: one repeated digit, a counting run, or only two distinct digits."""
    national = e164[3:] if e164.startswith("+91") else e164.lstrip("+")
    if len(set(national)) <= 2:
        return True
    return any(national in seq or seq in national for seq in _SEQUENCES)
