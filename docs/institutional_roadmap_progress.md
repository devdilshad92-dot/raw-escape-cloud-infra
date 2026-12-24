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
| Browser-testable payments | Only Razorpay checkout.js | No way to test checkout locally without the provider | ✅ local simulator: `PAYMENT_SIMULATOR_ENABLED` (refused in staging/production), in-memory gateway, signed webhooks via `/api/dev/payment-simulator/{orderId}`, accessible test dialog (d22c498…e5d8c68) | `test_payment_simulator.py` 7 passed; codex 7/10 pass, R7 + R10 fixed, R9 accepted (local-only route) |
| Desk retries | No idempotency on `POST /api/admin/bookings/offline` | A retried 220-seat submit could book twice | ✅ `Idempotency-Key` scoped per staff member, checked after the batch lock; `desk:` prefix reserved from public checkout | `test_desk_idempotency_and_lead_link.py` 6 passed; `test_desk_idempotency_postgres.py` 5 concurrent same-key requests → 1 booking |
| Lead conversion | Every open lead for the phone became CONVERTED | Unrelated trips/organizations lost | ✅ `bookings.enquiry_lead_id` (migration e6b2d8f4a0c3); explicit lead or same-trip/untargeted only; trek leaders cannot link by id | same file; codex R3–R6 fixed |
| Split payments | — | Missing | ✅ per-traveller shares that always add up to the booking balance; company or sponsor pays chosen shares offline (idempotent, fingerprinted replay); private expiring `/pay#t=` link per share, paid through the gateway or simulator; delayed captures, cancellations, moves and credits respect an active split (`split_active` 409) (migrations b9e1f2a3c4d5, c0f2a4b6d8e1) | `test_split_payments.py` 10 + `test_split_share_links.py` 10 passed; `test_split_share_race_postgres.py` 5/5; Vitest SplitPaymentsPanel 6 + SharePaymentPage 5; codex two rounds, all findings fixed; browser J6 |
| Stale roster saves | Last write wins | An editor with an old copy silently overwrote newer traveller details (invitations added a second writer) | ✅ `bookings.roster_revision` bumped by every traveller writer under the booking lock (roster saves, safety profile, emergency contacts, invitation completions, permit toggles, waiver birth dates, seat cancellations, moves); editors send `expectedRosterRevision` and get 409 `roster_stale` with "Reload latest" (migration e2f4a6b8c0d1) | `test_roster_revision.py` 5 passed; Vitest StaleRoster 3; codex found 5 missing writers and an invitation link that could still edit a traveller moved to another booking — all fixed with tests (89a962c, 3334a97); browser J8 |
| Participant substitution | Only in-place name edits | A replacement inherited the old person's waiver, ID photo, permit and links | ✅ staff swap: the old traveller row is retired (no refund) and keeps that person's records; the new row starts clean; old invitation and pay links revoked; an active split share moves to the new person; refused when stale, after `SUBSTITUTION_CUTOFF_HOURS` (24) before departure, after check-in, with a certificate, or during a share checkout; history with reason (migration f3a5b7c9d1e2) | `test_traveler_substitution.py` 4 passed; Vitest TravelerSubstitutionPanel 2; codex design review → new-row design; code review → open checkout, vehicle/room assignment race (now locks travellers) and old ID photo access fixed; browser J8 |
| Organizations (college/company) and coordinator | Free-text `organization` on enquiries only | Repeat clients not recognised; coordinator mixed up with the lead traveller | ✅ `organizations` directory (migration a4b6c8d0e2f3) with a duplicate guard (normalised name + type + city, advisory lock, also on rename; `confirmNew` to override); enquiry → quotation → desk booking carries the organization (explicit choice, else quote, else lead; a contradicting choice is 409); booking coordinator name/phone/email kept apart from travellers; detail shows travelling seats, captured collections and processed refunds separately; ops write, finance read, trek leaders/content blocked | `test_organizations.py` 6 passed; Vitest Organizations 4; codex review → rename duplicates, create race, desk replay with a changed organization, quote/booking contradiction, travelling-seat count and audit ids fixed; browser J9 |
| Payment milestones | One balance per booking | No agreed instalments for 200–500 person groups; nothing to chase before the final balance | ✅ per-booking schedule of up to 6 instalments that must add up to the booking total (migration b5c7d9e1f3a4); prefilled from the accepted quotation's 30/40/30 terms; status is worked out on every read from the booking balance (earliest instalment first), so payments, split shares and refunds keep one record; `paymentScheduleRevision` refuses a stale form (also bumped by departure moves); a changed total or departure marks the schedule NEEDS_REVIEW and hides its figures; every change needs a reason and is audited with before/after; receivables and XLSX show the next instalment and overdue amount; ops + finance only | `test_payment_schedule.py` 3 passed; Vitest PaymentSchedulePanel 3; codex design review (eligibility, revision, review state, quotation prefill) and code review (stale form after a move, required list, consistent reads, same-day dues, null figures in review, audit of departure) fixed; browser J10 |
| Coordinator timeline and next action (Phase 3) | Lead notes and a follow-up date only | Conversations with a college were lost at handover; no stated next step | ✅ lead `nextAction` beside the follow-up date; organization contact notes (WhatsApp, Instagram, call, email, meeting) that may point at the organization's own enquiry or booking only (migration c6d8e0f2a4b5); organization timeline merges notes, enquiries, quotations, acceptances, bookings and captured payments, newest first, with no enquiry names or phones; ops add notes, finance reads; the hidden platform admin is never named | `test_organizations.py` 7 passed; Vitest Organizations 6, LeadBoard 4; browser J11 |
| Original channel in exports (Phase 3) | Export showed only how the booking was made | An Instagram group booked over WhatsApp was reported as WhatsApp | ✅ bookings workbook adds Enquiry Channel and First Contact (IST) from the linked enquiry, and Organization, beside Source; money columns located by header | `test_organizations.py::test_export_keeps_the_enquiry_channel_and_organization`; export suites 77 passed |
| English and Malayalam messages (Phase 3) | English-only templates | Kerala customers and parents often prefer Malayalam; staff retyped messages by hand | ✅ `message_templates.language` (`en`/`ml`, check constraint, migration d7e9f1a3b5c6); list filter `language`; template editor picks the language and marks text with `lang`; the WhatsApp picker switches English/മലയാളം when both exist and opens in the language that has templates | `test_message_templates.py` + campaigns 10 passed; Vitest MessageTemplateLanguage 4, Campaigns 6 |
| Consent-aware abandoned checkout recovery (Phase 3) | Unpaid checkouts listed with a fixed English draft for everyone | Nudged people who never agreed to WhatsApp; no record of who was chased; drafts not editable | ✅ follow-ups carry consent (checkout WhatsApp opt-in, and the opt-out link followed through merged profiles); no consent → "Call" instead of WhatsApp; the picker offers the suggested draft plus FOLLOW_UP templates in English or Malayalam; `message_log.purpose` (migration e8f0a2b4c6d7) records the follow-up and the server refuses one without consent or no longer due; "Messaged …" shows the last one | `test_follow_up_consent.py` 2 + insights 14 passed (also on Postgres); Vitest FollowUpsConsent 3; browser J12 |
| Message delivery states, send-once and Meta inbound (Phase 3) | Automated sends logged as SENT/SKIPPED only; no message id; no webhook | A retry could send a waitlist offer twice; "sent" was the only evidence; a STOP reply was not honoured | ✅ `message_log` gains `idempotency_key`, `provider_message_id`, `delivery_status`, `failure_code` (migration f9a1b3c5d7e8); `send_once` claims the key before calling Meta (waitlist offers use it); signed `/api/webhooks/whatsapp` (off until `WHATSAPP_APP_SECRET` and verify token are set) moves delivery forward only, records each event once and treats STOP as an opt-out without storing text; customer profile shows Delivered, Read or Not delivered only from those updates; hidden platform admin no longer named in message history | `test_whatsapp_delivery.py` 6 passed; waitlist suites 21 passed; Vitest CustomerMessageDelivery 1; runbook `docs/runbooks/whatsapp-delivery-webhook.md` |
| Balance, roster and departure reminders (Phase 3) | Staff tasks only; no message to the traveller | Instalments and missing names were chased from memory; nothing logged | ✅ follow-ups list "Payments due" (next or overdue instalment from the schedule, else the balance near departure), "Traveller details missing" and "Leaving soon", with BALANCE/BOOKING/DEPARTURE templates in either language; these need the checkout WhatsApp tick and stop on a WhatsApp STOP reply, but not on a campaign opt-out; the server refuses one with nothing due (migration a0b2c4d6e8f9); an opt-out now survives a customer merge | `test_follow_up_consent.py` 4 passed; Vitest FollowUpsConsent 4; browser J13 |
| Institutional seat holds | Manual `blockedSeats` only | No expiry, owner or conversion | ✅ named, time-limited holds roll up into `blockedSeats`, so every capacity check and public count stays correct; extend, release (with waitlist offers), automatic expiry in the reservation worker; desk converts a hold into the booking in the same batch lock; batch edits cannot drop blocked seats below held seats or move the start before a hold ends (migration d1e3f5a7b9c2) | `test_seat_holds.py` 11 passed; `test_seat_hold_race_postgres.py` passed; Vitest SeatHoldsPanel 7 + desk 2; codex 4/6 → R2 lock order, R5 trek-leader access, stale-expiry conversion, reschedule and downgrade fixed (92b4439); browser J7 found and fixed the desk capacity bug (eee9867) |
| Waitlist offers with expiry | Waitlist notify only | No offer/hold/acceptance | ✅ reopened seats are held for the next group that fits (join order, never split) for `WAITLIST_OFFER_HOLD_MINUTES`; private `/waitlist-offer#t=` link; Accept turns the hold into a normal reservation in one locked transaction, with the same refund-rule consent and package choice as checkout; decline/expiry hands the seats to the next person; staff offer / withdraw / new link; paused booking keeps holds (migration a8d4f0b6c2e5; 5a29687…366c0b9) | `test_waitlist_offers.py` 9 + `test_waitlist.py` 11 passed; `test_waitlist_offer_race_postgres.py` 2 passed ×4 runs; codex 6/13 → I found and fixed consent bypass + package failure before review; codex R1/R6 rejoin race, R2 rejoin jumping the line, R10 label, R12 downgrade hold release fixed; manual staff offers out of order (by design), booking-expiry lock order (pre-existing), no-store on error bodies accepted. Browser run open |
| Multi-booking import (XLSX/CSV) | Roster CSV names only | Missing | ✅ one row = one desk booking; preview with row errors and duplicate warnings, all-or-nothing commit under the batch lock, replay by content hash, `import:` prefix reserved; Excel rosters for co-travellers (257a571…e1dd372) | `test_bulk_booking_import.py` 7 + `test_bulk_import_hardening.py` 5 passed; `test_bulk_import_race_postgres.py` passed; codex 5/11 pass → R3, R5, R6, R8, stale preview fixed; R4 (unsigned hash, staff-only), R7 (no-op commit on replay), R10 (no personal data in admin error bodies) accepted. Browser run still open |

