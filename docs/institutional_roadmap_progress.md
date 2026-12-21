# Institutional roadmap — progress log

Source: `docs/raw_escape_master_prompt.md`. Resume at the first unchecked item. A box is checked only after its acceptance test passed on branch `feat/institutional-groups`. DevOps items (Docker, Compose, Nginx, Terraform, CI, Prometheus/Grafana) belong to the owner and stay open here.

Legend: ✅ verified · 🟡 partial · ❌ missing · ⛔ blocked (reason)

## Session 2026-12-21 — audit baseline

| Area | Before | Gap found | Fix | Evidence |
|---|---|---|---|---|
| Staff booking limit | Backend `AdminOfflineBookingCreateRequest.seat_count le=500` | Desk UI `MAX_SEATS = 20`; prefill clamps 20 (`deskPrefill.ts`, quotation → desk in `AdminDashboardPage.tsx`) | ✅ 500-seat numeric entry, paged traveller rows (63aa1d6, 527eafc) | `InstitutionalDesk.test.tsx`; Vitest 157 files / 988 passed |
| Institutional enquiry | Backend accepts organization, organizationType, headcount (migration c4935ba45ee8) | Public form, DM entry and lead list never send/show them | ✅ College/Company choice, exact headcount, lead badges (a54d60c, e0b2b3f, 760d2dc) | `AdminLeads.test.tsx`, `InstitutionalDesk.test.tsx` |
| Repeat enquiries | Same phone within 24 h merges | Different trip or organization merged into one lead; conflicting headcount silently dropped | ✅ separate leads; conflict note + "Headcount conflict" chip (e973a20) | `test_enquiry_leads.py` 22 passed |
| Self-service limit | Public checkout `seat_count le=20` | Kept by design; larger groups go through enquiry → quote → staff desk | — | — |
| Participant invitations + group progress | — | Missing | ✅ hashed expiring links, staff + coordinator management, participant page `/join#t=` (e79c2da…b9f90b9) | `test_traveler_invitations.py` 11 passed; codex review: 4 findings fixed, 10-point security checklist 9 pass + 1 by design (CSV of links) |
| Split payments | — | Missing | planned | — |
| Waitlist offers with expiry | Waitlist notify only | No offer/hold/acceptance | planned | — |
| Multi-booking import (XLSX) | Roster CSV names only | Missing | planned | — |

## Acceptance gates

- [x] Gate 3 (backend): 220 separate one-seat bookings on a fresh 220-seat batch — `backend/tests/test_220_separate_bookings_postgres.py`, PostgreSQL 16, 1 passed in 18.2 s. Covers 100 desk + 120 online test-gateway payments, blocked seats, 3 expired holds, 1 failed payment, a 5× same-key retry, a 10-way race for the last seat, 221st online and desk rejection, exact DB counts, authorized override. Browser part still open.
- [ ] Gate 2: 220-person single booking — API test exists (`test_college_group_fills_batch_and_cancellation_restores_capacity`); browser and reconciliation open.

## Codex enhancement review (2026-12-21) — Claude's decisions

| # | Idea | Decision | Why |
|---|---|---|---|
| 1 | Accepted quote → booking with approved price snapshot | Taken, task 34 | Master prompt: accepted quotes keep approved terms; desk prefill currently reprices from the catalog |
| 2 | Time-limited institutional seat blocks | Taken later | Blocked seats exist; needs expiry + release worker |
| 3 | Idempotent desk booking | Taken, task 33 | Verified: no key on `POST /api/admin/bookings/offline` |
| 4 | Organization, payer and coordinator as separate records | Taken later | Master prompt requires them to stay distinct; larger model change |
| 5 | Convert only the originating enquiry | Taken, task 33 | Verified: `convert_leads_for_booking` converts every open lead for the phone |
| 6 | Coordinator dashboard | Part of task 31 | Group progress for coordinators |
| 7 | Complimentary seats | Taken with task 34 | Master prompt: participants vs chargeable seats |
| 8 | Participant substitution | Backlog | After invitations |
| 9 | Payment milestones | Backlog with split payments | Needs the ledger design first |
| 10 | Stale roster save protection | Taken later | Invitations add a second writer to rosters |

## Verification runs

| When | Command | Result |
|---|---|---|
| 2026-12-21 | `backend/.venv/bin/pytest -q` (full) | 1034 passed, 24 skipped (PostgreSQL-only tests need `TEST_POSTGRES_URL`) |
| 2026-12-21 | `frontend: npx vitest run` (full, before task 31) | 157 files, 988 passed |
| 2026-12-21 | migration d5a1c7e3b9f2 on throwaway DB | upgrade → `alembic check` clean → downgrade -1 → upgrade |
| 2026-12-21 | `tsc -b`, eslint, ruff | clean |

## Open items needing the owner

- Dev servers on :3000/:8000 were stopped during an agy run (its `pkill`); not restarted.
- DevOps items (Docker validation, CI, monitoring, production restore) are the owner's.
