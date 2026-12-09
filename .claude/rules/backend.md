---
paths:
  - "backend/**"
---

# Backend Rules (`/backend`)

- **Stack:** Python 3.12, FastAPI, Async SQLAlchemy 2, Pydantic v2 (`CamelModel`), Alembic, `boto3`, Pytest, Ruff.
- **Concurrency & Payments:** Use DB transactions and `SELECT ... FOR UPDATE` when allocating batch seats; enforce capacity server-side. Verify Razorpay checkout & raw-body webhook HMAC signatures server-side and process webhooks idempotently. Never treat frontend callbacks as payment proof.
- **Auth & S3:** Enforce RBAC (`require_roles` / `require_permissions`) server-side on all `/api/admin/*` and `/api/system/telemetry` routes. Issue short-lived presigned PUT URLs with validated keys/sizes/MIME types; keep private S3 documents private.
- **Verify:** Run `.venv/bin/ruff check . && .venv/bin/pytest -q` inside `backend/` (and check `alembic` migrations if models change).