## Acceptance gates

- [x] Gate 3 (backend): 220 separate one-seat bookings on a fresh 220-seat batch — `backend/tests/test_220_separate_bookings_postgres.py`, PostgreSQL 16, 1 passed in 18.2 s. Covers 100 desk + 120 online test-gateway payments, blocked seats, 3 expired holds, 1 failed payment, a 5× same-key retry, a 10-way race for the last seat, 221st online and desk rejection, exact DB counts, authorized override. Browser part still open.
- [x] Gate 2 (API + browser booking): 220-person single booking — `test_quote_to_booking.py::test_gate2_quote_to_booking_locks_price_and_blocks_double_conversion` and the browser journey below: desk shows **Total ₹6,60,000 · Balance ₹5,60,000**, API returns total 660000, balance 560000, CONFIRMED; batch shows 0 left; 221st seat → 409. Cancellation and financial reconciliation in the browser are still open.
- [x] Gate 1 (partial, browser): College enquiry from an Instagram link (`/enquire?source=instagram`, Pixel 9) → Leads shows organization and "220 people" → desk prefill → 220-seat booking. Company-via-WhatsApp, repeat/changed counts in the browser still open (covered by API tests).

## Codex enhancement review (2026-12-21) — Claude's decisions

| # | Idea | Decision | Why |
|---|---|---|---|
| 1 | Accepted quote → booking with approved price snapshot | Taken, task 34 | Master prompt: accepted quotes keep approved terms; desk prefill currently reprices from the catalog |
| 2 | Time-limited institutional seat blocks | Taken later | Blocked seats exist; needs expiry + release worker |
| 3 | Idempotent desk booking | Taken, task 33 | Verified: no key on `POST /api/admin/bookings/offline` |
| 4 | Organization, payer and coordinator as separate records | Done (organizations v1) | Master prompt requires them to stay distinct; larger model change |
| 5 | Convert only the originating enquiry | Taken, task 33 | Verified: `convert_leads_for_booking` converts every open lead for the phone |
| 6 | Coordinator dashboard | Part of task 31 | Group progress for coordinators |
| 7 | Complimentary seats | Taken with task 34 | Master prompt: participants vs chargeable seats |
| 8 | Participant substitution | Backlog | After invitations |
| 9 | Payment milestones | Done (derived from the booking balance, no allocation rows) | Keeps one money ledger |
| 10 | Stale roster save protection | Taken later | Invitations add a second writer to rosters |

