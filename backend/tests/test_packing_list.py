"""Trip packing lists: admin validation, public detail, booking checklist, and brochure toggle."""

from datetime import date

import pytest
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import AdminRoleSlug, Trip
from app.schemas.brochure import AdminBrochureRequest
from app.services.brochure import renderer
from app.services.brochure.context import build_brochure_context
from app.services.public_catalog import clean_packing_list
from tests.test_brochures import _fake_batch, _fake_trip
from tests.test_promo_codes import BOOKINGS_URL, _auth_headers, _batch, _booking_payload
from tests.trail_details import TRAIL_DETAILS

PACKING = [
    {"category": " Clothing ", "items": ["Fleece jacket", " ", "Rain poncho "]},
    {"category": "Documents", "items": ["Government ID"]},
]


def _trip_payload(**overrides: object) -> dict[str, object]:
    payload: dict[str, object] = {
        "slug": "kodachadri-trek",
        "title": "Kodachadri Trek",
        "locationSummary": "Shimoga, Karnataka",
        "durationLabel": "2D/1N",
        "basePriceInr": 2999,
        "coverImageUrl": "https://example.com/cover.jpg",
        "coverImageAlt": "Kodachadri",
        **TRAIL_DETAILS,
        "packingList": PACKING,
    }
    payload.update(overrides)
    return payload


def test_clean_packing_list_drops_malformed_stored_data() -> None:
    raw = [
        42,
        {"category": "", "items": ["x"]},
        {"category": "Empty", "items": []},
        {"category": "Gear", "items": ["Headlamp", 42, "  ", "x" * 200]},
    ]
    assert clean_packing_list(raw) == [{"category": "Gear", "items": ["Headlamp", "x" * 120]}]
    assert clean_packing_list(None) == []
    assert clean_packing_list("not a list") == []


def test_clean_packing_list_groups_legacy_flat_items() -> None:
    # Lists saved before categories existed were plain strings.
    assert clean_packing_list([" Torch ", "Water bottle", "  "]) == [
        {"category": "Essentials", "items": ["Torch", "Water bottle"]}
    ]
    # Mixed data: loose strings lead, and merge into an existing Essentials group.
    stored = [{"category": "Essentials", "items": ["Cap"]}, "Torch", PACKING[1]]
    assert clean_packing_list(stored) == [
        {"category": "Essentials", "items": ["Torch", "Cap"]},
        {"category": "Documents", "items": ["Government ID"]},
    ]
    assert stored[0] == {"category": "Essentials", "items": ["Cap"]}, "stored data unchanged"
    assert clean_packing_list(["Torch", {"category": "Gear", "items": ["Headlamp"]}]) == [
        {"category": "Essentials", "items": ["Torch"]},
        {"category": "Gear", "items": ["Headlamp"]},
    ]


