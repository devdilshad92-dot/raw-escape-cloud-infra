# GEMINI.md: Raw Escape rules for agy (short form)

Full rules: AGENTS.md (read only the section you need). Repo map: docs/repo_map.md.

## Stack
- Backend `backend/`: Python 3.12, FastAPI, async SQLAlchemy 2, Pydantic v2 (`CamelModel`, camelCase JSON), Alembic, Pytest, Ruff (line length 100).
- Frontend `frontend/`: React 19 + Vite + TypeScript, Tailwind (tokens in `tailwind.config.ts`), Vitest + React Testing Library.
- PostgreSQL 16. Models + Alembic migrations are the schema source of truth.

## Must follow
- Do exactly what the task spec says; touch only the files it lists plus tests that break.
- No git commits, branch changes, stashes or resets. The reviewer commits.
- Never touch Dockerfiles, Terraform, CI workflows, `.env*` or secrets. Add no dependencies.
- Admin routes: guard every endpoint with `require_roles(...)` (`app/api/deps/auth.py`); frontend hiding is never the only check.
- Money: integer paise in the ledger, decimal INR in requests. Booking/payment changes keep row locks and idempotency.
- Every sensitive admin change writes an `AuditLog`; never log passwords, tokens or contact values.
- Zero hardcoding of business content: it comes from PostgreSQL via the API.
- Migrations: new revision on the current head, `op.f()` names per `app/models/base.py`, symmetric downgrade.
- UI: mobile first, inputs 16px, tap targets 44px, keyboard accessible, `prefers-reduced-motion` respected.
  Champagne `#B8894A` is for hairlines only; text uses `champagne-ink`.

## Check your work
Run from the repo root, exactly in this form (other commands are denied), only for the side you changed:
- `backend/.venv/bin/ruff check <changed files>`
- `backend/.venv/bin/pytest -q backend/tests/test_<name>.py`
- `frontend/node_modules/.bin/tsc --noEmit -p frontend/tsconfig.app.json`
- `frontend/node_modules/.bin/vitest run --root frontend tests/<Name>.test.tsx`

Always name the test files from the spec; never run a full suite. Fix failures your change caused, at most 3 rounds, then stop and report.
Never weaken, skip or delete a test to make it pass. Report skipped tests as skipped.

## Saving tokens
- Read only the files and line ranges the spec names; search with grep/rg before opening files.
- Finish with a short report: files changed, anything unsure. No long summaries.