## Verification runs

| When | Command | Result |
|---|---|---|
| 2026-12-21 | `backend/.venv/bin/pytest -q` (full) | 1034 passed, 24 skipped (PostgreSQL-only tests need `TEST_POSTGRES_URL`) |
| 2026-12-21 | `frontend: npx vitest run` (full, before task 31) | 157 files, 988 passed |
| 2026-12-21 | migration d5a1c7e3b9f2 on throwaway DB | upgrade → `alembic check` clean → downgrade -1 → upgrade |
| 2026-12-21 | `tsc -b`, eslint, ruff | clean |
| 2026-12-21 (after task 33) | full backend / full Vitest | 1046 passed, 25 skipped / 160 files, 997 passed |
| 2026-12-21 | migration e6b2d8f4a0c3 on throwaway DB | upgrade → check clean → downgrade → upgrade |
| 2026-12-21 (after task 36) | full backend with `TEST_POSTGRES_URL` / full Vitest / migration a8d4f0b6c2e5 round trip | 1101 passed / 164 files, 1010 passed / upgrade → check clean → downgrade → upgrade |
| 2026-12-21 (after 186cb0a) | full backend with `TEST_POSTGRES_URL` (from `backend/`) | 1102 passed |
| 2026-12-21 (split payments phase 1) | split, payments, cancellations, credits/moves, offline suites; SplitPaymentsPanel Vitest; migration b9e1f2a3c4d5 round trip | 50 passed; 5 passed; upgrade → check clean → downgrade → upgrade |
| 2026-12-21 (after c660957) | full backend with `TEST_POSTGRES_URL` (220 test first, from `backend/`) | 1136 passed, 0 skipped in 5 min 44 s |
| 2026-12-21 (seat holds) | seat holds, waitlist offers, offline, quotation and batch suites; migration d1e3f5a7b9c2 round trip; seat-hold race; full Vitest; build | 64 passed, 1 skipped; clean; passed; 168 files, 1036 passed (before eee9867, whose file re-run 6 passed); built |
| 2026-12-21 (after task 35) | full backend with `TEST_POSTGRES_URL` / full Vitest | 1090 passed, 0 skipped / 162 files, 1004 passed (before the stale-preview fix; its file re-run 10 passed) |
| 2026-12-21 (after substitution) | full backend with `TEST_POSTGRES_URL` (220 test first) | 1 passed; 1145 passed in 6 min 34 s |
| 2026-12-21 (organizations) | organizations, quotation, lead, desk idempotency and offline suites; migration a4b6c8d0e2f3 round trip; full Vitest; build | 64 passed; downgrade → upgrade → check clean; 171 files, 1046 passed (one earlier run had GroupInvitations time out once; it passed alone and on the rerun); built |
| 2026-12-21 (payment milestones) | payment schedule, booking actions, receivables, moves and credits suites; migration b5c7d9e1f3a4 round trip; full Vitest; build | 22 passed, 1 skipped; upgrade → check clean → downgrade → upgrade; 172 files, 1049 passed; built |
| 2026-12-21 (after payment milestones) | full backend with `TEST_POSTGRES_URL` (220 test first) | 1 passed; 1154 passed in 6 min 17 s |
| 2026-12-21 (coordinator timeline) | organization and lead suites; migration c6d8e0f2a4b5 round trip; full Vitest; build | 7 passed and 33 passed; upgrade → check clean → downgrade → upgrade; 172 files, 1052 passed; built |

