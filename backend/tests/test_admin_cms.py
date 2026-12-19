from datetime import date, timedelta

import pytest
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import create_access_token, hash_password
from app.models import AdminRoleSlug, AdminUser
from app.services.admin_auth import ensure_default_roles
from tests.trail_details import TRAIL_DETAILS


async def _make_token(
    db: AsyncSession,
    *,
    email: str,
    role_slug: AdminRoleSlug,
) -> str:
    roles = await ensure_default_roles(db)
    role = roles[role_slug.value]
    user = AdminUser(
        email=email,
        full_name=role.name,
        password_hash=hash_password("AdminPass123!"),
        role_id=role.id,
    )
    db.add(user)
    await db.commit()
    token, _ = create_access_token(
        subject=str(user.id),
        role=role.slug,
        permissions=list(role.permissions or []),
    )
    return token


@pytest.mark.asyncio
async def test_admin_endpoints_reject_unauthenticated_and_wrong_roles(
    client: AsyncClient,
    db_session: AsyncSession,
) -> None:
    assert (await client.get("/api/admin/settings")).status_code == 401
    assert (await client.get("/api/admin/bookings")).status_code == 401
    assert (await client.get("/api/admin/audit-logs")).status_code == 401

    finance_token = await _make_token(
        db_session,
        email="fin@rawescape.in",
        role_slug=AdminRoleSlug.FINANCE_MANAGER,
    )
    content_token = await _make_token(
        db_session,
        email="cnt@rawescape.in",
        role_slug=AdminRoleSlug.CONTENT_MANAGER,
    )

    # Finance manager cannot modify CMS settings or categories
    assert (
        await client.put(
            "/api/admin/settings",
            headers={"Authorization": f"Bearer {finance_token}"},
            json={"siteTitle": "Raw Escape"},
        )
    ).status_code == 403

    # Content manager cannot list bookings or create batches or view audit logs
    assert (
        await client.get(
            "/api/admin/bookings",
            headers={"Authorization": f"Bearer {content_token}"},
        )
    ).status_code == 403
    assert (
        await client.get(
            "/api/admin/audit-logs",
            headers={"Authorization": f"Bearer {content_token}"},
        )
    ).status_code == 403