@pytest.mark.asyncio
async def test_legacy_flat_list_reaches_trip_page_and_booking_checklist(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    batch = await _batch(db_session)
    trip = await db_session.get(Trip, batch.trip_id)
    assert trip is not None
    trip.packing_list = ["Torch", "Rain poncho"]
    await db_session.commit()

    expected = [{"category": "Essentials", "items": ["Torch", "Rain poncho"]}]
    detail = (await client.get("/api/public/trips/netravathi-peak")).json()
    assert detail["packingList"] == expected
    booking = await client.post(BOOKINGS_URL, json=_booking_payload(batch))
    assert booking.status_code == 201, booking.text
    assert booking.json()["packingList"] == expected


def test_clean_packing_list_merges_repeated_categories() -> None:
    # Saved before the admin parser merged headings: two "Essentials" groups.
    stored = [
        {"category": "Essentials", "items": ["Sunscreen"]},
        {"category": "Clothing", "items": ["Fleece"]},
        {"category": "essentials ", "items": ["Head torch", "Water bottle"]},
    ]
    assert clean_packing_list(stored) == [
        {"category": "Essentials", "items": ["Sunscreen", "Head torch", "Water bottle"]},
        {"category": "Clothing", "items": ["Fleece"]},
    ]
    assert stored[0] == {"category": "Essentials", "items": ["Sunscreen"]}, "stored data unchanged"


@pytest.mark.asyncio
async def test_admin_merges_repeated_packing_categories(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.CONTENT_MANAGER)
    batch = await _batch(db_session)
    res = await client.patch(
        f"/api/admin/trips/{batch.trip_id}",
        json={
            "packingList": [
                {"category": "Essentials", "items": ["Sunscreen"]},
                {"category": "Essentials", "items": ["Head torch"]},
            ]
        },
        headers=headers,
    )
    assert res.status_code == 200, res.text
    stored = await db_session.get(Trip, batch.trip_id)
    assert stored is not None
    await db_session.refresh(stored)
    assert stored.packing_list == [{"category": "Essentials", "items": ["Sunscreen", "Head torch"]}]


@pytest.mark.asyncio
async def test_admin_accepts_flat_packing_list_as_essentials(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.CONTENT_MANAGER)
    batch = await _batch(db_session)
    res = await client.patch(
        f"/api/admin/trips/{batch.trip_id}",
        json={"packingList": ["Torch", " ", {"category": "Documents", "items": ["ID"]}]},
        headers=headers,
    )
    assert res.status_code == 200, res.text
    stored = await db_session.get(Trip, batch.trip_id)
    assert stored is not None
    await db_session.refresh(stored)
    assert stored.packing_list == [
        {"category": "Essentials", "items": ["Torch"]},
        {"category": "Documents", "items": ["ID"]},
    ]


@pytest.mark.asyncio
async def test_admin_saves_trimmed_packing_list_and_public_detail_shows_it(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.CONTENT_MANAGER)

    created = await client.post("/api/admin/trips", json=_trip_payload(), headers=headers)
    assert created.status_code == 201, created.text

    detail = (await client.get("/api/public/trips/kodachadri-trek")).json()
    assert detail["packingList"] == [
        {"category": "Clothing", "items": ["Fleece jacket", "Rain poncho"]},
        {"category": "Documents", "items": ["Government ID"]},
    ]

    cleared = await client.patch(
        f"/api/admin/trips/{created.json()['id']}", json={"packingList": []}, headers=headers
    )
    assert cleared.status_code == 200
    detail = (await client.get("/api/public/trips/kodachadri-trek")).json()
    assert detail["packingList"] == []


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "packing",
    [
        [{"category": " ", "items": ["Torch"]}],
        [{"category": "Gear", "items": []}],
        [{"category": "Gear", "items": ["x" * 121]}],
        [{"category": "Gear", "items": [f"item {i}" for i in range(41)]}],
        [{"category": f"Group {i}", "items": ["x"]} for i in range(13)],
    ],
)
async def test_admin_rejects_invalid_packing_lists(
    client: AsyncClient, db_session: AsyncSession, packing: list[dict[str, object]]
) -> None:
    headers = await _auth_headers(db_session, role_slug=AdminRoleSlug.CONTENT_MANAGER)
    res = await client.post(
        "/api/admin/trips", json=_trip_payload(packingList=packing), headers=headers
    )
    assert res.status_code == 422


@pytest.mark.asyncio
async def test_booking_response_carries_the_packing_list(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    batch = await _batch(db_session)
    trip = await db_session.get(Trip, batch.trip_id)
    assert trip is not None
    trip.packing_list = [{"category": "Gear", "items": ["Headlamp"]}]
    await db_session.commit()

    reservation = await client.post(BOOKINGS_URL, json=_booking_payload(batch))

    assert reservation.status_code == 201
    assert reservation.json()["packingList"] == [{"category": "Gear", "items": ["Headlamp"]}]


@pytest.mark.parametrize(
    ("show", "template", "heading"),
    [
        (True, "emerald_expedition", "Packing Checklist"),
        (False, "emerald_expedition", "Packing Checklist"),
        (True, "editorial_heritage", "What to Pack"),
        (False, "editorial_heritage", "What to Pack"),
    ],
)
def test_brochure_packing_section_follows_the_toggle(
    show: bool, template: str, heading: str
) -> None:
    context, images = build_brochure_context(
        trip=_fake_trip(packing_list=[{"category": "Footwear", "items": ["Trekking shoes"]}]),
        batches=[_fake_batch(10)],
        settings_row=None,
        reviews=[],
        options=AdminBrochureRequest(show_packing_list=show, template=template),
        site_url="https://rawescape.in",
        today=date(2026, 12, 1),
        is_custom_quote=False,
    )
    html = renderer.render_brochure_html(context, images, for_pdf=False)

    assert (heading in html) is show
    assert ("Trekking shoes" in html) is show


def test_brochure_renders_legacy_flat_list_under_essentials() -> None:
    context, images = build_brochure_context(
        trip=_fake_trip(packing_list=["Head torch", "Rain poncho"]),
        batches=[_fake_batch(10)],
        settings_row=None,
        reviews=[],
        options=AdminBrochureRequest(show_packing_list=True),
        site_url="https://rawescape.in",
        today=date(2026, 12, 1),
        is_custom_quote=False,
    )
    html = renderer.render_brochure_html(context, images, for_pdf=False)

    assert "Essentials" in html
    assert "Head torch" in html
    assert "Rain poncho" in html