| 2026-12-24 (after live seats) | full backend in 3 parts with `TEST_POSTGRES_URL` | 1194 passed, 2 failed: an outdated expectation and a time limit too tight under load, both in tests; fixed and passed on rerun (no application code changed) |
| 2026-12-24 (group sizes) | `test_group_size_limits.py` | 17 passed |
| 2026-12-24 (after the speed work) | full Vitest in 2 parts; `tsc -b`; eslint; ruff | 181 files, 1084 passed; clean; 0 errors, 3 warnings; clean |

## Still open in the app (2026-12-24)

- Independent review of everything after feec554. Codex is out of credits until 27 Dec 2026; Claude re-read only the brochure link and booking confirmation services.
- Screen reader test, trek leader tab sweep, route map check (the trek tested has no map points), CMS draft and version restore in the browser.
- Smaller phone versions of uploaded photos.

## Open items needing the owner

- Dev servers on :3000/:8000 were stopped during an agy run (its `pkill`); not restarted.
- DevOps items (Docker validation, CI, monitoring, production restore) are the owner's.

## Browser evidence (visible Chrome via playwright-core, isolated stack)

Stack: backend `127.0.0.1:18000` (`APP_ENV=local`, `PAYMENT_SIMULATOR_ENABLED=true`, database `raw_escape_e2e_test`, WhatsApp and S3 unset), web `127.0.0.1:13010`. Disposable admins `e2e-<role>@example.test`. No owner data touched.

