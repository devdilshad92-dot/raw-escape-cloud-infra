"""Location library: CRUD, search, filters, validation, hierarchy, duplicates, RBAC, trips."""

import json
import uuid
from typing import Any

import pytest
from httpx import AsyncClient
from sqlalchemy import event, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import AdminRoleSlug, AuditLog, Location
from tests.test_rbac_team import _make_admin


def _place_payload(**overrides: Any) -> dict[str, Any]:
    base: dict[str, Any] = {
        "name": "Alpha Peak",
        "altNames": ["First Crest", "North Ridge"],
        "types": ["PEAK"],
        "country": "Testland",
        "countryCode": "tl",
        "state": "Highland",
        "districts": ["Upper Basin"],
        "region": "Central Range",
        "town": "Baseville",
        "latitude": 12.5,
        "longitude": 75.5,
        "elevationM": 1800,
        "timezone": "Asia/Kolkata",
        "description": "Synthetic test summit.",
        "source": "Survey record 101",
        "sourceReference": "https://example.com/survey/101",
        "isPublic": False,
        "related": [],
        "confirmDuplicate": False,
    }
    base.update(overrides)
    return base


def _trip_payload(**overrides: Any) -> dict[str, Any]:
    base: dict[str, Any] = {
        "slug": f"trek-{uuid.uuid4().hex[:6]}",
        "title": "Sample Ridge Trek",
        "locationSummary": "Highland",
        "durationLabel": "2D/1N",
        "difficulty": "Moderate",
        "basePriceInr": 3500,
        "coverImageUrl": "https://example.com/cover.jpg",
        "coverImageAlt": "Sample cover",
        "latitude": 12.5,
        "longitude": 75.5,
        "itinerary": [
            {"day": 1, "title": "Start", "description": "Walk in.", "altitudeFt": 4200},
        ],
        "isPublished": True,
    }
    base.update(overrides)
    return base


async def _create(client: AsyncClient, headers: dict[str, str], **overrides: Any) -> dict:
    # A shared alternative name would count as a duplicate of the previous place.
    overrides.setdefault("altNames", [])
    resp = await client.post(
        "/api/admin/locations", headers=headers, json=_place_payload(**overrides)
    )
    assert resp.status_code == 201, resp.text
    return resp.json()


@pytest.mark.asyncio
async def test_create_list_search_and_zero_values(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _, ops = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)

    zero = await _create(
        client,
        ops,
        name="Zero Point 100% Real",
        altNames=["Datum Marker", "  datum marker  ", "   "],
        types=["VIEWPOINT"],
        latitude=0,
        longitude=0,
        elevationM=0,
        countryCode="ab",
    )
    assert zero["latitude"] == 0.0
    assert zero["longitude"] == 0.0
    assert zero["elevationM"] == 0
    assert zero["countryCode"] == "AB"
    assert zero["altNames"] == ["Datum Marker"]
    assert zero["mapUrl"] == "https://www.google.com/maps/search/?api=1&query=0.0,0.0"
    assert zero["missing"] == []
    assert "searchText" not in zero and "search_text" not in zero

    other = await _create(
        client,
        ops,
        name="Beta Valley",
        altNames=["Hidden Meadow"],
        types=["DESTINATION"],
        latitude=10.0,
        longitude=76.0,
        elevationM=None,
        source=None,
    )
    assert "elevation" in other["missing"]
    assert "source" in other["missing"]

    # Two-word search across name and alt name.
    r = await client.get(
        "/api/admin/locations", headers=ops, params={"search": "beta meadow"}
    )
    assert r.status_code == 200
    assert [item["id"] for item in r.json()["items"]] == [other["id"]]

    # Alt-name match.
    r = await client.get(
        "/api/admin/locations", headers=ops, params={"search": "datum"}
    )
    assert [item["id"] for item in r.json()["items"]] == [zero["id"]]

    # Literal `%` must not match unrelated records.
    r = await client.get(
        "/api/admin/locations", headers=ops, params={"search": "100%"}
    )
    assert [item["id"] for item in r.json()["items"]] == [zero["id"]]

    # Pure COUNTRY record does not flag coordinates, elevation, or state as missing.
    country = await _create(
        client,
        ops,
        name="Pure Nation",
        altNames=[],
        types=["COUNTRY"],
        state=None,
        latitude=None,
        longitude=None,
        elevationM=None,
        source="UN",
    )
    assert country["mapUrl"] is None
    assert country["missing"] == []

    # Audit log row written on create.
    audits = list(
        (
            await db_session.execute(
                select(AuditLog).where(
                    AuditLog.resource_type == "location",
                    AuditLog.action == "location.created",
                )
            )
        ).scalars()
    )
    assert len(audits) == 3


