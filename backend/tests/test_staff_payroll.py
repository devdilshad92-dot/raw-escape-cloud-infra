"""Staff profiles, permission overrides, referral commission, payroll payouts, coordinators."""

import uuid
from datetime import date, timedelta

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.clock import today_ist
from app.models import AdminRoleSlug, AuditLog, Batch, FinanceEntry, Trip
from tests.test_rbac_team import _make_admin

R = AdminRoleSlug
_ANY_ID = "00000000-0000-0000-0000-000000000001"


def _month() -> str:
    return today_ist().strftime("%Y-%m")


async def _trip(db: AsyncSession, slug: str = "payroll-trek") -> Trip:
    trip = Trip(
        slug=slug,
        title="Payroll Peak",
        location_summary="Wayanad",
        duration_label="2D/1N",
        difficulty="Moderate",
        base_price_inr=3000,
        cover_image_url="https://example.com/p.jpg",
        cover_image_alt="Payroll Peak",
        packages=[{"id": "pkg-base", "name": "Base", "price_inr": 3000}],
        is_published=True,
    )
    db.add(trip)
    await db.commit()
    return trip


async def _batch(
    db: AsyncSession,
    trip: Trip,
    code: str,
    start: date,
    days: int = 2,
    status: str = "OPEN",
) -> Batch:
    batch = Batch(
        trip_id=trip.id,
        batch_code=code,
        start_date=start,
        end_date=start + timedelta(days=days),
        price_inr=3000,
        total_seats=20,
        status=status,
        is_published=True,
    )
    db.add(batch)
    await db.commit()
    await db.refresh(batch)
    return batch


async def _create_staff(client: AsyncClient, sa: dict[str, str], **fields: object) -> dict:
    body: dict[str, object] = {
        "fullName": "Arun Leader",
        "email": f"staff-{uuid.uuid4().hex[:6]}@rawescape.in",
        "role": "trek_leader",
        "password": "GroundCrew2026!",
    }
    body.update(fields)
    resp = await client.post("/api/admin/team", headers=sa, json=body)
    assert resp.status_code == 201, resp.text
    return resp.json()


async def _offline_booking(
    client: AsyncClient, headers: dict[str, str], batch_id: uuid.UUID, referral: str, seats: int
) -> dict:
    resp = await client.post(
        "/api/admin/bookings/offline",
        headers=headers,
        json={
            "batchId": str(batch_id),
            "leadName": "Guest Lead",
            "leadPhone": "+919800001111",
            "seatCount": seats,
            "amountPaidInr": 1000,
            "packageId": "pkg-base",
            "leadReferralSource": referral,
        },
    )
    assert resp.status_code == 201, resp.text
    return resp.json()


# --- Profile & compensation -------------------------------------------------------------


@pytest.mark.asyncio
async def test_profile_and_pay_round_trip_with_safe_defaults_and_audit(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _, sa = await _make_admin(db_session, R.SUPER_ADMIN)
    staff = await _create_staff(client, sa)
    assert staff["payType"] == "monthly_salary"
    assert staff["monthlySalaryPaise"] == 0
    assert staff["permissionOverrides"] == {}

    resp = await client.patch(
        f"/api/admin/team/{staff['id']}",
        headers=sa,
        json={
            "phone": "98470 12345",
            "bloodGroup": "o+",
            "emergencyContactName": "  Mother  ",
            "emergencyContactPhone": "+971 50 123 4567",
            "certificationNote": "First Aid, BMC",
            "upiId": "arun@okhdfcbank",
        },
    )
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["phone"] == "+919847012345"
    assert body["bloodGroup"] == "O+"
    assert body["emergencyContactName"] == "Mother"
    assert body["emergencyContactPhone"] == "+971501234567"

    pay = await client.patch(
        f"/api/admin/team/{staff['id']}",
        headers=sa,
        json={"payType": "hybrid", "monthlySalaryInr": "15000", "perTripFeeInr": "1500.50"},
    )
    assert pay.json()["monthlySalaryPaise"] == 1_500_000
    assert pay.json()["perTripFeePaise"] == 150_050

    logs = {
        row.action: row.details
        for row in (
            await db_session.execute(select(AuditLog).where(AuditLog.resource_id == staff["id"]))
        ).scalars()
    }
    assert logs["team.compensation_changed"]["monthly_salary_paise"] == {
        "from": 0,
        "to": 1_500_000,
    }
    contact_details = logs["team.staff_updated"]
    assert "phone" in contact_details["profile_fields"]
    # Contact values are personal data: the audit records the field, never the value.
    assert "9847012345" not in str(contact_details)


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "field,value",
    [
        ("phone", "12345"),
        ("bloodGroup", "C+"),
        ("upiId", "not-a-upi"),
        ("monthlySalaryInr", "-1"),
        ("perTripFeeInr", "10.001"),
        ("payType", "weekly"),
    ],
)
async def test_invalid_profile_values_are_rejected(
    client: AsyncClient, db_session: AsyncSession, field: str, value: str
) -> None:
    _, sa = await _make_admin(db_session, R.SUPER_ADMIN)
    staff = await _create_staff(client, sa)
    resp = await client.patch(f"/api/admin/team/{staff['id']}", headers=sa, json={field: value})
    assert resp.status_code == 422, resp.text