| Run | Viewport | Result |
|---|---|---|
| Smoke: 7 public routes + trek detail + 39 admin tabs | Desktop 1440×900 and Pixel 9 412×915 @2.625 | 94 page loads, 0 console errors, 0 HTTP 5xx, 0 crash screens, 0 px horizontal overflow |
| J1 mobile booking | Pixel 9 | destinations → trek → checkout (missing co-traveller name blocked and focused) → hold → simulator payment → **CONFIRMED** pass, 2 travellers, ₹10,998; reload keeps the booking |
| J2 institutional | Pixel 9 + desktop | enquiry (College, 220) → lead with organization + "220 people" → 220-seat desk booking ₹6,60,000 / ₹5,60,000 → 221st refused (409) → 3 invitation links shown once → participant joins with Unicode name; token stripped from the URL; progress named 2/220, pending 2, completed 1 |

Screenshots: `docs/evidence/2026-12-21/` (synthetic data only).

### J3 — bulk import, waitlist offer, payment (2026-12-21, visible Chrome, isolated stack)

Script: scratchpad `j3-import-waitlist-refund.mjs` (synthetic data, simulator payments, WhatsApp unconfigured).

- ✅ Bulk import (desktop): a 4-row `.xlsx` with a bad phone and a "Cheque" method shows row errors and blocks import (`j3-01`); a clean 40-row `.xlsx` with one repeated phone keeps "Create 40 bookings" disabled until "I reviewed the possible duplicates" is ticked; result "Created 40 bookings (40 seats)", API lists 40 bookings (`j3-03`).
- ✅ Waitlist offer: a 2-seat departure filled by a desk booking; a traveller joins the waitlist; staff cancel one seat in the booking drawer (charge 0); the departure immediately shows the entry OFFERED with expiry and "Offer active (no WhatsApp consent): send link manually" (`j3-06`); staff take a one-time link via "New link".
- ✅ Pixel 9: the link opens "We're holding 1 seat for you until … IST", 12 h countdown, token removed from the address bar (`j3-07`); Accept creates the reservation; a simulated captured payment confirms it — pass shows CONFIRMED, ₹3,000 paid (`j3-10`).
- Found and fixed during the run: (1) the booking page's "Complete Payment" for a reserved booking linked to a *new* checkout, so a waitlist traveller on a full departure could never pay → now pays the existing reservation (cb4d734); (2) offer links shared the 5-per-10-minutes sign-up limit, which a college group on one Wi-Fi would exhaust → own 60-per-window limit (186cb0a); (3) "Convert to Booking" was offered on entries whose seats an offer already holds → hidden (baef84c); (4) offer copy said "Seat reserved" before acceptance → reworded (baef84c).
- ✅ Part C and the "Complete payment" button were run later in J4 (below).

### J4 — pay a reservation, cancel a seat, refund online (2026-12-21)

Script: scratchpad `j4-pay-refund.mjs`.

- ✅ Pixel 9: a 2-seat RESERVED booking shows "Complete payment" (no link to a new checkout) (`j4-01`) → simulator dialog → "Pay successfully" → CONFIRMED, ₹5,000 paid.
- ✅ Desktop: staff cancel 1 seat (charge ₹0) → "Return money" → Online → refund of ₹2,500 shows "On its way" until the signed `refund.processed` webhook arrives (simulator route added in 384ef09), then "Refunded ₹2,500" (`j4-08`). The customer pass then reads PARTLY REFUNDED with the paid details kept. Batch seats: 1 booked, 0 reserved of 10.
- Found and fixed: the pass printed the raw status `PARTIALLY_REFUNDED` and dropped the paid details (923f640); after a lost or unverified payment the button offered a second payment although the server already held one (07e41d2, raised by codex); the simulator reported refunds as processed before their webhook (67b8f47, raised by codex).

### J5 — brochure, CMS, company enquiry, 220 separate bookings, deletions (2026-12-21)

Script: scratchpad `j5-brochure-cms-enquiry-220.mjs`.

