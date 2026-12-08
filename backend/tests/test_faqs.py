"""FAQs (admin CRUD, public listing, landing payload) and the beginner guide setting."""

from typing import Any

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import AdminRoleSlug, AuditLog, Faq, SiteSettings
from tests.test_promo_codes import _auth_headers

FAQS_URL = "/api/admin/faqs"

GUIDE = {
    "heading": "New to trekking?",
    "subtitle": " Three steps to your first summit ",
    "steps": [
        {"title": "Pick a beginner trek", "description": "Start with an easy weekend trail."},
        {"title": "Train for 3 weeks", "description": "Walk, climb stairs and build stamina."},
        {"title": "Pack smart", "description": "Use our checklist on your booking pass."},
    ],
}


async def _settings(db: AsyncSession, **values: Any) -> SiteSettings:
    row = SiteSettings(site_title="Raw Escape", tagline="", footer_summary="", **values)
    db.add(row)
    await db.commit()
    return row


@pytest.mark.asyncio
async def test_faq_admin_requires_content_manager(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    assert (await client.get(FAQS_URL)).status_code == 401
    ops = await _auth_headers(db_session, role_slug=AdminRoleSlug.OPERATIONS_MANAGER)
    assert (await client.get(FAQS_URL, headers=ops)).status_code == 403
    body = {"question": "Is it safe?", "answer": "Yes."}
    assert (await client.post(FAQS_URL, json=body, headers=ops)).status_code == 403


@pytest.mark.asyncio
async def test_faq_crud_lifecycle_and_audit(client: AsyncClient, db_session: AsyncSession) -> None:
    headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.CONTENT_MANAGER)

    created = await client.post(
        FAQS_URL,
        json={
            "question": "  Do I need prior experience?  ",
            "answer": "No, our weekend treks suit beginners.",
            "category": " Beginners ",
            "sortOrder": 2,
        },
        headers=headers,
    )
    assert created.status_code == 201, created.text
    faq = created.json()
    assert faq["question"] == "Do I need prior experience?"
    assert faq["category"] == "Beginners"
    assert faq["isActive"] is True

    second = await client.post(
        FAQS_URL,
        json={"question": "How do I pay?", "answer": "Online via Razorpay.", "sortOrder": 1},
        headers=headers,
    )
    assert second.json()["category"] == "General"

    listed = (await client.get(FAQS_URL, headers=headers)).json()
    assert [f["question"] for f in listed] == ["How do I pay?", "Do I need prior experience?"]

    patched = await client.patch(
        f"{FAQS_URL}/{faq['id']}", json={"isActive": False, "sortOrder": 0}, headers=headers
    )
    assert patched.status_code == 200
    assert patched.json()["isActive"] is False

    deleted = await client.delete(f"{FAQS_URL}/{second.json()['id']}", headers=headers)
    assert deleted.status_code == 204
    assert (
        await client.delete(f"{FAQS_URL}/{second.json()['id']}", headers=headers)
    ).status_code == 404

    actions = (await db_session.execute(select(AuditLog.action))).scalars().all()
    assert {"faq.created", "faq.updated", "faq.deleted"} <= set(actions)


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "body",
    [
        {"question": "  ", "answer": "x"},
        {"question": "Ok?", "answer": "   "},
        {"question": "Ok?", "answer": "x" * 3001},
        {"question": "Ok?", "answer": "x", "category": ""},
        {"question": "Ok?", "answer": "x", "sortOrder": -1},
    ],
)
async def test_faq_validation(
    client: AsyncClient, db_session: AsyncSession, body: dict[str, Any]
) -> None:
    headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.CONTENT_MANAGER)
    assert (await client.post(FAQS_URL, json=body, headers=headers)).status_code == 422


@pytest.mark.asyncio
async def test_faq_patch_rejects_nulls(client: AsyncClient, db_session: AsyncSession) -> None:
    headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.CONTENT_MANAGER)
    faq = Faq(question="Is it safe?", answer="Yes.", category="Safety", sort_order=0)
    db_session.add(faq)
    await db_session.commit()
    res = await client.patch(f"{FAQS_URL}/{faq.id}", json={"answer": None}, headers=headers)
    assert res.status_code == 422


@pytest.mark.asyncio
async def test_public_faqs_list_active_in_order_and_filter_by_category(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    db_session.add_all(
        [
            Faq(question="Q-hidden", answer="A", category="Safety", sort_order=0, is_active=False),
            Faq(question="Q-two", answer="A", category="Booking", sort_order=2),
            Faq(question="Q-one", answer="A", category="Safety", sort_order=1),
        ]
    )
    await db_session.commit()

    res = await client.get("/api/public/faqs")
    assert res.status_code == 200
    assert [f["question"] for f in res.json()] == ["Q-one", "Q-two"]
    assert set(res.json()[0]) == {"id", "question", "answer", "category"}

    safety = (await client.get("/api/public/faqs", params={"category": "safety"})).json()
    assert [f["question"] for f in safety] == ["Q-one"]


@pytest.mark.asyncio
async def test_landing_includes_faqs_and_beginner_guide(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    await _settings(db_session, beginner_guide=GUIDE)
    db_session.add(Faq(question="Is it safe?", answer="Yes.", category="Safety", sort_order=0))
    await db_session.commit()

    data = (await client.get("/api/public/landing")).json()
    assert [f["question"] for f in data["faqs"]] == ["Is it safe?"]
    assert data["beginnerGuide"]["heading"] == "New to trekking?"
    assert len(data["beginnerGuide"]["steps"]) == 3
    keys = [s["key"] for s in data["sections"]]
    assert "beginner_guide" in keys and "faqs" in keys


@pytest.mark.asyncio
async def test_admin_settings_round_trip_beginner_guide(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.CONTENT_MANAGER)
    url = "/api/admin/settings"

    res = await client.put(
        url, json={"siteTitle": "Raw Escape", "beginnerGuide": GUIDE}, headers=headers
    )
    assert res.status_code == 200, res.text
    guide = res.json()["beginnerGuide"]
    assert guide["subtitle"] == "Three steps to your first summit"
    assert (await client.get(url, headers=headers)).json()["beginnerGuide"] == guide

    too_many = {**GUIDE, "steps": GUIDE["steps"] + [GUIDE["steps"][0]]}
    bad = await client.put(
        url, json={"siteTitle": "Raw Escape", "beginnerGuide": too_many}, headers=headers
    )
    assert bad.status_code == 422
    blank = {**GUIDE, "steps": [{"title": " ", "description": "x"}]}
    bad = await client.put(
        url, json={"siteTitle": "Raw Escape", "beginnerGuide": blank}, headers=headers
    )
    assert bad.status_code == 422
    empty = {**GUIDE, "steps": []}
    bad = await client.put(
        url, json={"siteTitle": "Raw Escape", "beginnerGuide": empty}, headers=headers
    )
    assert bad.status_code == 422

    cleared = await client.put(
        url, json={"siteTitle": "Raw Escape", "beginnerGuide": None}, headers=headers
    )
    assert cleared.json()["beginnerGuide"] is None
