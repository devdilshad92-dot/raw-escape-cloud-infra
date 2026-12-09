"""Community Q&A ('Ask an Expedition Leader') submission, moderation, and rate-limit tests."""

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.models import AdminRoleSlug, Trip, TripQuestion
from tests.test_promo_codes import _auth_headers


async def _seed_trip(db: AsyncSession, slug: str = "netravathi-peak") -> Trip:
    trip = Trip(
        slug=slug,
        title="Netravathi Peak Trek",
        location_summary="Chikmagalur",
        duration_label="2D/1N",
        difficulty="Moderate",
        base_price_inr=2599,
        cover_image_url="https://example.com/ntv.jpg",
        cover_image_alt="Netravathi",
        is_published=True,
    )
    db.add(trip)
    await db.commit()
    await db.refresh(trip)
    return trip


@pytest.mark.asyncio
async def test_public_question_submission_moderation_and_privacy(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    await _seed_trip(db_session)

    # Submitting a question queues it pending without exposing it publicly yet.
    sub = await client.post(
        "/api/public/trips/netravathi-peak/questions",
        json={
            "askerName": "Priya Nair",
            "askerEmail": "priya@private.example",
            "questionText": "Are microspikes provided or rented at basecamp?",
        },
    )
    assert sub.status_code == 202, sub.text
    assert "trek leaders" in sub.json()["message"].lower()

    pub_before = await client.get("/api/public/trips/netravathi-peak/questions")
    assert pub_before.status_code == 200
    assert pub_before.json() == []

    # Finance manager cannot moderate Q&A; Content/Operations managers can.
    fin_headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.FINANCE_MANAGER)
    forbidden = await client.get("/api/admin/questions", headers=fin_headers)
    assert forbidden.status_code == 403

    ops_headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.OPERATIONS_MANAGER)
    q_list = (await client.get("/api/admin/questions", headers=ops_headers)).json()
    assert len(q_list) == 1
    assert q_list[0]["askerEmail"] == "priya@private.example"
    q_id = q_list[0]["id"]

    # Cannot approve without an answer
    no_answer = await client.patch(
        f"/api/admin/questions/{q_id}",
        json={"status": "APPROVED"},
        headers=ops_headers,
    )
    assert no_answer.status_code == 409

    # Answer and approve publishes it without leaking askerEmail publicly
    approved = await client.patch(
        f"/api/admin/questions/{q_id}",
        json={
            "answerText": "Microspikes are included in your package on snow departures.",
            "status": "APPROVED",
        },
        headers=ops_headers,
    )
    assert approved.status_code == 200, approved.text
    assert approved.json()["isPublished"] is True

    pub_after = (await client.get("/api/public/trips/netravathi-peak/questions")).json()
    assert len(pub_after) == 1
    assert pub_after[0]["askerName"] == "Priya Nair"
    assert "Microspikes are included" in pub_after[0]["answerText"]
    assert "askerEmail" not in pub_after[0]

    # Delete removes it cleanly
    deleted = await client.delete(f"/api/admin/questions/{q_id}", headers=ops_headers)
    assert deleted.status_code == 204
    assert (await client.get("/api/public/trips/netravathi-peak/questions")).json() == []


@pytest.mark.asyncio
async def test_question_honeypot_and_rate_limit(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    await _seed_trip(db_session, slug="kodikuthimala")

    bot = await client.post(
        "/api/public/trips/kodikuthimala/questions",
        json={
            "askerName": "Spam Bot",
            "questionText": "Check out this promotional link for free gear",
            "website": "https://spam.example",
        },
    )
    assert bot.status_code == 202
    rows = (await db_session.execute(select(TripQuestion))).scalars().all()
    assert rows == []

    settings = get_settings()
    limit = settings.question_submit_rate_limit_max_attempts
    for idx in range(limit - 1):
        ok = await client.post(
            "/api/public/trips/kodikuthimala/questions",
            json={
                "askerName": f"Trekker {idx}",
                "questionText": f"What time does batch pickup start on day {idx}?",
            },
        )
        assert ok.status_code == 202

    throttled = await client.post(
        "/api/public/trips/kodikuthimala/questions",
        json={
            "askerName": "One Too Many",
            "questionText": "Another question hitting rate limit?",
        },
    )
    assert throttled.status_code == 429
