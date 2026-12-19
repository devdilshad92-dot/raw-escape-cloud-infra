"""Unit tests for pure GST constants, GSTIN check-digit validation, and tax splitting."""

import pytest

from app.core.gst import (
    GST_STATES,
    UTGST_STATE_CODES,
    compute_tax,
    format_rate_percent,
    gstin_check_digit,
    validate_gstin,
)


def make_test_gstin(state: str = "32", body12: str = "ABCDE1234F1Z") -> str:
    """Build a synthetic syntactically valid GSTIN with a valid mod-36 check digit."""
    first14 = f"{state}{body12}"
    return f"{first14}{gstin_check_digit(first14)}"


def test_gst_states_and_utgst_codes() -> None:
    assert GST_STATES["32"] == "Kerala"
    assert GST_STATES["29"] == "Karnataka"
    assert GST_STATES["26"] == "Dadra and Nagar Haveli and Daman and Diu"
    assert GST_STATES["38"] == "Ladakh"
    assert {"04", "26", "31", "35", "38"} == UTGST_STATE_CODES
    assert "25" not in GST_STATES
    assert "28" not in GST_STATES


def test_validate_gstin_accepts_valid_and_rejects_bad_inputs() -> None:
    valid = make_test_gstin("32")
    assert validate_gstin(valid.lower(), expected_state="32") == valid
    assert validate_gstin(valid) == valid

    # Bad check digit
    wrong_char = "0" if valid[14] != "0" else "1"
    with pytest.raises(ValueError, match="check digit"):
        validate_gstin(valid[:14] + wrong_char)

    # State mismatch
    with pytest.raises(ValueError, match="match the registration state"):
        validate_gstin(valid, expected_state="29")

    # Retired/unknown state code
    bad_state = make_test_gstin("25")
    with pytest.raises(ValueError, match="valid GST state"):
        validate_gstin(bad_state)

    # Bad format
    with pytest.raises(ValueError, match="format"):
        validate_gstin("NOTAGSTIN")


def test_compute_tax_invariants_across_many_amounts() -> None:
    for rate_bps in (500, 1200, 1800, 2800, 333):
        for amount in list(range(1, 500)) + [10000, 123456, 399900, 599950, 9999999]:
            # Inclusive intra-state
            inc_intra = compute_tax(amount, rate_bps, "INCLUSIVE", intra_state=True)
            assert inc_intra.total_paise == amount
            assert inc_intra.cgst_paise == inc_intra.sgst_paise
            assert inc_intra.igst_paise == 0
            assert (
                inc_intra.taxable_paise + inc_intra.cgst_paise + inc_intra.sgst_paise
                == inc_intra.total_paise
            )

            # Inclusive inter-state
            inc_inter = compute_tax(amount, rate_bps, "INCLUSIVE", intra_state=False)
            assert inc_inter.total_paise == amount
            assert inc_inter.cgst_paise == 0 and inc_inter.sgst_paise == 0
            assert inc_inter.taxable_paise + inc_inter.igst_paise == inc_inter.total_paise

            # Exclusive intra-state
            exc_intra = compute_tax(amount, rate_bps, "EXCLUSIVE", intra_state=True)
            assert exc_intra.taxable_paise == amount
            assert exc_intra.cgst_paise == exc_intra.sgst_paise
            assert exc_intra.igst_paise == 0
            assert (
                exc_intra.taxable_paise + exc_intra.cgst_paise + exc_intra.sgst_paise
                == exc_intra.total_paise
            )

            # Exclusive inter-state
            exc_inter = compute_tax(amount, rate_bps, "EXCLUSIVE", intra_state=False)
            assert exc_inter.taxable_paise == amount
            assert exc_inter.cgst_paise == 0 and exc_inter.sgst_paise == 0
            assert exc_inter.taxable_paise + exc_inter.igst_paise == exc_inter.total_paise


def test_compute_tax_known_examples_and_edge_cases() -> None:
    zero = compute_tax(0, 1800, "INCLUSIVE", intra_state=True)
    assert zero.taxable_paise == 0 and zero.total_paise == 0

    # Rs 1180 inclusive @ 18% -> taxable 1000, CGST 90, SGST 90
    res = compute_tax(118000, 1800, "INCLUSIVE", intra_state=True)
    assert (res.taxable_paise, res.cgst_paise, res.sgst_paise, res.total_paise) == (
        100000,
        9000,
        9000,
        118000,
    )

    assert format_rate_percent(1800) == "18%"
    assert format_rate_percent(500) == "5%"
    assert format_rate_percent(250) == "2.5%"
    assert format_rate_percent(1250) == "12.5%"