@pytest.mark.asyncio
async def test_validation_rejects_bad_coordinates_nan_and_timezone(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _, ops = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)

    for bad_overrides in (
        {"latitude": 91.0, "longitude": 10.0},
        {"latitude": -91.0, "longitude": 10.0},
        {"latitude": 10.0, "longitude": 181.0},
        {"latitude": 10.0, "longitude": -181.0},
        {"latitude": 10.0, "longitude": None},
        {"latitude": None, "longitude": 10.0},
        {"timezone": "Mars/Olympus"},
        {"countryCode": "IND"},
        {"types": []},
        {"types": ["PEAK", "PEAK"]},
    ):
        resp = await client.post(
            "/api/admin/locations", headers=ops, json=_place_payload(**bad_overrides)
        )
        assert resp.status_code == 422, f"{bad_overrides} -> {resp.status_code}: {resp.text}"

    for bad_token in ("NaN", "Infinity", "-Infinity"):
        raw = json.dumps(_place_payload(latitude=12.0, longitude=75.0))
        raw = raw.replace("12.0", bad_token, 1)
        resp = await client.post(
            "/api/admin/locations",
            headers={**ops, "Content-Type": "application/json"},
            content=raw,
        )
        assert resp.status_code == 422, f"{bad_token} -> {resp.status_code}: {resp.text}"