# --- Granular permission overrides -------------------------------------------------------


async def _set_overrides(
    client: AsyncClient, sa: dict[str, str], staff_id: str, overrides: dict[str, bool]
) -> None:
    resp = await client.patch(
        f"/api/admin/team/{staff_id}", headers=sa, json={"permissionOverrides": overrides}
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["permissionOverrides"] == overrides


@pytest.mark.asyncio
async def test_overrides_revoke_role_defaults_server_side(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _, sa = await _make_admin(db_session, R.SUPER_ADMIN)
    ops_user, ops = await _make_admin(db_session, R.OPERATIONS_MANAGER)
    fin_user, fin = await _make_admin(db_session, R.FINANCE_MANAGER)
    cms_user, cms = await _make_admin(db_session, R.CONTENT_MANAGER)

    id_photo = f"/api/admin/bookings/{_ANY_ID}/travelers/{_ANY_ID}/id-photo-url"
    assert (await client.get(id_photo, headers=ops)).status_code == 404  # allowed, no booking
    assert (await client.get("/api/admin/settings", headers=cms)).status_code != 403
    refund = f"/api/admin/bookings/{_ANY_ID}/refund"
    assert (await client.post(refund, headers=fin, json={})).status_code not in {401, 403}

    await _set_overrides(client, sa, str(ops_user.id), {"can_view_id_photos": False})
    await _set_overrides(client, sa, str(cms_user.id), {"can_edit_cms": False})
    await _set_overrides(client, sa, str(fin_user.id), {"can_issue_refunds": False})

    assert (await client.get(id_photo, headers=ops)).status_code == 403
    assert (await client.get("/api/admin/settings", headers=cms)).status_code == 403
    assert (await client.post(refund, headers=fin, json={})).status_code == 403
    # Unrelated access is untouched.
    assert (await client.get("/api/admin/bookings", headers=ops)).status_code == 200
    assert (await client.get("/api/admin/reviews", headers=cms)).status_code == 200

    me = await client.get("/api/admin/auth/me", headers=ops)
    assert me.json()["permissionOverrides"] == {"can_view_id_photos": False}

    actions = set(
        (
            await db_session.execute(
                select(AuditLog.action).where(AuditLog.action == "team.permissions_changed")
            )
        ).scalars()
    )
    assert actions == {"team.permissions_changed"}


@pytest.mark.asyncio
async def test_overrides_grant_capabilities_beyond_the_role(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _, sa = await _make_admin(db_session, R.SUPER_ADMIN)
    leader_user, leader = await _make_admin(db_session, R.TREK_LEADER)
    ops_user, ops = await _make_admin(db_session, R.OPERATIONS_MANAGER)
    trip = await _trip(db_session)

    new_batch = {
        "tripId": str(trip.id),
        "batchCode": "GRANT-1",
        "startDate": str(today_ist() + timedelta(days=30)),
        "endDate": str(today_ist() + timedelta(days=32)),
        "priceInr": 3000,
        "totalSeats": 12,
    }
    assert (
        await client.post("/api/admin/batches", headers=leader, json=new_batch)
    ).status_code == 403
    overhead = {"kind": "OVERHEAD", "category": "MARKETING", "amountInr": "500"}
    assert (
        await client.post("/api/admin/finance/entries", headers=ops, json=overhead)
    ).status_code == 403

    await _set_overrides(client, sa, str(leader_user.id), {"can_manage_batches": True})
    await _set_overrides(client, sa, str(ops_user.id), {"can_manage_expenses": True})

    created = await client.post("/api/admin/batches", headers=leader, json=new_batch)
    assert created.status_code == 201, created.text
    assert (
        await client.post("/api/admin/finance/entries", headers=ops, json=overhead)
    ).status_code == 201


@pytest.mark.asyncio
async def test_unknown_capability_is_rejected_and_super_admin_is_never_revoked(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    sa_user, sa = await _make_admin(db_session, R.SUPER_ADMIN)
    staff = await _create_staff(client, sa)
    bad = await client.patch(
        f"/api/admin/team/{staff['id']}",
        headers=sa,
        json={"permissionOverrides": {"can_drop_tables": True}},
    )
    assert bad.status_code == 422

    await _set_overrides(client, sa, str(sa_user.id), {"can_edit_cms": False})
    assert (await client.get("/api/admin/settings", headers=sa)).status_code != 403


# --- Referral chips and commission -------------------------------------------------------


@pytest.mark.asyncio
async def test_staff_referral_chips_and_commission_for_the_month(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _, sa = await _make_admin(db_session, R.SUPER_ADMIN)
    _, ops = await _make_admin(db_session, R.OPERATIONS_MANAGER)
    staff = await _create_staff(
        client,
        sa,
        fullName="Arun Leader",
        payType="commission_only",
        referralCommissionPerSeatInr="150",
        monthlySalaryInr="99999",  # ignored for commission_only
    )
    trip = await _trip(db_session)
    batch = await _batch(db_session, trip, "REF-1", today_ist() + timedelta(days=20))

    chips = await client.get("/api/admin/bookings/referral-sources", headers=ops)
    assert "Arun Leader" in chips.json()

    await _offline_booking(client, ops, batch.id, "arun  leader ", 3)
    await _offline_booking(client, ops, batch.id, "Arun Leader", 2)
    await _offline_booking(client, ops, batch.id, "Instagram", 4)
    cancelled = await _offline_booking(client, ops, batch.id, "Arun Leader", 1)
    status = await client.patch(
        f"/api/admin/bookings/{cancelled['id']}/status",
        headers=ops,
        json={"status": "CANCELLED", "reason": "test"},
    )
    assert status.status_code == 200, status.text

    payroll = await client.get(f"/api/admin/team/payroll?month={_month()}", headers=sa)
    assert payroll.status_code == 200, payroll.text
    line = next(row for row in payroll.json()["lines"] if row["staffId"] == staff["id"])
    assert line["referredBookingsCount"] == 2
    assert line["referredSeatsCount"] == 5
    assert line["earnedCommissionPaise"] == 5 * 15_000
    assert line["baseSalaryPaise"] == 0
    assert line["totalPaise"] == 75_000

    # Payroll is super-admin only.
    assert (await client.get("/api/admin/team/payroll", headers=ops)).status_code == 403


@pytest.mark.asyncio
async def test_staff_referral_survives_rename_and_rejects_duplicate_names(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _, sa = await _make_admin(db_session, R.SUPER_ADMIN)
    _, ops = await _make_admin(db_session, R.OPERATIONS_MANAGER)
    staff = await _create_staff(
        client,
        sa,
        fullName="Arun Leader",
        payType="commission_only",
        referralCommissionPerSeatInr="100",
    )
    other = await _create_staff(
        client,
        sa,
        fullName="Binu Guide",
        payType="commission_only",
        referralCommissionPerSeatInr="100",
    )
    trip = await _trip(db_session)
    batch = await _batch(db_session, trip, "REN-1", today_ist() + timedelta(days=20))

    b1 = await _offline_booking(client, ops, batch.id, "Arun Leader", 2)
    assert b1["referredByAdminId"] == staff["id"]
    b_ig = await _offline_booking(client, ops, batch.id, "Instagram", 1)
    assert b_ig["referredByAdminId"] is None

    # Renaming the staff member keeps historical commission and rejects duplicate names.
    renamed = await client.patch(
        f"/api/admin/team/{staff['id']}", headers=sa, json={"fullName": "Arun K"}
    )
    assert renamed.status_code == 200, renamed.text

    dup_create = await client.post(
        "/api/admin/team",
        headers=sa,
        json={
            "fullName": " arun k ",
            "email": f"dup-{uuid.uuid4().hex[:6]}@rawescape.in",
            "role": "trek_leader",
            "password": "GroundCrew2026!",
        },
    )
    assert dup_create.status_code == 409

    dup_rename = await client.patch(
        f"/api/admin/team/{other['id']}", headers=sa, json={"fullName": " arun k "}
    )
    assert dup_rename.status_code == 409

    payroll = await client.get(f"/api/admin/team/payroll?month={_month()}", headers=sa)
    line = next(row for row in payroll.json()["lines"] if row["staffId"] == staff["id"])
    assert line["referredBookingsCount"] == 1
    assert line["referredSeatsCount"] == 2
    assert line["earnedCommissionPaise"] == 2 * 10_000

    # Old name no longer credits anyone; new name credits the renamed staff member.
    old_name_booking = await _offline_booking(client, ops, batch.id, "Arun Leader", 3)
    assert old_name_booking["referredByAdminId"] is None
    new_name_booking = await _offline_booking(client, ops, batch.id, "Arun K", 1)
    assert new_name_booking["referredByAdminId"] == staff["id"]

    payroll2 = await client.get(f"/api/admin/team/payroll?month={_month()}", headers=sa)
    line2 = next(row for row in payroll2.json()["lines"] if row["staffId"] == staff["id"])
    assert line2["referredBookingsCount"] == 2
    assert line2["referredSeatsCount"] == 3
    assert line2["earnedCommissionPaise"] == 3 * 10_000

    # Roster PATCH clears referredByAdminId when changed away, and sets it when changed back.
    cleared = await client.patch(
        f"/api/admin/bookings/{new_name_booking['id']}/roster",
        headers=ops,
        json={"leadReferralSource": "Instagram"},
    )
    assert cleared.status_code == 200, cleared.text
    assert cleared.json()["referredByAdminId"] is None

    restored = await client.patch(
        f"/api/admin/bookings/{new_name_booking['id']}/roster",
        headers=ops,
        json={"leadReferralSource": "Arun K"},
    )
    assert restored.status_code == 200, restored.text
    assert restored.json()["referredByAdminId"] == staff["id"]


# --- Payroll payout ----------------------------------------------------------------------


@pytest.mark.asyncio
async def test_record_salary_is_idempotent_and_lands_in_monthly_overheads(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _, sa = await _make_admin(db_session, R.SUPER_ADMIN)
    staff = await _create_staff(
        client,
        sa,
        fullName="Meera Coordinator",
        role="operations_manager",
        payType="hybrid",
        monthlySalaryInr="15000",
        perTripFeeInr="1000",
    )
    trip = await _trip(db_session)
    first_of_month = today_ist().replace(day=1)
    for code in ("PAY-1", "PAY-2"):
        batch = await _batch(db_session, trip, code, first_of_month)
        resp = await client.put(
            f"/api/admin/batches/{batch.id}/coordinator",
            headers=sa,
            json={"coordinatorAdminId": staff["id"]},
        )
        assert resp.status_code == 200, resp.text
    # A cancelled departure earns no trip fee.
    cancelled = await _batch(db_session, trip, "PAY-X", first_of_month, status="CANCELLED")
    cancelled.coordinator_admin_id = uuid.UUID(staff["id"])
    await db_session.commit()

    month = _month()
    url = f"/api/admin/team/{staff['id']}/payouts"
    paid = await client.post(url, headers=sa, json={"month": month})
    assert paid.status_code == 201, paid.text
    line = paid.json()
    assert line["tripCount"] == 2
    assert line["totalPaise"] == 1_500_000 + 2 * 100_000
    assert line["payout"]["totalPaise"] == 1_700_000

    again = await client.post(url, headers=sa, json={"month": month})
    assert again.status_code == 409

    entries = (
        (await db_session.execute(select(FinanceEntry).where(FinanceEntry.category == "SALARY")))
        .scalars()
        .all()
    )
    assert len(entries) == 1
    assert entries[0].kind == "OVERHEAD"
    assert entries[0].batch_id is None
    assert entries[0].amount_paise == 1_700_000

    pnl = await client.get(f"/api/admin/finance/pnl?month={month}", headers=sa)
    assert any(o["category"] == "SALARY" for o in pnl.json()["overheads"])

    payroll = await client.get(f"/api/admin/team/payroll?month={month}", headers=sa)
    body = payroll.json()
    line = next(row for row in body["lines"] if row["staffId"] == staff["id"])
    assert line["payout"] is not None
    assert body["totalPaidPaise"] == 1_700_000

    audit = (
        await db_session.execute(
            select(AuditLog.details).where(AuditLog.action == "team.payout_recorded")
        )
    ).scalar_one()
    assert audit["total_paise"] == 1_700_000 and audit["month"] == month


@pytest.mark.asyncio
async def test_payout_guards_future_months_zero_due_and_roles(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _, sa = await _make_admin(db_session, R.SUPER_ADMIN)
    _, fin = await _make_admin(db_session, R.FINANCE_MANAGER)
    unpaid = await _create_staff(client, sa)  # all amounts default to 0
    url = f"/api/admin/team/{unpaid['id']}/payouts"

    assert (await client.post(url, headers=sa, json={"month": _month()})).status_code == 422
    future = today_ist().replace(day=1) + timedelta(days=40)
    resp = await client.post(url, headers=sa, json={"month": future.strftime("%Y-%m")})
    assert resp.status_code == 422
    assert (await client.post(url, headers=sa, json={"month": "2026-13"})).status_code == 422
    assert (await client.post(url, headers=fin, json={"month": _month()})).status_code == 403


# --- Batch coordinator -------------------------------------------------------------------


@pytest.mark.asyncio
async def test_coordinator_overlap_warning_and_role_checks(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _, sa = await _make_admin(db_session, R.SUPER_ADMIN)
    _, ops = await _make_admin(db_session, R.OPERATIONS_MANAGER)
    _, fin = await _make_admin(db_session, R.FINANCE_MANAGER)
    leader = await _create_staff(client, sa, fullName="Field Lead")
    writer = await _create_staff(client, sa, fullName="Copy Writer", role="content_manager")
    trip = await _trip(db_session)
    start = today_ist() + timedelta(days=40)
    first = await _batch(db_session, trip, "OVL-1", start, days=3)
    overlapping = await _batch(db_session, trip, "OVL-2", start + timedelta(days=2), days=2)
    separate = await _batch(db_session, trip, "OVL-3", start + timedelta(days=10), days=2)

    options = await client.get("/api/admin/batches/coordinators", headers=ops)
    names = {row["fullName"] for row in options.json()}
    assert "Field Lead" in names and "Copy Writer" not in names

    def assign(batch: Batch, staff_id: str | None, headers: dict[str, str] = ops):
        return client.put(
            f"/api/admin/batches/{batch.id}/coordinator",
            headers=headers,
            json={"coordinatorAdminId": staff_id},
        )

    resp = await assign(first, leader["id"])
    assert resp.status_code == 200 and resp.json()["warnings"] == []
    assert resp.json()["batch"]["coordinatorAdminId"] == leader["id"]

    resp = await assign(overlapping, leader["id"])
    assert resp.status_code == 200
    warnings = resp.json()["warnings"]
    assert len(warnings) == 1 and "OVL-1" in warnings[0]
    # The warning does not block the assignment.
    assert resp.json()["batch"]["coordinatorAdminId"] == leader["id"]

    assert (await assign(separate, leader["id"])).json()["warnings"] == []
    assert (await assign(separate, writer["id"])).status_code == 422
    assert (await assign(separate, None)).json()["batch"]["coordinatorAdminId"] is None
    assert (await assign(separate, leader["id"], headers=fin)).status_code == 403

    audit_count = len(
        (
            await db_session.execute(
                select(AuditLog).where(AuditLog.action == "batch.coordinator_assigned")
            )
        ).all()
    )
    assert audit_count == 4