@pytest.mark.asyncio
async def test_content_and_operations_crud_end_to_end(
    client: AsyncClient,
    db_session: AsyncSession,
) -> None:
    content_token = await _make_token(
        db_session,
        email="content@rawescape.in",
        role_slug=AdminRoleSlug.CONTENT_MANAGER,
    )
    ops_token = await _make_token(
        db_session,
        email="ops@rawescape.in",
        role_slug=AdminRoleSlug.OPERATIONS_MANAGER,
    )
    super_token = await _make_token(
        db_session,
        email="super@rawescape.in",
        role_slug=AdminRoleSlug.SUPER_ADMIN,
    )

    # 1. Settings update
    settings_res = await client.put(
        "/api/admin/settings",
        headers={"Authorization": f"Bearer {content_token}"},
        json={
            "siteTitle": "Raw Escape",
            "tagline": "Tours & Expeditions",
            "logoUrl": "/raw-escape-logo-badge.svg",
            "footerSummary": "Raw Escape Tours & Expeditions",
            "heroHeadline": "Let's escape | Raw world | Real peoples",
            "heroSubheadline": "Guided mountain batches.",
            "heroImageUrl": "https://example.com/hero.jpg",
            "heroImageAlt": "Mountain ridge",
            "announcementVisible": True,
            "announcementMessage": "Batch #38 open",
            "sectionsConfig": [
                {"key": "hero", "visible": True, "order": 1},
                {"key": "upcoming_batches", "visible": True, "order": 2},
            ],
        },
    )
    assert settings_res.status_code == 200
    assert settings_res.json()["siteTitle"] == "Raw Escape"

    # 2. Category CRUD + duplicate slug check
    cat_res = await client.post(
        "/api/admin/categories",
        headers={"Authorization": f"Bearer {content_token}"},
        json={"slug": "weekend", "label": "Weekend Treks", "displayOrder": 1},
    )
    assert cat_res.status_code == 201
    cat_id = cat_res.json()["id"]

    dup_cat = await client.post(
        "/api/admin/categories",
        headers={"Authorization": f"Bearer {content_token}"},
        json={"slug": "weekend", "label": "Duplicate", "displayOrder": 2},
    )
    assert dup_cat.status_code == 409

    patch_cat = await client.patch(
        f"/api/admin/categories/{cat_id}",
        headers={"Authorization": f"Bearer {content_token}"},
        json={"label": "Weekend Escapes"},
    )
    assert patch_cat.status_code == 200
    assert patch_cat.json()["label"] == "Weekend Escapes"

    # 3. Trip CRUD
    trip_res = await client.post(
        "/api/admin/trips",
        headers={"Authorization": f"Bearer {content_token}"},
        json={
            "slug": "netravathi-peak",
            "title": "Netravathi Peak Trek",
            "locationSummary": "Chikmagalur, Western Ghats",
            "durationLabel": "2D/1N",
            "difficulty": "Moderate",
            "basePriceInr": 2599,
            "coverImageUrl": "https://example.com/netravathi.jpg",
            "coverImageAlt": "Netravathi Peak",
            **TRAIL_DETAILS,
            "categoryIds": [cat_id],
            "isFeatured": True,
            "isPublished": True,
        },
    )
    assert trip_res.status_code == 201
    trip_id = trip_res.json()["id"]

    # 4. Batch CRUD (Operations Manager)
    start = date.today() + timedelta(days=5)
    end = start + timedelta(days=1)
    batch_res = await client.post(
        "/api/admin/batches",
        headers={"Authorization": f"Bearer {ops_token}"},
        json={
            "tripId": trip_id,
            "batchCode": "Batch #38",
            "startDate": start.isoformat(),
            "endDate": end.isoformat(),
            "priceInr": 2599,
            "totalSeats": 4,
        },
    )
    assert batch_res.status_code == 201
    batch_id = batch_res.json()["id"]

    # Verify public landing reflects admin-created CMS data immediately
    landing = await client.get("/api/public/landing")
    assert landing.status_code == 200
    assert landing.json()["upcomingBatches"][0]["batchCode"] == "Batch #38"

    # Customer reserves 3 seats, then admin tries shrinking totalSeats to 2 -> 409
    booking_res = await client.post(
        "/api/public/bookings",
        json={
            "batchId": batch_id,
            "seatCount": 3,
            "leadName": "Rohan",
            "leadEmail": "rohan@example.com",
            "leadPhone": "+919845000011",
        },
    )
    assert booking_res.status_code == 201
    booking_id = booking_res.json()["id"]

    shrink_res = await client.patch(
        f"/api/admin/batches/{batch_id}",
        headers={"Authorization": f"Bearer {ops_token}"},
        json={"totalSeats": 2},
    )
    assert shrink_res.status_code == 409

    # Operations manager lists bookings and cancels the unpaid hold
    bookings_list = await client.get(
        "/api/admin/bookings",
        headers={"Authorization": f"Bearer {ops_token}"},
        params={"search": "Rohan"},
    )
    assert bookings_list.status_code == 200
    assert len(bookings_list.json()) == 1

    cancel_res = await client.patch(
        f"/api/admin/bookings/{booking_id}/status",
        headers={"Authorization": f"Bearer {ops_token}"},
        json={"status": "CANCELLED", "reason": "Customer called support to cancel"},
    )
    assert cancel_res.status_code == 200
    assert cancel_res.json()["status"] == "CANCELLED"

    # Super Admin verifies audit logs recorded CMS + operational mutations
    audit_res = await client.get(
        "/api/admin/audit-logs",
        headers={"Authorization": f"Bearer {super_token}"},
    )
    assert audit_res.status_code == 200
    actions = {item["action"] for item in audit_res.json()}
    expected_actions = {
        "settings.created",
        "category.created",
        "trip.created",
        "batch.created",
        "booking.status_updated",
    }
    assert expected_actions.issubset(actions)
    # Each entry names its acting admin and role, so the log reads "who did what".
    with_actor = [item for item in audit_res.json() if item["actorAdminId"]]
    assert with_actor
    assert all(item["actorName"] and item["actorRole"] for item in with_actor)
