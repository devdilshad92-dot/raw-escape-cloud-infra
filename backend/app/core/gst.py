"""Pure GST constants, GSTIN validation, and paise-exact tax calculation.

All arithmetic uses Decimal with ROUND_HALF_UP and returns integer paise.
"""

import re
from dataclasses import dataclass
from decimal import ROUND_HALF_UP, Decimal
from typing import Literal

PricingMethod = Literal["INCLUSIVE", "EXCLUSIVE"]

# Current Indian GST state and union-territory codes (merged Daman & Diu uses 26, Telangana 36,
# Andhra Pradesh 37, Ladakh 38).
GST_STATES: dict[str, str] = {
    "01": "Jammu and Kashmir",
    "02": "Himachal Pradesh",
    "03": "Punjab",
    "04": "Chandigarh",
    "05": "Uttarakhand",
    "06": "Haryana",
    "07": "Delhi",
    "08": "Rajasthan",
    "09": "Uttar Pradesh",
    "10": "Bihar",
    "11": "Sikkim",
    "12": "Arunachal Pradesh",
    "13": "Nagaland",
    "14": "Manipur",
    "15": "Mizoram",
    "16": "Tripura",
    "17": "Meghalaya",
    "18": "Assam",
    "19": "West Bengal",
    "20": "Jharkhand",
    "21": "Odisha",
    "22": "Chhattisgarh",
    "23": "Madhya Pradesh",
    "24": "Gujarat",
    "26": "Dadra and Nagar Haveli and Daman and Diu",
    "27": "Maharashtra",
    "29": "Karnataka",
    "30": "Goa",
    "31": "Lakshadweep",
    "32": "Kerala",
    "33": "Tamil Nadu",
    "34": "Puducherry",
    "35": "Andaman and Nicobar Islands",
    "36": "Telangana",
    "37": "Andhra Pradesh",
    "38": "Ladakh",
    "97": "Other Territory",
}

# Union territories without a legislature charge UTGST instead of SGST on intra-UT supplies.
UTGST_STATE_CODES: frozenset[str] = frozenset({"04", "26", "31", "35", "38"})

GSTIN_PATTERN = re.compile(r"^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$")
SAC_PATTERN = re.compile(r"^\d{4,8}$")
_GSTIN_ALPHABET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ"
_ALPHABET_INDEX = {ch: idx for idx, ch in enumerate(_GSTIN_ALPHABET)}


def gstin_check_digit(first14: str) -> str:
    """Compute the official mod-36 GSTIN check character for the first 14 characters."""
    if len(first14) != 14:
        raise ValueError("GSTIN prefix must be exactly 14 characters.")
    total = 0
    for idx, ch in enumerate(first14):
        code = _ALPHABET_INDEX.get(ch)
        if code is None:
            raise ValueError(f"Invalid character '{ch}' in GSTIN.")
        factor = 2 if idx % 2 == 1 else 1
        product = factor * code
        quotient, remainder = divmod(product, 36)
        total += quotient + remainder
    check_code = (36 - (total % 36)) % 36
    return _GSTIN_ALPHABET[check_code]


def validate_gstin(value: str, *, expected_state: str | None = None) -> str:
    """Normalize and validate a GSTIN (format, state code, optional match, check digit)."""
    normalized = value.strip().upper()
    if not GSTIN_PATTERN.match(normalized):
        raise ValueError("GSTIN format is invalid.")
    state_code = normalized[:2]
    if state_code not in GST_STATES:
        raise ValueError(f"GSTIN state code '{state_code}' is not a valid GST state.")
    if expected_state is not None and state_code != expected_state:
        raise ValueError("First 2 digits of GSTIN must match the registration state.")
    expected_check = gstin_check_digit(normalized[:14])
    if normalized[14] != expected_check:
        raise ValueError("GSTIN check digit does not match.")
    return normalized


@dataclass(frozen=True)
class TaxBreakdown:
    """Integer-paise tax breakdown."""

    taxable_paise: int
    cgst_paise: int
    sgst_paise: int
    igst_paise: int
    total_paise: int


def _round_half_up(value: Decimal) -> int:
    return int(value.quantize(Decimal("1"), rounding=ROUND_HALF_UP))


def compute_tax(
    amount_paise: int,
    rate_bps: int,
    pricing_method: PricingMethod,
    intra_state: bool,
) -> TaxBreakdown:
    """Split an amount into taxable value and CGST+SGST/UTGST or IGST in integer paise.

    Guarantees:
    - Intra-state: cgst == sgst always, and taxable + cgst + sgst == total exactly.
    - Inter-state: cgst == sgst == 0, and taxable + igst == total exactly.
    - Inclusive: total == amount_paise exactly.
    """
    if amount_paise < 0:
        raise ValueError("amount_paise cannot be negative.")
    if rate_bps < 0 or rate_bps > 10000:
        raise ValueError("rate_bps must be between 0 and 10000.")
    if pricing_method not in ("INCLUSIVE", "EXCLUSIVE"):
        raise ValueError("pricing_method must be INCLUSIVE or EXCLUSIVE.")

    if amount_paise == 0 or rate_bps == 0:
        return TaxBreakdown(
            taxable_paise=amount_paise,
            cgst_paise=0,
            sgst_paise=0,
            igst_paise=0,
            total_paise=amount_paise,
        )

    amt = Decimal(amount_paise)
    bps = Decimal(rate_bps)

    if pricing_method == "INCLUSIVE":
        total = amount_paise
        taxable_raw = amt * Decimal(10000) / (Decimal(10000) + bps)
        taxable = _round_half_up(taxable_raw)
        if intra_state:
            half = _round_half_up(Decimal(total - taxable) / Decimal(2))
            if half * 2 > total:
                half = total // 2
            # Adjust taxable by at most 1 paisa so cgst == sgst and sum == total exactly.
            return TaxBreakdown(
                taxable_paise=total - 2 * half,
                cgst_paise=half,
                sgst_paise=half,
                igst_paise=0,
                total_paise=total,
            )
        return TaxBreakdown(
            taxable_paise=taxable,
            cgst_paise=0,
            sgst_paise=0,
            igst_paise=total - taxable,
            total_paise=total,
        )

    # EXCLUSIVE
    taxable = amount_paise
    if intra_state:
        half = _round_half_up(amt * bps / Decimal(20000))
        return TaxBreakdown(
            taxable_paise=taxable,
            cgst_paise=half,
            sgst_paise=half,
            igst_paise=0,
            total_paise=taxable + 2 * half,
        )
    igst = _round_half_up(amt * bps / Decimal(10000))
    return TaxBreakdown(
        taxable_paise=taxable,
        cgst_paise=0,
        sgst_paise=0,
        igst_paise=igst,
        total_paise=taxable + igst,
    )


def format_rate_percent(rate_bps: int) -> str:
    """Format basis points as a clean percent label (e.g. 1800 -> '18%', 250 -> '2.5%')."""
    value = Decimal(rate_bps) / Decimal(100)
    normalized = value.normalize()
    text = format(normalized, "f")
    if "." in text:
        text = text.rstrip("0").rstrip(".")
    return f"{text}%"