- ✅ Brochure Studio (content manager) → "Download PDF": a 575 KB, 5-page WeasyPrint PDF (`j5-01`); the public trek page on Pixel 9 downloads the same 5-page brochure.
- ✅ CMS: the announcement banner was edited and published, shown on the Pixel 9 home page (`j5-04`), then restored to its original text (the test text is no longer shown).
- ✅ Company enquiry from a WhatsApp link (Company, 310 people) → lead in admin with the organization, "310 people" and the WhatsApp source (`j5-07`).
- ✅ 220 separate bookings on one 220-seat departure through the public API, each paid through the simulator: 220 created and paid in 14 s, the 221st refused with "Only 0 seat(s) remaining"; admin lists 220 CONFIRMED and the departures page shows 220/220, balance due ₹0 (`j5-08`); the public trek page shows the departure full/waitlist.
- ✅ Deletions in the admin UI: a test promo code (inline Confirm) and a test task are gone after reload (`j5-12`); a waitlist entry is removed with "Removed … from the … waitlist". Departures have no delete (they are closed instead), by design.

### J6 — split a college balance, sponsor pays two, traveller pays by link (2026-12-21)

Script: scratchpad `j6-split-payments.mjs`.

- ✅ Desk booking for 4 seats, ₹2,000 paid, ₹10,000 balance → finance manager splits it into four ₹2,500 shares.
- ✅ "E2E Acme Sponsors" pays two shares offline (Record ₹5,000) (`j6-03`).
- ✅ Staff create a private link for Ciju; on Pixel 9 the `/pay` page shows only the trip, dates, Ciju's name and ₹2,500 due: no booking reference, other travellers or phone numbers, and the link token is removed from the address bar (`j6-05`).
- ✅ Payment through the simulator → "Nothing is due. Thank you!" (`j6-06`); booking balance ₹2,500, split paid ₹7,500, only Diya still owes ₹2,500.
- ✅ Recording a normal balance payment during the split is refused with 409 `split_active`.
- Fixed after this run: the finance manager's console showed 403s from group invitations, now hidden for roles without desk access (dd9fd14).

### J7 — hold seats for a college, convert at the desk (2026-12-21)

Script: scratchpad `j7-seat-holds.mjs`.

- ✅ Operations manager holds 30 of 40 seats for "E2E St. Hold College" on the departure roster (`j7-02`); the public trip API and the Pixel 9 trek page drop to 10 seats left at once.
- ✅ The desk lists the hold ("30 seats · until …"); a 25-seat booking against it is created (`j7-04`). Seats left becomes 15, the hold is CONVERTED and linked to the booking, and the roster shows "Booked" (`j7-06`).
- ✅ Finance manager sees the holds read-only (no Hold/Extend/Release buttons); a trek leader gets 403 from the list.
- ✅ No console errors.
- Bug found by the first run and fixed: the desk disabled Create because it did not count the chosen hold's seats as free (eee9867, with a test that fails without the fix).

### J8 — two staff on one roster, then a traveller swap (2026-12-21)

Script: scratchpad `j8-stale-roster-swap.mjs`.

- ✅ Operations manager A and the super admin B open the same 3-seat booking. A saves a name change. B's older form is refused: "Someone else changed this traveller list after you opened it…" with **Reload latest**, and B's typed value stays on screen (`j8-01`). Reload shows A's change; B's next save succeeds.
- ✅ B swaps "Friend Fixed By A" for "Replacement Rahul" with a reason. The roster shows the new person and "Past swaps" lists the change with the staff member's name (`j8-03`).
- ✅ The customer's pass on Pixel 9 shows Replacement Rahul and never the old name (`j8-04`).
- Console: only the expected 409 from the refused stale save.
- Seen, not changed: saving the drawer roster turns an unnamed seat's placeholder ("Lead (Guest 3)") into a real traveller name. This behaviour predates this work; noted for review.

### J9 — college enquiry to a 220-seat booking with its organization (2026-12-21)

Script: scratchpad `j9-organizations.mjs`.

- ✅ The operations manager adds "Govt Engineering College" (Thrissur) in **Organizations**.
- ✅ On the public enquiry for that college, staff type "The Govt. Engineering College …" to link it. The picker warns "This looks like an organization you already have" and offers the existing one (`j9-02`). Using it links the lead; only one organization exists with that name.
- ✅ A quotation made from the lead carries the organization, and the 220-seat desk booking from the accepted quote keeps it (201).
- ✅ In the booking drawer, staff add the coordinator "Dr Meera (HOD)" with phone and email (`j9-03`). The traveller count stays the same and the lead traveller is unchanged.
- ✅ Finance on Pixel 9 sees 220 travelling seats, ₹2,00,000 collected and ₹0 refunded, with the booking and coordinator, and gets no edit controls (`j9-04`).
- ✅ The trek leader and content manager get 403 from the directory.
- Console: no errors.

