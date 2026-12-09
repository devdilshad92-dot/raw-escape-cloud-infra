"""CMS-configured "Check Your Trek Readiness" quiz settings."""

import copy
from typing import Any

import pytest
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import AdminRoleSlug, SiteSettings
from app.schemas.public import DEFAULT_READINESS_CHECK, resolve_readiness_check
from tests.test_promo_codes import _auth_headers

SETTINGS_URL = "/api/admin/settings"


def _camel_config() -> dict[str, Any]:
    return {
        "enabled": True,
        "heading": "  Are you   ready? ",
        "intro": "  Two questions. ",
        "submitLabel": "Score me",
        "retakeLabel": "Again",
        "readyTitle": "Ready",
        "borderlineTitle": "Close",
        "notReadyTitle": "Not yet",
        "questions": [
            {
                "question": "Do you  run?",
                "options": [
                    {"label": "No", "weight": 0},
                    {"label": " Yes ", "weight": 4},
                ],
            },
            {
                "question": "Slept in a tent?",
                "options": [
                    {"label": "No", "weight": 0},
                    {"label": "Yes", "weight": 1},
                ],
            },
        ],
        "advice": [
            {
                "difficulty": None,
                "readyMinPercent": 70,
                "borderlineMinPercent": 40,
                "readyMessage": "Go for it.",
                "borderlineMessage": "Train a little.",
                "notReadyMessage": "Train a lot.",
            },
            {
                "difficulty": " Difficult ",
                "readyMinPercent": 90,
                "borderlineMinPercent": 70,
                "readyMessage": "Strong.",
                "borderlineMessage": "Train hard.",
                "notReadyMessage": "Pick another trek.",
            },
        ],
    }


@pytest.mark.asyncio
async def test_public_settings_return_defaults_when_unset(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    db_session.add(SiteSettings(site_title="Raw Escape", tagline="", footer_summary=""))
    await db_session.commit()
    config = (await client.get("/api/public/settings")).json()["readinessCheck"]
    assert config["enabled"] is True
    assert config["heading"] == "Check Your Trek Readiness"
    assert len(config["questions"]) == 4
    assert [a["difficulty"] for a in config["advice"]] == [None, "Easy", "Moderate", "Difficult"]
    assert config["advice"][3]["readyMinPercent"] == 80


@pytest.mark.asyncio
async def test_public_settings_carry_stored_quiz(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    stored = copy.deepcopy(DEFAULT_READINESS_CHECK)
    stored["enabled"] = False
    stored["heading"] = "Fitness check"
    db_session.add(
        SiteSettings(site_title="Raw Escape", tagline="", footer_summary="", readiness_check=stored)
    )
    await db_session.commit()
    config = (await client.get("/api/public/settings")).json()["readinessCheck"]
    assert config["enabled"] is False
    assert config["heading"] == "Fitness check"


def test_missing_or_invalid_quiz_falls_back_to_defaults() -> None:
    assert resolve_readiness_check(None).heading == "Check Your Trek Readiness"
    broken = {**DEFAULT_READINESS_CHECK, "advice": []}
    assert len(resolve_readiness_check(broken).advice) == 4


@pytest.mark.asyncio
async def test_admin_saves_trimmed_quiz(client: AsyncClient, db_session: AsyncSession) -> None:
    headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.CONTENT_MANAGER)
    res = await client.put(
        SETTINGS_URL,
        json={"siteTitle": "Raw Escape", "readinessCheck": _camel_config()},
        headers=headers,
    )
    assert res.status_code == 200, res.text
    saved = res.json()["readinessCheck"]
    assert saved["heading"] == "Are you ready?"
    assert saved["intro"] == "Two questions."
    assert saved["questions"][0]["question"] == "Do you run?"
    assert saved["questions"][0]["options"][1] == {"label": "Yes", "weight": 4}
    assert saved["advice"][1]["difficulty"] == "Difficult"

    public = (await client.get("/api/public/settings")).json()["readinessCheck"]
    assert public == saved


@pytest.mark.asyncio
async def test_admin_rejects_invalid_quiz(client: AsyncClient, db_session: AsyncSession) -> None:
    headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.CONTENT_MANAGER)

    def variant(change: Any) -> dict[str, Any]:
        config = _camel_config()
        change(config)
        return config

    default_entry = _camel_config()["advice"][0]
    bad_values = (
        # No default result entry.
        variant(lambda c: c["advice"].pop(0)),
        # Two default result entries.
        variant(lambda c: c["advice"].append(dict(default_entry))),
        # The same difficulty twice, ignoring case.
        variant(lambda c: c["advice"].append({**default_entry, "difficulty": "difficult"})),
        # Borderline score above the ready score.
        variant(lambda c: c["advice"][0].update(borderlineMinPercent=80)),
        # No answer can score.
        variant(
            lambda c: [o.update(weight=0) for q in c["questions"] for o in q["options"]]
        ),
        # A question with a single answer.
        variant(lambda c: c["questions"][0]["options"].pop()),
        # Too many questions.
        variant(lambda c: c["questions"].extend([c["questions"][0]] * 7)),
        # Weight out of range.
        variant(lambda c: c["questions"][0]["options"][1].update(weight=11)),
        # Blank label.
        variant(lambda c: c.update(submitLabel="  ")),
    )
    for bad in bad_values:
        res = await client.put(
            SETTINGS_URL, json={"siteTitle": "Raw Escape", "readinessCheck": bad}, headers=headers
        )
        assert res.status_code == 422, bad
