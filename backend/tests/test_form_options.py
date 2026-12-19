"""Editable trek-form dropdown options (L8) and migration seed checks."""

import importlib.util
from pathlib import Path

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import AdminRoleSlug, AuditLog
from tests.test_rbac_team import _make_admin


def test_migration_seeds_have_no_duplicates() -> None:
    path = (
        Path(__file__).resolve().parents[1]
        / "alembic"
        / "versions"
        / "a9c1e3f5b7d0_form_options_and_trek_templates.py"
    )
    spec = importlib.util.spec_from_file_location("seed_migration", path)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)

    expected_groups = {"STAY", "MEAL", "DIET", "TERRAIN", "TRANSPORT", "SEASON", "DIFFICULTY"}
    found_groups = {group for group, _ in module._SEED_GROUPS}
    assert found_groups == expected_groups
    for group, labels in module._SEED_GROUPS:
        keys = [" ".join(label.split()).casefold() for label in labels]
        assert len(keys) == len(set(keys)), f"Duplicate seed label in {group}"


@pytest.mark.asyncio
async def test_add_duplicate_reactivate_replace_and_audit(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    _, ops = await _make_admin(db_session, AdminRoleSlug.OPERATIONS_MANAGER)
    _, content = await _make_admin(db_session, AdminRoleSlug.CONTENT_MANAGER)

    initial = (await client.get("/api/admin/form-options", headers=content)).json()
    assert set(initial["groups"].keys()) == {
        "STAY",
        "MEAL",
        "DIET",
        "TERRAIN",
        "TRANSPORT",
        "SEASON",
        "DIFFICULTY",
    }

    # Add once -> 201; add again with different case/spaces -> 200 unchanged.
    first = await client.post(
        "/api/admin/form-options/TERRAIN", headers=ops, json={"label": "  Volcanic   ash "}
    )
    assert first.status_code == 201, first.text
    item = first.json()
    assert item["label"] == "Volcanic ash"
    assert item["isActive"] is True

    second = await client.post(
        "/api/admin/form-options/TERRAIN", headers=content, json={"label": "volcanic ash"}
    )
    assert second.status_code == 200
    assert second.json()["id"] == item["id"]

    # Add another, then replace list swapping order and deactivating first.
    other = (
        await client.post("/api/admin/form-options/TERRAIN", headers=ops, json={"label": "Scree"})
    ).json()
    replaced = await client.put(
        "/api/admin/form-options/TERRAIN",
        headers=ops,
        json={
            "items": [
                {"id": other["id"], "label": "Scree", "isActive": True},
                {"id": item["id"], "label": "Volcanic ash", "isActive": False},
            ]
        },
    )
    assert replaced.status_code == 200, replaced.text
    assert [row["label"] for row in replaced.json()] == ["Scree", "Volcanic ash"]
    assert replaced.json()[1]["isActive"] is False

    # Re-adding an inactive option reactivates it.
    reactivated = await client.post(
        "/api/admin/form-options/TERRAIN", headers=ops, json={"label": "Volcanic Ash"}
    )
    assert reactivated.status_code == 200
    assert reactivated.json()["id"] == item["id"]
    assert reactivated.json()["isActive"] is True

    # Duplicate label in PUT -> 422.
    dup_put = await client.put(
        "/api/admin/form-options/TERRAIN",
        headers=ops,
        json={
            "items": [
                {"label": "Scree", "isActive": True},
                {"label": "  scree ", "isActive": True},
            ]
        },
    )
    assert dup_put.status_code == 422

    # Foreign id from another group -> 422.
    stay = (
        await client.post("/api/admin/form-options/STAY", headers=ops, json={"label": "Cabin"})
    ).json()
    foreign = await client.put(
        "/api/admin/form-options/TERRAIN",
        headers=ops,
        json={"items": [{"id": stay["id"], "label": "Cabin", "isActive": True}]},
    )
    assert foreign.status_code == 422

    # Omitted rows are deleted.
    pruned = await client.put(
        "/api/admin/form-options/TERRAIN",
        headers=ops,
        json={"items": [{"id": other["id"], "label": "Scree", "isActive": True}]},
    )
    assert pruned.status_code == 200
    assert [row["id"] for row in pruned.json()] == [other["id"]]

    audits = list(
        (
            await db_session.execute(
                select(AuditLog).where(AuditLog.action == "form_options.updated")
            )
        ).scalars()
    )
    assert len(audits) >= 4


@pytest.mark.asyncio
async def test_form_options_roles(client: AsyncClient, db_session: AsyncSession) -> None:
    _, finance = await _make_admin(db_session, AdminRoleSlug.FINANCE_MANAGER)
    _, leader = await _make_admin(db_session, AdminRoleSlug.TREK_LEADER)
    for headers in (finance, leader):
        assert (await client.get("/api/admin/form-options", headers=headers)).status_code == 403
        assert (
            await client.post(
                "/api/admin/form-options/STAY", headers=headers, json={"label": "Camp"}
            )
        ).status_code == 403
        assert (
            await client.put("/api/admin/form-options/STAY", headers=headers, json={"items": []})
        ).status_code == 403
