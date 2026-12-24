"""Brochures for colleges, companies and private groups, checked in the printed PDF."""

import os
import re
import shutil
import subprocess
import sys
from pathlib import Path

import pytest
from pydantic import ValidationError

from app.schemas.brochure import AdminBrochureRequest
from app.services.brochure import renderer
from app.services.brochure_presets import _preset_config
from tests.test_brochure_customizer import _customised_trip, _render

# One design from each family of templates.
FAMILIES = ["signature_editorial", "coastal_monsoon", "midnight_expedition"]
TIERS = [
    {"minPeople": 50, "priceInr": 3200},
    {"minPeople": 100, "priceInr": 3000},
    {"minPeople": 200, "priceInr": 2800},
]

needs_pdftotext = pytest.mark.skipif(not shutil.which("pdftotext"), reason="needs pdftotext")


def _text(pdf: bytes, tmp_path: Path) -> str:
    source = tmp_path / "out.pdf"
    source.write_bytes(pdf)
    done = subprocess.run(
        ["pdftotext", str(source), "-"], capture_output=True, check=True, timeout=30
    )
    return re.sub(r"\s+", " ", done.stdout.decode())


def _group(template: str, **changes: object) -> AdminBrochureRequest:
    return AdminBrochureRequest.model_validate(
        {
            "template": template,
            "audience": "college",
            "preparedFor": "Govt Engineering College",
            "clientLogoUrl": "https://img.example.com/college.png",
            "groupSize": 220,
            "priceTiers": TIERS,
            **changes,
        }
    )


@needs_pdftotext
@pytest.mark.parametrize("template", FAMILIES)
def test_college_brochure_prints_its_own_tier_total_and_branding(
    template: str, tmp_path: Path
) -> None:
    context, html = _render(_customised_trip(), _group(template))
    assert context["booking_open"] is False  # groups are booked with the team
    assert context["batches"] == []  # public prices would contradict the group's
    text = _text(renderer.html_to_pdf(html), tmp_path)
    assert "Govt Engineering College".lower() in text.lower()
    assert "for colleges and student groups" in text.lower()
    assert "₹2,800" in text and "₹6,16,000" in text
    # The cells, not their order: the narrow price panel is read column by column.
    assert all(cell in text for cell in ("100 to 199", "₹3,000", "200 or more (your group)"))


def test_tiers_without_a_group_size_start_from_the_lowest_price() -> None:
    context, _ = _render(_customised_trip(), _group("signature_editorial", groupSize=None))
    assert (context["price"]["label"], context["price"]["amount"]) == ("Starting from", "₹2,800")
    assert not any(tier["is_yours"] for tier in context["price"]["tiers"])


def test_client_logo_reaches_the_preview_and_is_optional() -> None:
    _, html = _render(_customised_trip(), _group("coastal_monsoon"), for_pdf=False)
    assert 'src="https://img.example.com/college.png"' in html
    _, plain = _render(_customised_trip(), AdminBrochureRequest(), for_pdf=False)
    assert "client-mark" not in plain and "price-tiers" not in plain


@pytest.mark.parametrize(
    "changes",
    [
        {"customPriceInr": 2500},
        {"priceTiers": [TIERS[1], TIERS[0]]},
        {"priceTiers": [TIERS[0], TIERS[0]]},
        {"groupSize": 20},
        {"clientLogoUrl": "http://img.example.com/a.png"},
        {"audience": "school"},
    ],
)
def test_contradictory_group_options_are_refused(changes: dict[str, object]) -> None:
    with pytest.raises(ValidationError):
        _group("signature_editorial", **changes)


def test_a_reusable_preset_drops_the_clients_logo_name_and_prices() -> None:
    saved = _preset_config(_group("signature_editorial"))
    assert saved["audience"] == "college"
    assert {"preparedFor", "clientLogoUrl", "priceTiers", "groupSize"}.isdisjoint(saved)


@needs_pdftotext
@pytest.mark.parametrize("template", FAMILIES)
def test_long_itinerary_keeps_every_day_without_any_photo(template: str, tmp_path: Path) -> None:
    trip = _customised_trip(
        cover_image_url=None,
        gallery_images=[],
        itinerary=[
            {"day": d, "title": f"Stage {d:02d}", "description": "A steady climb. " * 40}
            for d in range(1, 16)
        ],
    )
    _, html = _render(trip, _group(template))
    text = _text(renderer.html_to_pdf(html), tmp_path)
    found = [m.lower() for m in re.findall(r"stage \d\d", text, flags=re.IGNORECASE)]
    assert list(dict.fromkeys(found)) == [f"stage {d:02d}" for d in range(1, 16)]


@pytest.mark.skipif(not shutil.which("pdffonts"), reason="needs pdffonts")
def test_malayalam_prints_on_a_server_without_system_fonts(tmp_path: Path) -> None:
    """A separate process with an empty font folder, like a slim production image."""
    (tmp_path / "fonts").mkdir()
    (tmp_path / "fonts.conf").write_text(
        f'<?xml version="1.0"?><!DOCTYPE fontconfig SYSTEM "fonts.dtd"><fontconfig>'
        f"<dir>{tmp_path / 'fonts'}</dir><cachedir>{tmp_path / 'cache'}</cachedir></fontconfig>"
    )
    _, html = _render(
        _customised_trip(),
        _group("signature_editorial", preparedFor="കോളേജ് യാത്ര", customNote="സ്വാഗതം"),
    )
    (tmp_path / "in.html").write_text(html, encoding="utf-8")
    script = (
        "import sys, pathlib; from app.services.brochure.renderer import html_to_pdf;"
        " p = pathlib.Path(sys.argv[1]);"
        " (p / 'ml.pdf').write_bytes(html_to_pdf((p / 'in.html').read_text('utf-8')))"
    )
    subprocess.run(
        [sys.executable, "-c", script, str(tmp_path)],
        env={**os.environ, "FONTCONFIG_FILE": str(tmp_path / "fonts.conf")},
        cwd=Path(__file__).parents[1],
        check=True,
        timeout=120,
    )
    fonts = subprocess.run(
        ["pdffonts", str(tmp_path / "ml.pdf")], capture_output=True, check=True, timeout=30
    ).stdout.decode()
    assert "Malayalam" in fonts
