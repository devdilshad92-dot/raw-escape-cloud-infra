"""Public "Share Your Story" submissions and their moderation in the admin reviews tab."""

from typing import Any

import pytest
from httpx import AsyncClient
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import AdminRoleSlug, AuditLog, Review
from app.services import review_submissions
from tests.test_promo_codes import _auth_headers

SUBMIT_URL = "/api/public/reviews/submit"


def _story(**overrides: Any) -> dict[str, Any]:
    body: dict[str, Any] = {
        "authorName": "  Asha Menon ",
        "tripTitle": "Kedarkantha Trek",
        "rating": 5,
        "comment": "  Snow, sunrise and the best trek leaders we could ask for!  ",
        "email": " Asha@Example.com ",
    }
    body.update(overrides)
    return body


@pytest.mark.asyncio
async def test_submission_is_saved_hidden_and_pending(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    res = await client.post(SUBMIT_URL, json=_story())
    assert res.status_code == 202, res.text
    assert res.json()["status"] == "PENDING_APPROVAL"

    review = (await db_session.execute(select(Review))).scalar_one()
    assert review.author_name == "Asha Menon"
    assert review.comment.startswith("Snow, sunrise")
    assert review.contact_email == "asha@example.com"
    assert review.source == "CUSTOMER"
    assert review.is_active is False
    assert review.is_verified is False
    assert review.approved_at is None

    # Not public until approved, and the private email never leaks.
    assert (await client.get("/api/public/reviews")).json() == []
    landing = await client.get("/api/public/landing")
    assert "asha@example.com" not in landing.text


@pytest.mark.asyncio
async def test_honeypot_submissions_are_silently_discarded(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    res = await client.post(SUBMIT_URL, json=_story(website="https://spam.example"))
    assert res.status_code == 202
    assert res.json()["status"] == "PENDING_APPROVAL"
    assert await db_session.scalar(select(func.count()).select_from(Review)) == 0

    # A blank honeypot (as sent by the real form) is fine.
    assert (await client.post(SUBMIT_URL, json=_story(website=""))).status_code == 202
    assert await db_session.scalar(select(func.count()).select_from(Review)) == 1


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "overrides",
    [
        {"authorName": " "},
        {"rating": 0},
        {"rating": 6},
        {"comment": "Too short"},
        {"comment": "x" * 1001},
        {"email": "not-an-email"},
        {"tripTitle": "x" * 201},
    ],
)
async def test_submission_validation(
    client: AsyncClient, db_session: AsyncSession, overrides: dict[str, Any]
) -> None:
    assert (await client.post(SUBMIT_URL, json=_story(**overrides))).status_code == 422
    assert await db_session.scalar(select(func.count()).select_from(Review)) == 0


@pytest.mark.asyncio
async def test_email_is_optional(client: AsyncClient, db_session: AsyncSession) -> None:
    body = _story()
    del body["email"]
    assert (await client.post(SUBMIT_URL, json=body)).status_code == 202
    assert (await client.post(SUBMIT_URL, json=_story(email=" "))).status_code == 202
    emails = (await db_session.execute(select(Review.contact_email))).scalars().all()
    assert emails == [None, None]


@pytest.mark.asyncio
async def test_submissions_are_rate_limited(
    client: AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(
        review_submissions.get_settings(), "review_submit_rate_limit_max_attempts", 2
    )
    for _ in range(2):
        assert (await client.post(SUBMIT_URL, json=_story())).status_code == 202
    blocked = await client.post(SUBMIT_URL, json=_story())
    assert blocked.status_code == 429
    # Honeypot hits count too, so bots cannot probe without limit.
    assert (await client.post(SUBMIT_URL, json=_story(website="x"))).status_code == 429


@pytest.mark.asyncio
async def test_admin_moderation_flow(client: AsyncClient, db_session: AsyncSession) -> None:
    headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.CONTENT_MANAGER)
    await client.post(SUBMIT_URL, json=_story())
    db_session.add(Review(author_name="Curated", trip_title="", rating=4, comment="Great."))
    await db_session.commit()

    everything = (await client.get("/api/admin/reviews", headers=headers)).json()
    assert {r["source"] for r in everything} == {"ADMIN", "CUSTOMER"}

    pending = (await client.get("/api/admin/reviews?pending=true", headers=headers)).json()
    assert [r["authorName"] for r in pending] == ["Asha Menon"]
    story = pending[0]
    assert story["contactEmail"] == "asha@example.com"
    assert story["approvedAt"] is None

    # Editing without publishing keeps it pending.
    edited = await client.patch(
        f"/api/admin/reviews/{story['id']}", json={"isVerified": True}, headers=headers
    )
    assert edited.json()["approvedAt"] is None

    approved = await client.patch(
        f"/api/admin/reviews/{story['id']}", json={"isActive": True}, headers=headers
    )
    assert approved.status_code == 200
    assert approved.json()["approvedAt"] is not None
    assert (await client.get("/api/admin/reviews?pending=true", headers=headers)).json() == []

    public = (await client.get("/api/public/reviews")).json()
    assert "Asha Menon" in [r["authorName"] for r in public]
    assert all("contactEmail" not in r for r in public)

    actions = (await db_session.execute(select(AuditLog.action))).scalars().all()
    assert "review.approved" in actions

    # Hiding an approved story later does not make it pending again.
    await client.patch(
        f"/api/admin/reviews/{story['id']}", json={"isActive": False}, headers=headers
    )
    assert (await client.get("/api/admin/reviews?pending=true", headers=headers)).json() == []


@pytest.mark.asyncio
async def test_moderation_requires_content_role(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    ops = await _auth_headers(db_session, role_slug=AdminRoleSlug.OPERATIONS_MANAGER)
    assert (await client.get("/api/admin/reviews?pending=true", headers=ops)).status_code == 403
