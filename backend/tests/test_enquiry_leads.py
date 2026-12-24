"""Enquiry leads: validation, scoring, 24h dedupe, social webhook, admin tools, Sheets sync
and auto-conversion when the same phone number books."""

import io
from datetime import UTC, date, datetime, timedelta
from typing import Any

import openpyxl
import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.core.config import get_settings
from app.core.database import get_session_factory
from app.main import app
from app.models import AdminRoleSlug, Batch, EnquiryLead, SiteSettings, Trip
from app.services import leads as leads_service
from app.services.leads import score_lead
from tests.contacts import LEAD_CONTACT
from tests.test_promo_codes import _auth_headers

URL = "/api/public/leads"
SECRET = "s3cr3t-webhook-token-for-dm-bots"
SHEETS_URL = "https://script.google.com/macros/s/AKfycbTEST/exec"


async def _seed(db: AsyncSession, **settings: Any) -> Batch:
    db.add(SiteSettings(site_title="Raw Escape", tagline="", footer_summary="", **settings))
    trip = Trip(
        slug="kedarkantha",
        title="Kedarkantha",
        location_summary="Uttarakhand",
        duration_label="6D/5N",
        base_price_inr=9000,
        cover_image_url="https://example.com/k.jpg",
        cover_image_alt="Kedarkantha",
    )
    batch = Batch(
        trip=trip,
        batch_code="KK-1",
        start_date=date.today() + timedelta(days=30),
        end_date=date.today() + timedelta(days=35),
        price_inr=9000,
        total_seats=20,
        status="OPEN",
        is_published=True,
    )
    db.add_all([trip, batch])
    await db.commit()
    await db.refresh(batch)
    return batch


async def _leads(db: AsyncSession) -> list[EnquiryLead]:
    db.expire_all()
    return list((await db.scalars(select(EnquiryLead).order_by(EnquiryLead.created_at))).all())


def test_scoring_rules() -> None:
    assert (
        score_lead(
            trip_known=False, preferred_month=None, group_size=None, source_channel="WEBSITE_POPUP"
        )
        == "LOW"
    )
    assert (
        score_lead(
            trip_known=True, preferred_month=None, group_size=None, source_channel="WEBSITE_POPUP"
        )
        == "WARM"
    )
    assert (
        score_lead(
            trip_known=True, preferred_month=3, group_size="4-6", source_channel="ENQUIRE_LINK"
        )
        == "HOT"
    )
    assert (
        score_lead(
            trip_known=False, preferred_month=None, group_size="7+", source_channel="INSTAGRAM"
        )
        == "WARM"
    )


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "phone", ["9999999999", "1234567890", "98450", "5845012345", "+91 98989 89898"]
)
async def test_invalid_and_spam_phones_are_rejected(
    client: AsyncClient, db_session: AsyncSession, phone: str
) -> None:
    await _seed(db_session)
    res = await client.post(URL, json={"fullName": "Spam Bot", "phone": phone})
    assert res.status_code == 422
    assert await _leads(db_session) == []