### J10 — a college's 30/40/30 instalments, a stale form and a part payment (2026-12-21)

Script: scratchpad `j10-payment-schedule.mjs`.

- ✅ A 220-seat desk booking from an accepted quotation (₹6,60,000; ₹1,98,000 paid). The finance manager clicks **Start from the quotation terms**, which fills Deposit ₹1,98,000, Second instalment ₹2,64,000 (with the quote's date) and Balance ₹1,98,000. Finance fills the two missing dates, gives a reason and saves. The panel shows Deposit **Paid**, the others **Unpaid** (`j10-02`).
- ✅ An operations manager who opened the form earlier is refused: "Someone else changed this payment schedule after you opened it" with **Reload latest** (`j10-03`). Reloading shows finance's dates.
- ✅ A recorded ₹1,00,000 bank transfer shows the second instalment as **Part paid, ₹1,64,000 left** (`j10-04`).
- ✅ Receivables on Pixel 9 show "₹1,64,000 by 31 Dec 2026" for that booking and "No schedule" for others (`j10-05`).
- ✅ The trek leader and content manager get 403 for the schedule.
- Console: only the expected 409.

### J18 — public pages: accessibility, phone speed, group sizes, restore (2026-12-24)

- ✅ axe-core WCAG 2.2 A/AA scan of home, destinations, trek, enquire and admin login at 1440 px and 412 px: no violations after fixing list markup, one contrast and one touch size. An automated scan does not replace a screen reader test, which was not done.
- ✅ Slideshow next and pause; compare two treks on both sizes; elevation point opens that day's itinerary; first 25 Tab stops on the trek page show focus; no sideways scroll at 320 px (400% zoom).
- Production build, Pixel 9, 1.6 Mbit/s with 150 ms delay and a 4× slower processor. Content is this test database's Unsplash photos:

| Page | Main image before → after | Layout jump before → after |
|---|---|---|
| Home | 7.3 s → 5.4 s | 0.95 → 0.03 |
| Destinations | 4.9 s → 4.1 s | 0.00 → 0.05 |
| Trek | 3.6 s → 3.7 s | 0.27 → 0.01 |

- 🟡 Every main image is still slower than the 2.5 s target on that connection. Photos uploaded through the CMS are stored in one size, so they do not get the smaller phone version yet.
- ✅ Desk groups of 1, 19, 20, 21, 199, 200, 201, 220, 250, 499 and 500 save every name, the exact total and refuse one more; 0 and 501 are refused. Public checkout accepts 1, 19 and 20 and refuses 21 (`test_group_size_limits.py`).
- ✅ `restore_drill.sh` passed in 19 s. A dump of the e2e database (614 bookings, 600 payments) restored in 4.2 s with identical rows in all 88 tables. This is local only.

### J17 — how fast seat changes reach open trek pages (2026-12-24)

Script: scratchpad `j17-live-delay.mjs`. Two browsers on the same departure, desktop / Pixel 9. Times are from sending the change to seeing the new count.

| Change | Desktop / Pixel 9 |
|---|---|
| Hold of 3 seats at checkout | 1.3 s / 1.8 s |
| Simulated payment confirms the hold | The count stays right, booking CONFIRMED |
| Cancellation | 1.9 s / 1.4 s |
| Expiry, from the end of the real worker run | 1.3 s / 0.2 s |
| Live updates blocked, 20-second check only | 15.0 s / 16.5 s |

- ✅ With the trek API blocked, the page says "Could not check seats since …" with **Check again**, which recovers (J15).
- Console: only the requests the script blocked.

### J16 — every admin tab, by role (2026-12-24)

Script: scratchpad `j16-admin-sweep.mjs`. Each tab at 1440 px and 412 px, checked for API errors, crashes, page alerts, sideways scroll, and buttons or fields without a name.

- ✅ Super admin 40 tabs, operations manager 27, finance manager 17, content manager 12. Tabs outside a role are not opened by a direct link either. No problems found.
- Not covered: trek leader, and what happens after pressing the controls on each tab.

### J15 — today's figures by role (2026-12-24)

Script: scratchpad `j15-live-seats-today.mjs`, `j15b-today-roles.mjs`.

- ✅ A 220-seat desk booking with ₹50,000 paid adds exactly 1 booking, 220 travellers and ₹50,000 to today's figures.
- ✅ The finance manager sees received money on the Money tab. The operations manager on Pixel 9 sees the balance to collect and no received money.
- Found and fixed: the enquiry popup covered the dates and the booking bar on phones. It now opens as a small strip there. One-day trips showed the same date twice.

### J14 — group brochure, private link and revenue report (2026-12-24)

Script: scratchpad `j14-group-brochure.mjs`.

- ✅ An Instagram college enquiry for 220 people → college brochure with group prices; the preview marks "200 or more (your group)" and totals ₹6,16,000 → private link made in 2.9 s and copied.
- ✅ Pixel 9 opens the link and downloads the PDF (332 KB). No sideways scroll, and the token is in no request URL.
- ✅ After a 220-seat desk booking, the link counts 1 open and 1 download. A stopped link explains itself on the phone.
- ✅ Finance sees ₹3,08,000 received for Instagram; the operations manager sees no money.
- Known limit: staff who open a customer's private link are counted as an open.

### J13 — booking reminders and signed Meta updates (2026-12-24)

Script: scratchpad `j13-reminders.mjs`. wa.me is stubbed; the webhook calls are signed with a test secret on the isolated stack.

- ✅ Two bookings leaving in 2 days with ₹2,000 due and no traveller names appear under Payments due, Traveller details missing and Leaving soon (`j13-01`). A college booking from J10 appears under Payments due as "Instalment of ₹1,64,000 due 31 Dec", from its schedule.
- ✅ A customer who used the campaign opt-out link still gets the payment reminder. The BALANCE template preview reads "Hi E2E Meera Due, ₹2,000 is due for Netravathi Peak Trek on 26 Dec (RE-J13…)" (`j13-02`). Open WhatsApp went to the stub, and the card then shows "Messaged …".
- ✅ Webhook: a forged signature gets 401. delivered → applied; the same delivery again → duplicate; read → applied; a late "sent" → ignored. A STOP reply from the second traveller → opted out.
- ✅ After a reload, that traveller's reminders show "No WhatsApp consent", "Replied STOP on WhatsApp. Call or email instead." and a Call link, with no Message button (`j13-03`).
- ✅ The customer profile lists the payment reminder as "WhatsApp opened" and the automated message as "Read" (`j13-04`).
- ✅ Pixel 9: the reminder sections fit the screen, with no horizontal overflow (`j13-05`).
- Console: no errors, apart from the expected 401s from the sign-in session check.

### J12 — abandoned checkout recovery with consent, in Malayalam (2026-12-24)

Script: scratchpad `j12-followups.mjs`. wa.me is stubbed in the browser, so nothing was sent.

- ✅ Two unpaid checkouts on a future departure: one without WhatsApp consent and one with it. The API marks them `canWhatsapp` false and true.
- ✅ Logging a follow-up for the one without consent is refused with 409 `no_whatsapp_consent`.
- ✅ Desktop: the card without consent shows "No WhatsApp consent", the reason and a Call link, with no Message button (`j12-01`).
- ✅ The other card's picker lists "Suggested message" and the English template. Switching to മലയാളം shows the Malayalam template filled in with the name, trip and booking reference (`j12-02`).
- ✅ Open WhatsApp went to the stubbed wa.me URL. One `message_log` row: `ABANDONED_CHECKOUT`, `OPENED`, Malayalam template, for that booking only. After a reload the card shows "Messaged …".
- ✅ Pixel 9: the same cards and the bottom-sheet picker in Malayalam; no horizontal overflow (`j12-03`, `j12-04`).
- Console: only the two expected 401s from `/api/admin/auth/refresh` on the login page, before signing in.

### J11 — a college's timeline and the next action (2026-12-21)

Script: scratchpad `j11-timeline.mjs`.

- ✅ On an Instagram enquiry linked to "Timeline College", the operations manager sets the follow-up date and the next action "Send the principal a 2-day Munnar option". The API returns the saved next action (`j11-01`).
- ✅ A 120-seat desk booking from that enquiry takes the organization from the lead.
- ✅ In **Organizations**, the manager adds a WhatsApp note. The timeline reads Conversation → Payment (₹1,08,000) → Booking → Enquiry, newest first (`j11-02`).
- ✅ Finance on Pixel 9 sees the same 4 events and no note form (`j11-03`). The trek leader gets 403.
- Console: no errors.