@pytest.mark.asyncio
async def test_filters_non_ascii_district_related_to_and_facets(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _, super_admin = await _make_admin(db_session, AdminRoleSlug.SUPER_ADMIN)

    parent = await _create(
        client,
        super_admin,
        name="District Hub",
        types=["DISTRICT"],
        country="AlphaLand",
        state="SouthState",
        districts=["വയനാട്"],
        latitude=None,
        longitude=None,
        elevationM=None,
    )
    child = await _create(
        client,
        super_admin,
        name="Trail Gate",
        types=["TREK_START"],
        parentId=parent["id"],
        country="AlphaLand",
        state="SouthState",
        districts=["വയനാട്"],
        latitude=11.5,
        longitude=76.1,
    )
    linked = await _create(
        client,
        super_admin,
        name="Lodge Point",
        types=["ACCOMMODATION"],
        country="BetaLand",
        state="NorthState",
        districts=["NorthDist"],
        latitude=13.5,
        longitude=77.1,
        related=[{"locationId": child["id"], "relation": "STAY"}],
    )
    archived = await _create(
        client,
        super_admin,
        name="Old Camp",
        types=["CAMPSITE"],
        country="AlphaLand",
        state="SouthState",
        districts=["OtherDist"],
        latitude=14.5,
        longitude=78.1,
    )
    await client.post(
        f"/api/admin/locations/{child['id']}/verify", headers=super_admin
    )
    await client.post(
        f"/api/admin/locations/{archived['id']}/archive", headers=super_admin
    )

    # Country + state + non-ASCII district + type filters.
    r = await client.get(
        "/api/admin/locations",
        headers=super_admin,
        params={
            "country": "AlphaLand",
            "state": "SouthState",
            "district": "വയനാട്",
            "type": ["TREK_START", "PASS"],
        },
    )
    assert [i["id"] for i in r.json()["items"]] == [child["id"]]

    # Status filter.
    r = await client.get(
        "/api/admin/locations", headers=super_admin, params={"status": "VERIFIED"}
    )
    assert [i["id"] for i in r.json()["items"]] == [child["id"]]

    # Archived filter: active / archived / all.
    r_arch = await client.get(
        "/api/admin/locations", headers=super_admin, params={"archived": "archived"}
    )
    assert [i["id"] for i in r_arch.json()["items"]] == [archived["id"]]

    r_all = await client.get(
        "/api/admin/locations", headers=super_admin, params={"archived": "all"}
    )
    assert r_all.json()["total"] == 4

    # relatedTo returns parent child AND links in both directions.
    r_rel_child = await client.get(
        "/api/admin/locations", headers=super_admin, params={"relatedTo": child["id"]}
    )
    assert [i["id"] for i in r_rel_child.json()["items"]] == [linked["id"]]

    r_rel_parent = await client.get(
        "/api/admin/locations", headers=super_admin, params={"relatedTo": parent["id"]}
    )
    assert [i["id"] for i in r_rel_parent.json()["items"]] == [child["id"]]

    r_rel_linked = await client.get(
        "/api/admin/locations", headers=super_admin, params={"relatedTo": linked["id"]}
    )
    assert [i["id"] for i in r_rel_linked.json()["items"]] == [child["id"]]

    # Facets narrow cleanly and exclude archived places.
    f_all = (await client.get("/api/admin/locations/facets", headers=super_admin)).json()
    assert f_all["countries"] == ["AlphaLand", "BetaLand"]
    assert "OtherDist" not in f_all["districts"]

    f_alpha = (
        await client.get(
            "/api/admin/locations/facets",
            headers=super_admin,
            params={"country": "AlphaLand", "state": "SouthState"},
        )
    ).json()
    assert f_alpha["states"] == ["SouthState"]
    assert f_alpha["districts"] == ["വയനാട്"]


@pytest.mark.asyncio
async def test_parent_loops_and_self_parent_refused(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _, ops = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)

    a = await _create(client, ops, name="Node A", latitude=None, longitude=None, elevationM=None)
    b = await _create(
        client, ops, name="Node B", parentId=a["id"], latitude=None, longitude=None, elevationM=None
    )
    c = await _create(
        client, ops, name="Node C", parentId=b["id"], latitude=None, longitude=None, elevationM=None
    )

    # Self-parent refused.
    r = await client.put(
        f"/api/admin/locations/{a['id']}",
        headers=ops,
        json=_place_payload(name="Node A", parentId=a["id"], latitude=None, longitude=None),
    )
    assert r.status_code == 409
    assert r.json()["error"]["message"] == "That would make a place its own parent."

    # 2-node loop: A -> B -> A.
    r = await client.put(
        f"/api/admin/locations/{a['id']}",
        headers=ops,
        json=_place_payload(name="Node A", parentId=b["id"], latitude=None, longitude=None),
    )
    assert r.status_code == 409
    assert r.json()["error"]["message"] == "That would make a place its own parent."

    # 3-node loop: A -> C -> B -> A.
    r = await client.put(
        f"/api/admin/locations/{a['id']}",
        headers=ops,
        json=_place_payload(name="Node A", parentId=c["id"], latitude=None, longitude=None),
    )
    assert r.status_code == 409
    assert r.json()["error"]["message"] == "That would make a place its own parent."


@pytest.mark.asyncio
async def test_duplicates_by_name_distance_district_and_confirm(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _, ops = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)

    first = await _create(
        client,
        ops,
        name="Emerald Ridge",
        altNames=["Green Spur"],
        types=["PEAK"],
        state="HillState",
        districts=["EastDist"],
        latitude=11.0,
        longitude=76.0,
    )

    # Same name in same district -> 409 possible_duplicate.
    r = await client.post(
        "/api/admin/locations",
        headers=ops,
        json=_place_payload(
            name="  emerald   ridge ",
            types=["PEAK"],
            state="HillState",
            districts=["EastDist"],
            latitude=15.0,
            longitude=79.0,
        ),
    )
    assert r.status_code == 409
    assert r.json()["error"]["code"] == "possible_duplicate"

    # Lookup endpoint shows same_name match.
    dupes = await client.get(
        "/api/admin/locations/duplicates",
        headers=ops,
        params={"name": "Green Spur", "state": "HillState", "district": ["EastDist"]},
    )
    assert dupes.status_code == 200
    assert dupes.json()[0]["id"] == first["id"]
    assert dupes.json()[0]["reason"] == "same_name"

    # Same name in different district is allowed without confirmDuplicate.
    await _create(
        client,
        ops,
        name="Emerald Ridge",
        altNames=[],
        types=["PEAK"],
        state="HillState",
        districts=["WestDist"],
        latitude=15.0,
        longitude=79.0,
    )

    # Nearby within 200m with same type -> 409 possible_duplicate.
    r_near = await client.post(
        "/api/admin/locations",
        headers=ops,
        json=_place_payload(
            name="Nearby Twin",
            altNames=[],
            types=["PEAK"],
            state="HillState",
            districts=["EastDist"],
            latitude=11.0005,
            longitude=76.0005,
        ),
    )
    assert r_near.status_code == 409
    assert r_near.json()["error"]["code"] == "possible_duplicate"

    # Confirming allows saving.
    confirmed = await _create(
        client,
        ops,
        name="Nearby Twin",
        altNames=[],
        types=["PEAK"],
        state="HillState",
        districts=["EastDist"],
        latitude=11.0005,
        longitude=76.0005,
        confirmDuplicate=True,
    )
    assert confirmed["name"] == "Nearby Twin"


@pytest.mark.asyncio
async def test_verify_rereview_archive_restore_and_usage(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _, super_admin = await _make_admin(db_session, AdminRoleSlug.SUPER_ADMIN)
    _, ops = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)

    no_src = await _create(
        client, ops, name="No Source Place", source=None, latitude=None, longitude=None
    )
    # Ops cannot verify.
    assert (
        await client.post(f"/api/admin/locations/{no_src['id']}/verify", headers=ops)
    ).status_code == 403
    # Super admin cannot verify without a source.
    r_nosrc = await client.post(
        f"/api/admin/locations/{no_src['id']}/verify", headers=super_admin
    )
    assert r_nosrc.status_code == 409
    assert r_nosrc.json()["error"]["message"] == "Add the source before verifying this place."

    # Add source and verify twice (keeps first timestamp).
    with_src = await client.put(
        f"/api/admin/locations/{no_src['id']}",
        headers=ops,
        json=_place_payload(
            name="No Source Place", source="Field log 7", latitude=None, longitude=None
        ),
    )
    assert with_src.status_code == 200

    v1 = await client.post(f"/api/admin/locations/{no_src['id']}/verify", headers=super_admin)
    assert v1.status_code == 200
    assert v1.json()["status"] == "VERIFIED"
    first_verified_at = v1.json()["verifiedAt"]
    assert first_verified_at is not None

    v2 = await client.post(f"/api/admin/locations/{no_src['id']}/verify", headers=super_admin)
    assert v2.status_code == 200
    assert v2.json()["verifiedAt"] == first_verified_at

    # Editing only description keeps VERIFIED.
    keep_verified = await client.put(
        f"/api/admin/locations/{no_src['id']}",
        headers=ops,
        json=_place_payload(
            name="No Source Place",
            source="Field log 7",
            latitude=None,
            longitude=None,
            description="Updated note only.",
        ),
    )
    assert keep_verified.status_code == 200
    assert keep_verified.json()["status"] == "VERIFIED"

    # Editing elevation resets VERIFIED -> REVIEW and clears verifiedAt/by.
    rereview = await client.put(
        f"/api/admin/locations/{no_src['id']}",
        headers=ops,
        json=_place_payload(
            name="No Source Place",
            source="Field log 7",
            latitude=None,
            longitude=None,
            description="Updated note only.",
            elevationM=1950,
        ),
    )
    assert rereview.status_code == 200
    assert rereview.json()["status"] == "REVIEW"
    assert rereview.json()["verifiedAt"] is None
    assert rereview.json()["verifiedByName"] is None

    # Archive & idempotency & cannot edit archived.
    a1 = await client.post(f"/api/admin/locations/{no_src['id']}/archive", headers=ops)
    assert a1.status_code == 200 and a1.json()["isArchived"] is True
    a2 = await client.post(f"/api/admin/locations/{no_src['id']}/archive", headers=ops)
    assert a2.status_code == 200 and a2.json()["isArchived"] is True

    edit_arch = await client.put(
        f"/api/admin/locations/{no_src['id']}",
        headers=ops,
        json=_place_payload(name="Renamed", source="Field log 7"),
    )
    assert edit_arch.status_code == 409
    assert edit_arch.json()["error"]["message"] == "Restore this place before editing it."

    # Restore & idempotency.
    rs1 = await client.post(f"/api/admin/locations/{no_src['id']}/restore", headers=ops)
    assert rs1.status_code == 200 and rs1.json()["isArchived"] is False
    rs2 = await client.post(f"/api/admin/locations/{no_src['id']}/restore", headers=ops)
    assert rs2.status_code == 200 and rs2.json()["isArchived"] is False

    # Audit actions recorded cleanly with changed field names only.
    updated_audit = (
        await db_session.execute(
            select(AuditLog).where(
                AuditLog.resource_id == no_src["id"],
                AuditLog.action == "location.updated",
            )
        )
    ).scalars().all()
    assert any(a.details == {"fields": ["description"]} for a in updated_audit)
    assert any(a.details == {"fields": ["elevation_m"]} for a in updated_audit)


@pytest.mark.asyncio
async def test_trip_linking_archived_rule_and_public_leak_check(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _, super_admin = await _make_admin(db_session, AdminRoleSlug.SUPER_ADMIN)
    _, ops = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)

    place = await _create(
        client, super_admin, name="Trip Peak", types=["PEAK"], isPublic=True
    )
    other_place = await _create(
        client,
        super_admin,
        name="Other Peak",
        types=["PEAK"],
        latitude=20.0,
        longitude=78.0,
    )

    # Create trip linked to place.
    trip_resp = await client.post(
        "/api/admin/trips",
        headers=ops,
        json=_trip_payload(locationId=place["id"]),
    )
    assert trip_resp.status_code == 201, trip_resp.text
    trip = trip_resp.json()
    assert trip["locationId"] == place["id"]

    # Usage endpoint lists the trip.
    usage = await client.get(f"/api/admin/locations/{place['id']}/usage", headers=ops)
    assert usage.status_code == 200
    assert [t["id"] for t in usage.json()["trips"]] == [trip["id"]]

    # Public trip detail contains no locationId / location_id.
    pub = await client.get(f"/api/public/trips/{trip['slug']}")
    assert pub.status_code == 200
    pub_text = pub.text
    assert "locationId" not in pub_text and "location_id" not in pub_text

    # Omitting locationId on PATCH keeps the link and changes no other fields.
    patched_keep = await client.patch(
        f"/api/admin/trips/{trip['id']}",
        headers=ops,
        json={"title": "Updated Sample Ridge Trek"},
    )
    assert patched_keep.status_code == 200
    assert patched_keep.json()["locationId"] == place["id"]
    assert patched_keep.json()["locationSummary"] == trip["locationSummary"]
    assert patched_keep.json()["latitude"] == trip["latitude"]

    # Archive the linked place while still used (allowed).
    assert (
        await client.post(f"/api/admin/locations/{place['id']}/archive", headers=ops)
    ).status_code == 200

    # Keeping the same archived place on PATCH succeeds.
    keep_arch = await client.patch(
        f"/api/admin/trips/{trip['id']}",
        headers=ops,
        json={"locationId": place["id"]},
    )
    assert keep_arch.status_code == 200
    assert keep_arch.json()["locationId"] == place["id"]

    # Linking a NEW archived place is refused.
    assert (
        await client.post(f"/api/admin/locations/{other_place['id']}/archive", headers=ops)
    ).status_code == 200
    refused = await client.patch(
        f"/api/admin/trips/{trip['id']}",
        headers=ops,
        json={"locationId": other_place["id"]},
    )
    assert refused.status_code == 409
    assert refused.json()["error"]["message"] == "Choose an active place from the library."

    # Sending null clears the link.
    cleared = await client.patch(
        f"/api/admin/trips/{trip['id']}",
        headers=ops,
        json={"locationId": None},
    )
    assert cleared.status_code == 200
    assert cleared.json()["locationId"] is None


@pytest.mark.asyncio
async def test_rbac_and_content_manager_visibility(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _, super_admin = await _make_admin(db_session, AdminRoleSlug.SUPER_ADMIN)
    _, content = await _make_admin(db_session, AdminRoleSlug.CONTENT_MANAGER)
    _, finance = await _make_admin(db_session, AdminRoleSlug.FINANCE_MANAGER)
    _, leader = await _make_admin(db_session, AdminRoleSlug.TREK_LEADER)

    hidden_parent = await _create(
        client,
        super_admin,
        name="Private Parent",
        country="SecretLand",
        state="HiddenState",
        districts=["HiddenDist"],
        isPublic=False,
    )
    visible = await _create(
        client,
        super_admin,
        name="Public Place",
        parentId=hidden_parent["id"],
        country="OpenLand",
        state="OpenState",
        districts=["OpenDist"],
        latitude=16.0,
        longitude=77.0,
        isPublic=True,
    )
    hidden_related = await _create(
        client,
        super_admin,
        name="Draft Linked",
        country="OpenLand",
        state="OpenState",
        districts=["DraftDist"],
        latitude=17.0,
        longitude=77.0,
        isPublic=True,
        related=[{"locationId": visible["id"], "relation": "NEARBY"}],
    )
    await client.post(f"/api/admin/locations/{visible['id']}/verify", headers=super_admin)

    # Content manager sees only public verified active places.
    lst = await client.get("/api/admin/locations", headers=content)
    assert lst.status_code == 200
    assert [i["id"] for i in lst.json()["items"]] == [visible["id"]]
    assert lst.json()["items"][0]["parentName"] is None

    # Detail hides private/unverified places with 404 and filters related.
    assert (
        await client.get(f"/api/admin/locations/{hidden_related['id']}", headers=content)
    ).status_code == 404
    detail = await client.get(f"/api/admin/locations/{visible['id']}", headers=content)
    assert detail.status_code == 200
    assert detail.json()["parentName"] is None
    assert detail.json()["related"] == []

    # Facets only reflect visible places.
    facets = (await client.get("/api/admin/locations/facets", headers=content)).json()
    assert facets == {
        "countries": ["OpenLand"],
        "states": ["OpenState"],
        "districts": ["OpenDist"],
    }

    # Content manager cannot write or view duplicates/usage.
    assert (
        await client.post("/api/admin/locations", headers=content, json=_place_payload(name="X"))
    ).status_code == 403
    assert (
        await client.get("/api/admin/locations/duplicates", headers=content, params={"name": "X"})
    ).status_code == 403
    assert (
        await client.get(f"/api/admin/locations/{visible['id']}/usage", headers=content)
    ).status_code == 403
    assert (
        await client.post(f"/api/admin/locations/{visible['id']}/archive", headers=content)
    ).status_code == 403

    # Finance manager and trek leader get 403 everywhere.
    for role_headers in (finance, leader):
        assert (
            await client.get("/api/admin/locations", headers=role_headers)
        ).status_code == 403
        assert (
            await client.get(f"/api/admin/locations/{visible['id']}", headers=role_headers)
        ).status_code == 403
        assert (
            await client.post(
                "/api/admin/locations", headers=role_headers, json=_place_payload(name="No")
            )
        ).status_code == 403


@pytest.mark.asyncio
async def test_list_query_count_constant_for_2_and_20_places(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _, ops = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)
    parent = await _create(
        client, ops, name="Root Area", types=["REGION"], latitude=None, longitude=None
    )

    parent_uuid = uuid.UUID(parent["id"])
    for i in range(1, 21):
        db_session.add(
            Location(
                name=f"Synthetic Place {i:02d}",
                alt_names=[],
                types=["PEAK"],
                parent_id=parent_uuid,
                country="Testland",
                state="TestState",
                districts=["TestDist"],
                latitude=10.0 + i * 0.1,
                longitude=75.0 + i * 0.1,
                elevation_m=1000 + i,
                status="REVIEW",
                is_public=False,
                search_text=f"synthetic place {i:02d} testland teststate testdist",
            )
        )
    await db_session.commit()

    sync_engine = db_session.get_bind()
    counter = {"n": 0}

    def _count(*_args: Any) -> None:
        counter["n"] += 1

    event.listen(sync_engine, "before_cursor_execute", _count)
    try:
        counter["n"] = 0
        r2 = await client.get(
            "/api/admin/locations", headers=ops, params={"search": "synthetic", "pageSize": 2}
        )
        assert r2.status_code == 200 and len(r2.json()["items"]) == 2
        q2 = counter["n"]

        counter["n"] = 0
        r20 = await client.get(
            "/api/admin/locations", headers=ops, params={"search": "synthetic", "pageSize": 20}
        )
        assert r20.status_code == 200 and len(r20.json()["items"]) == 20
        q20 = counter["n"]
    finally:
        event.remove(sync_engine, "before_cursor_execute", _count)

    assert q2 == q20