@pytest.mark.asyncio
async def test_popup_lead_is_normalised_scored_and_deduplicated_for_24h(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    await _seed(db_session)
    first = await client.post(
        URL,
        json={
            "fullName": "  Anu   Thomas ",
            "phone": "098450 12345",
            "interestedTripSlug": "kedarkantha",
            "sourcePage": "/destinations/kedarkantha",
        },
    )
    assert first.status_code == 202, first.text
    assert first.json() == {"received": True}
    [lead] = await _leads(db_session)
    assert (lead.full_name, lead.phone) == ("Anu Thomas", "+919845012345")
    assert (lead.source_channel, lead.lead_score, lead.status) == ("WEBSITE_POPUP", "WARM", "NEW")

    # The same number again within 24h fills gaps and can only raise the score.
    again = await client.post(
        URL,
        json={
            "fullName": "Anu",
            "phone": "+91 98450 12345",
            "preferredMonth": 1,
            "groupSize": "4-6",
            "sourceChannel": "ENQUIRE_LINK",
        },
    )
    assert again.status_code == 202
    [lead] = await _leads(db_session)
    assert (lead.full_name, lead.preferred_month, lead.group_size) == ("Anu Thomas", 1, "4-6")
    assert lead.lead_score == "HOT"

    # After 24h it is a new enquiry.
    lead.created_at = datetime.now(UTC) - timedelta(hours=25)
    await db_session.commit()
    await client.post(URL, json={"fullName": "Anu", "phone": "9845012345"})
    assert len(await _leads(db_session)) == 2


@pytest.mark.asyncio
async def test_unknown_trip_is_dropped_and_campaign_source_sets_the_channel(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    await _seed(db_session)
    res = await client.post(
        URL,
        json={
            "fullName": "Ravi",
            "phone": "9845012346",
            "interestedTripSlug": "not-a-trek",
            "sourceChannel": "ENQUIRE_LINK",
            "campaignSource": "instagram",
        },
    )
    assert res.status_code == 202
    [lead] = await _leads(db_session)
    assert lead.interested_trip_slug is None
    assert lead.source_channel == "INSTAGRAM"


@pytest.mark.asyncio
async def test_public_lead_form_is_rate_limited(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    await _seed(db_session)
    limit = get_settings().lead_submit_rate_limit_max_attempts
    for i in range(limit):
        ok = await client.post(URL, json={"fullName": "Ravi", "phone": f"98450{12340 + i:05d}"})
        assert ok.status_code == 202
    blocked = await client.post(URL, json={"fullName": "Ravi", "phone": "9845099999"})
    assert blocked.status_code == 429


@pytest.mark.asyncio
async def test_social_webhook_requires_the_shared_secret(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    await _seed(db_session)
    body = {"fullName": "DM Lead", "phone": "+919845012347", "sourceChannel": "WHATSAPP"}
    url = "/api/webhooks/social-leads"
    # No secret configured yet: every call is refused.
    assert (
        await client.post(url, json=body, headers={"X-Webhook-Secret": SECRET})
    ).status_code == 401

    settings = await db_session.scalar(select(SiteSettings))
    assert settings is not None
    settings.social_webhook_secret = SECRET
    await db_session.commit()
    assert (await client.post(url, json=body)).status_code == 401
    wrong = await client.post(url, json=body, headers={"X-Webhook-Secret": "nope" * 8})
    assert wrong.status_code == 401
    ok = await client.post(url, json=body, headers={"X-Webhook-Secret": SECRET})
    assert ok.status_code == 202
    [lead] = await _leads(db_session)
    assert lead.source_channel == "WHATSAPP"
    bad_channel = await client.post(
        url, json={**body, "sourceChannel": "WEBSITE_POPUP"}, headers={"X-Webhook-Secret": SECRET}
    )
    assert bad_channel.status_code == 422


@pytest.mark.asyncio
async def test_new_leads_are_pushed_to_google_sheets_once(
    client: AsyncClient, db_session: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    await _seed(db_session, enable_google_sheets_sync=True, google_sheets_webhook_url=SHEETS_URL)
    sent: list[tuple[str, dict[str, Any]]] = []

    async def fake_post(url: str, row: dict[str, Any]) -> bool:
        sent.append((url, row))
        return True

    monkeypatch.setattr(leads_service, "post_lead_row", fake_post)
    app.dependency_overrides[get_session_factory] = lambda: async_sessionmaker(
        bind=db_session.bind, expire_on_commit=False
    )

    await client.post(URL, json={"fullName": "Sheet Lead", "phone": "9845012348"})
    await client.post(URL, json={"fullName": "Sheet Lead", "phone": "9845012348"})  # dedupe
    assert len(sent) == 1
    url, row = sent[0]
    assert url == SHEETS_URL
    assert row["phone"] == "+919845012348" and row["source"] == "WEBSITE_POPUP"
    [lead] = await _leads(db_session)
    assert lead.google_sheet_synced_at is not None


@pytest.mark.asyncio
async def test_failed_sheets_push_leaves_the_lead_unsynced(
    client: AsyncClient, db_session: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    await _seed(db_session, enable_google_sheets_sync=True, google_sheets_webhook_url=SHEETS_URL)

    async def failing(url: str, row: dict[str, Any]) -> bool:
        return False

    monkeypatch.setattr(leads_service, "post_lead_row", failing)
    app.dependency_overrides[get_session_factory] = lambda: async_sessionmaker(
        bind=db_session.bind, expire_on_commit=False
    )
    res = await client.post(URL, json={"fullName": "Sheet Lead", "phone": "9845012349"})
    assert res.status_code == 202
    [lead] = await _leads(db_session)
    assert lead.google_sheet_synced_at is None


@pytest.mark.asyncio
async def test_leads_convert_when_the_same_phone_books_online_or_offline(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    batch = await _seed(db_session)
    await client.post(URL, json={"fullName": "Online", "phone": "9845012350"})
    await client.post(URL, json={"fullName": "Offline", "phone": "9845012351"})
    await client.post(URL, json={"fullName": "Other", "phone": "9845012352"})

    online = await client.post(
        "/api/public/bookings",
        json={
            "batchId": str(batch.id),
            "seatCount": 1,
            "leadName": "Online Booker",
            "leadEmail": "online@example.com",
            "leadPhone": "+91 98450-12350",
            "travelers": [{"fullName": "Online Booker", **LEAD_CONTACT}],
        },
    )
    assert online.status_code == 201, online.text

    ops = await _auth_headers(db_session, role_slug=AdminRoleSlug.OPERATIONS_MANAGER)
    offline = await client.post(
        "/api/admin/bookings/offline",
        json={
            "batchId": str(batch.id),
            "bookingSource": "WHATSAPP",
            "seatCount": 1,
            "leadName": "Offline Booker",
            "leadEmail": "offline@example.com",
            "leadPhone": "09845012351",
        },
        headers=ops,
    )
    assert offline.status_code == 201, offline.text

    statuses = {lead.full_name: lead.status for lead in await _leads(db_session)}
    assert statuses == {"Online": "CONVERTED", "Offline": "CONVERTED", "Other": "NEW"}


@pytest.mark.asyncio
async def test_admin_lists_filters_updates_and_exports_leads(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    await _seed(db_session)
    await client.post(
        URL,
        json={
            "fullName": '=HYPERLINK("x")',
            "phone": "9845012353",
            "interestedTripSlug": "kedarkantha",
            "preferredMonth": 2,
            "groupSize": "7+",
            "sourceChannel": "ENQUIRE_LINK",
        },
    )
    await client.post(URL, json={"fullName": "Cold", "phone": "9845012354"})

    content = await _auth_headers(db_session, role_slug=AdminRoleSlug.CONTENT_MANAGER)
    assert (await client.get("/api/admin/leads", headers=content)).status_code == 403
    ops = await _auth_headers(db_session, role_slug=AdminRoleSlug.OPERATIONS_MANAGER)

    hot = (await client.get("/api/admin/leads", params={"score": "HOT"}, headers=ops)).json()
    assert [lead["phone"] for lead in hot] == ["+919845012353"]
    lead_id = hot[0]["id"]

    patched = await client.patch(
        f"/api/admin/leads/{lead_id}",
        json={"status": "CONTACTED", "agentNotes": "  Sent brochure  "},
        headers=ops,
    )
    assert patched.status_code == 200, patched.text
    assert patched.json()["status"] == "CONTACTED"
    assert patched.json()["agentNotes"] == "Sent brochure"
    contacted = (
        await client.get("/api/admin/leads", params={"status": "CONTACTED"}, headers=ops)
    ).json()
    assert [lead["id"] for lead in contacted] == [lead_id]
    assert (
        await client.patch(f"/api/admin/leads/{lead_id}", json={"status": "WON"}, headers=ops)
    ).status_code == 422

    export = await client.get("/api/admin/leads/export.xlsx", headers=ops)
    assert export.status_code == 200
    sheet = openpyxl.load_workbook(io.BytesIO(export.content)).active
    assert sheet is not None
    rows = list(sheet.iter_rows(values_only=True))
    assert rows[0][1] == "Name"
    names = {row[1] for row in rows[1:]}
    # Formula-looking names are neutralised.
    assert '\'=HYPERLINK("x")' in names and "Cold" in names


@pytest.mark.asyncio
async def test_lead_settings_are_public_but_secrets_are_not(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    await _seed(db_session)
    content = await _auth_headers(db_session, role_slug=AdminRoleSlug.CONTENT_MANAGER)
    current = (await client.get("/api/admin/settings", headers=content)).json()
    assert current["socialWebhookSecretSet"] is False
    assert current["leadPopupTitle"] == "Plan your next trek with a specialist"

    bad_url = await client.put(
        "/api/admin/settings",
        json={**current, "googleSheetsWebhookUrl": "https://evil.example.com/macros/s/x/exec"},
        headers=content,
    )
    assert bad_url.status_code == 422
    no_url = await client.put(
        "/api/admin/settings", json={**current, "enableGoogleSheetsSync": True}, headers=content
    )
    assert no_url.status_code == 422
    short_secret = await client.put(
        "/api/admin/settings", json={**current, "socialWebhookSecret": "short"}, headers=content
    )
    assert short_secret.status_code == 422

    saved = await client.put(
        "/api/admin/settings",
        json={
            **current,
            "leadPopupDelaySeconds": 12,
            "leadPopupTitle": "Talk to a trek lead",
            "socialWebhookSecret": SECRET,
            "enableGoogleSheetsSync": True,
            "googleSheetsWebhookUrl": SHEETS_URL,
        },
        headers=content,
    )
    assert saved.status_code == 200, saved.text
    body = saved.json()
    assert body["socialWebhookSecretSet"] is True
    assert "socialWebhookSecret" not in body

    # Saving again without the secret keeps it; "" removes it.
    kept = await client.put("/api/admin/settings", json={**body}, headers=content)
    assert kept.json()["socialWebhookSecretSet"] is True
    cleared = await client.put(
        "/api/admin/settings", json={**body, "socialWebhookSecret": ""}, headers=content
    )
    assert cleared.json()["socialWebhookSecretSet"] is False

    public = (await client.get("/api/public/settings")).json()
    assert public["leadPopupDelaySeconds"] == 12
    assert public["leadPopupTitle"] == "Talk to a trek lead"
    assert public["enquiryPage"]["submitLabel"] == "Unlock trek details"
    for private in ("socialWebhookSecret", "googleSheetsWebhookUrl", "enableGoogleSheetsSync"):
        assert private not in public


@pytest.mark.asyncio
async def test_section_copy_defaults_and_admin_edits(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    await _seed(db_session)
    public = (await client.get("/api/public/settings")).json()
    assert public["sectionCopy"]["storiesHeading"] == "Traveller Stories"
    assert public["sectionCopy"]["allTripsLabel"] == "All Trips"

    content = await _auth_headers(db_session, role_slug=AdminRoleSlug.CONTENT_MANAGER)
    current = (await client.get("/api/admin/settings", headers=content)).json()
    copy = {**current["sectionCopy"], "storiesHeading": "Trail Diaries"}
    saved = await client.put(
        "/api/admin/settings", json={**current, "sectionCopy": copy}, headers=content
    )
    assert saved.status_code == 200, saved.text
    assert (await client.get("/api/public/settings")).json()["sectionCopy"][
        "storiesHeading"
    ] == "Trail Diaries"
    blank = await client.put(
        "/api/admin/settings",
        json={**current, "sectionCopy": {**copy, "allTripsLabel": ""}},
        headers=content,
    )
    assert blank.status_code == 422


@pytest.mark.asyncio
async def test_desk_enquiry_merges_repeat_dm_and_keeps_first_channel(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    await _seed(db_session)
    url = "/api/admin/leads/dm"
    body = {"fullName": "Sample Guest", "phone": "9845012354", "sourceChannel": "INSTAGRAM"}
    content = await _auth_headers(db_session, role_slug=AdminRoleSlug.CONTENT_MANAGER)
    assert (await client.post(url, headers=content, json=body)).status_code == 403
    ops = await _auth_headers(db_session, role_slug=AdminRoleSlug.OPERATIONS_MANAGER)
    first = await client.post(url, headers=ops, json=body)
    assert first.status_code == 200
    assert first.json()["sourceChannel"] == "INSTAGRAM"
    body.update(sourceChannel="WHATSAPP", groupSize="4-6", interestedTripSlug="kedarkantha")
    repeat = await client.post(url, headers=ops, json=body)
    assert repeat.status_code == 200
    assert repeat.json()["id"] == first.json()["id"]
    assert repeat.json()["sourceChannel"] == "INSTAGRAM"
    assert repeat.json()["groupSize"] == "4-6"
    assert repeat.json()["interestedTripSlug"] == "kedarkantha"
    assert (await client.post(url, headers=ops, json={**body, "phone": "bad"})).status_code == 422
    for channel, count in (("INSTAGRAM", 1), ("WHATSAPP", 0)):
        filters = {"sourceChannel": channel}
        result = await client.post("/api/admin/leads/search", headers=ops, json=filters)
        assert result.status_code == 200
        assert len(result.json()) == count
        workbook = await client.post("/api/admin/leads/export.xlsx", headers=ops, json=filters)
        assert workbook.status_code == 200
        sheet = openpyxl.load_workbook(io.BytesIO(workbook.content)).active
        assert sheet is not None and sheet.max_row == count + 1


@pytest.mark.asyncio
async def test_repeat_enquiry_different_trip_creates_second_lead(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    await _seed(db_session)
    db_session.add(
        Trip(
            slug="netravathi",
            title="Netravathi Peak",
            location_summary="Karnataka",
            duration_label="2D/1N",
            base_price_inr=3500,
            cover_image_url="https://example.com/n.jpg",
            cover_image_alt="Netravathi",
        )
    )
    await db_session.commit()

    first = await client.post(
        URL,
        json={"fullName": "Asha", "phone": "9845012360", "interestedTripSlug": "kedarkantha"},
    )
    second = await client.post(
        URL,
        json={"fullName": "Asha", "phone": "9845012360", "interestedTripSlug": "netravathi"},
    )
    assert first.status_code == 202 and second.status_code == 202
    leads = await _leads(db_session)
    assert len(leads) == 2
    assert {lead.interested_trip_slug for lead in leads} == {"kedarkantha", "netravathi"}


@pytest.mark.asyncio
async def test_repeat_enquiry_different_organization_creates_second_lead(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    await _seed(db_session)
    first = await client.post(
        URL,
        json={
            "fullName": "Coordinator",
            "phone": "9845012361",
            "organization": "ABC College",
            "organizationType": "COLLEGE",
            "headcount": 60,
        },
    )
    second = await client.post(
        URL,
        json={
            "fullName": "Coordinator",
            "phone": "9845012361",
            "organization": "XYZ Corp",
            "organizationType": "COMPANY",
            "headcount": 40,
        },
    )
    assert first.status_code == 202 and second.status_code == 202
    leads = await _leads(db_session)
    assert len(leads) == 2
    assert {lead.organization for lead in leads} == {"ABC College", "XYZ Corp"}


@pytest.mark.asyncio
async def test_repeat_enquiry_conflicting_headcount_notes_without_overwriting(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    await _seed(db_session)
    payload = {
        "fullName": "Faculty Lead",
        "phone": "9845012362",
        "organization": "St. Joseph's College",
        "organizationType": "COLLEGE",
        "headcount": 220,
        "sourceChannel": "ENQUIRE_LINK",
    }
    assert (await client.post(URL, json=payload)).status_code == 202
    repeat = {**payload, "organization": "st. joseph's college", "headcount": 250}
    assert (await client.post(URL, json=repeat)).status_code == 202
    # Sending the same conflict again must not duplicate the warning line.
    assert (await client.post(URL, json=repeat)).status_code == 202

    [lead] = await _leads(db_session)
    assert lead.headcount == 220
    assert lead.agent_notes is not None
    assert "asked for 250 people" in lead.agent_notes
    assert lead.agent_notes.count("Confirm the headcount.") == 1
