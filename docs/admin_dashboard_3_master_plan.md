# Admin Dashboard 3.0: master plan

Inventory and delivery order for the full admin roadmap. It extends the existing React, FastAPI and
PostgreSQL application; nothing is rebuilt and no working feature is removed. Inventory date:
2026-12-19.

**Status key**

| Status | Meaning |
|---|---|
| Built | Works end to end today |
| Partial | Some of the group works; the gap is listed |
| Missing | Nothing usable exists yet |
| External | Needs an outside provider or account before it can work |
| Approval | Needs a cost, dependency or policy decision first |

## Delivery order

| Phase | Content | State |
|---|---|---|
| 1 | Access control: trek leader scoping, controlled overbooking | Backend done |
| 2 | Daily-operations wave (steps 2 to 10 below) | Next |
| 3 | Launch: `TODO.md` Phases 3 and 4 | Docker, AWS, CI/CD and monitoring are done by the project owner |
| 4 | Booking productivity, notifications, tasks, receipts | Planned |
| 5 | Customer CRM, sales pipeline, quotations | Planned |
| 6 | Finance depth, vendors, approvals, invoices | Planned |
| 7 | Advanced field operations, offline mode | Planned |
| 8 | Loyalty, campaigns, messaging | Planned |
| 9 | CMS, brochure and media depth, customer portal | Planned |
| 10 | Analytics, reports, automation, optional AI | Planned |
| 11 | Dark mode, customisation, accessibility and performance review | Planned |

The owner builds the DevOps work personally, so phases 4 to 11 continue alongside it.

## Feature inventory

Component names are in `frontend/src/components/admin/`; services are in `backend/app/services/`.

| # | Group | Status | Already in place | Gap | Phase |
|---|---|---|---|---|---|
| 1 | Usability and navigation | Partial | Five role-aware workspaces, sub-pills, mobile thumb-bar, pagination, exports | URL tabs, pinned and recent pages, saved views, column settings, bulk selection | 2, 4, 11 |
| 2 | Overview and attention center | Partial | `AdminOverviewSection` KPIs and quick links, monthly P&L summary | Computed alerts, next departures, period comparison on all KPIs | 2, 10 |
| 3 | Global search and palette | Partial | `BookingCommandPalette` (bookings only) | Leads, trips, batches, staff, pages and actions | 2 |
| 4 | WhatsApp Desk | Partial | Channels, packages, gear, manual discount, partial payment, referral, roster link, lead and waitlist prefill | Returning-customer lookup, duplicate warning, drafts, receipt upload, payment link | 2, 4 |
| 5 | Booking management | Partial | Filters, roster editor, status changes, refunds, balance payments, check-in, permits, Excel and PDF export | Detail drawer, batch transfer, partial cancellation, no-show, bulk actions | 4 |
| 6 | Departure Center | Missing | Building blocks: coordinator, manifest PDF, batch ledger, permit progress | One-screen departure, readiness, checklist, logistics | 2 |
| 7 | Traveller check-in | Partial | Whole-booking check-in | Per-traveller timestamp and API | 2 |
| 8 | Trek leader mobile | Partial | Leader role, responsive desk, data scoped to assigned departures | Departure view for phones; QR check-in, incident reports later | 2, 7 |
| 9 | Transport and accommodation | Missing | Cost categories in the finance ledger | Vehicle, driver and stay details; multiple vehicles and rooms later | 2, 7 |
| 10 | Calendar and capacity | Partial | Batch list, Repeat Batch, waitlist, audited capacity raise | Month view; recurring batches, booking cutoff, blocked seats later | 2, 4 |
| 11 | Customer CRM | Missing | Customer details live on bookings | Customer table, profile, tags, consent, reviewed merging | 5 |
| 12 | Sales pipeline and quotations | Partial | `AdminLeadsSection`: score, status, notes, export, desk conversion | Assignment, follow-up dates, lost reason, board view, quotations | 5 |
| 13 | WhatsApp templates | Partial | CMS quick templates with `wa.me` links | More templates and variables, communication history | 4, 8 |
| 14 | Communication automation | Partial, External | Booking confirmation and waitlist messages through the Cloud API client | Meta template approval, delivery status, opt-out, reminders | 8 |
| 15 | Finance and expenses | Partial | Ledger in paise, batch and monthly P&L, payroll, refunds | Receipts, approvals, receivables view, reconciliation, invoices | 4, 6 |
| 16 | Vendors | Missing | None | Vendor directory, ledger, due dates, statements | 6 |
| 17 | Loyalty and referrals | Partial | Squad referral codes, staff referral commission | Points ledger, tiers, reversals | 8 |
| 18 | Marketing campaigns | Partial, External | Promo codes: percent or flat, caps, minimums, window, usage limits | Trip-specific promos, consent-based campaigns, attribution; no email provider exists | 8 |
| 19 | Automation builder | Missing | Reservation expiry worker, waitlist trigger | Rule model, job runner, run history, retries | 10 |
| 20 | Website CMS | Partial | Hero, sections, navigation, live preview, section copy | Drafts, scheduling, version history, landing pages, blog | 9 |
| 21 | SEO | Partial | Page metadata component, sitemap route | Per-page overrides, redirects, social preview | 9 |
| 22 | Media library | Partial | Presigned uploads, image processing | Browsable library, tags, usage tracking, safe deletion | 9 |
| 23 | Brochure Studio 2.0 | Partial | Ten templates, per-trip customiser, live preview, branding | QR code, saved presets, versions, quotation brochure | 9 |
| 24 | Customer portal | Partial | Token-protected booking pass: roster, ID photo, emergency contacts, balance payment, gear, certificate | Sign-in, all trips in one place, change and cancellation requests | 9 |
| 25 | Analytics and BI | Partial | P&L and telemetry figures | Trends, sources, occupancy, customers, saved reports | 10 |
| 26 | AI assistant | Missing, Approval | None | Provider, budget and privacy decision first | 10 |
| 27 | Staff and tasks | Partial | Staff profiles, pay, overrides, coordinator overlap warnings | Tasks, availability calendar, reimbursements | 4 |
| 28 | Roles and permissions | Partial | Five roles, five per-user overrides, audit trail | New capabilities, added only with the workspace that needs them | 4 to 10 |
| 29 | Notification center | Missing | None | Stored notifications, read state, preferences | 4 |
| 30 | Offline field operations | Missing, Approval | None | Data-retention review, sync queue, duplicate protection | 7 |
| 31 | Dark mode | Missing | Tailwind `class` mode enabled, no admin dark tokens | Dark tokens and contrast checks | 11 |
| 32 | Settings and reliability | Partial | Site settings, audit log, telemetry drawer, online booking switch | Two-factor sign-in, sessions, webhook history, backup status | 3, 4 |

## Daily-operations wave

| Step | Backend | Frontend | Database | Accepted when |
|---|---|---|---|---|
| 1. Access control | `batch_access.py`, `admin_cms.py`, `id_photos.py` | Overbook option only for batch managers | None | A leader gets 404 on another departure's booking; authorised overbooking raises capacity with an audit entry; simultaneous overbookings stay consistent on PostgreSQL |
| 2. Operations schema | Models and settings schema | None | `batch_operations`, `batch_checklist_ticks`, `travelers.checked_in_at`, `site_settings.operations_config` | Upgrade, `alembic check`, downgrade and re-upgrade pass; existing check-ins are copied |
| 3. Departures API | `departures.py`, `admin_departures.py` | None | None | An unmet mandatory item always blocks readiness; finance appears only with the capability |
| 4. Attention, search, lookup | `attention.py`, `admin_search.py`, operations settings | None | None | Resolved alerts disappear; leaders get scoped search and no customer lookup; phone numbers stay out of URLs |
| **Review** | | | | Backend complete |
| 5. Departure Center | None | `departures/` components, URL tab and batch | None | Survives refresh, Back and shared links |
| 6. Leader phone view | None | Same components, phone layout | None | Partial group check-in and balance collection work at 390px |
| **Review** | | | | Departures usable |
| 7. Home and palette | None | `AdminOverviewSection`, `AdminCommandPalette`, Create menu | None | Every result and action matches the user's role |
| 8. Desk lookup | None | `AdminOfflineBookingDesk` | None | Saved details never overwrite typed text |
| 9. Calendar | None | `AdminBatchesSection`, CSS Grid | None | Month and list views, list by default on phones |
| **Review** | | | | Wave complete |
| 10. Docs | API docs | Repository map, `TODO.md` | None | Remaining features recorded for after launch |

### Endpoints added by the wave

| Endpoint | Access |
|---|---|
| `GET /api/admin/departures`, `GET /api/admin/departures/{batchId}` | Operations, finance, trek leader (assigned) |
| `PUT /api/admin/departures/{batchId}/operations` | Batch managers |
| `PUT /api/admin/departures/{batchId}/checklist/{key}` | Operations, trek leader (assigned) |
| `GET`, `PUT /api/admin/operations-settings` | Operations |
| `GET /api/admin/attention` | Filtered by role |
| `POST /api/admin/search` | Filtered by role; trek leaders see assigned departures only |
| `POST /api/admin/customers/lookup` | Operations |

Super admins have access to every endpoint.

## Standing rules

- **Trek leaders:** may create desk bookings on any open batch; see customer data only for
  departures they coordinate; need a batch ID for a manifest. Reassignment applies on the next request.
- **Overbooking:** `seats_within_capacity` stays. Only staff who manage batches may raise capacity,
  under the row lock and with an audit entry.
- **Money:** integer paise in the ledger; revenue comes from captured payments and processed refunds,
  never from booking totals.
- **Privacy:** no phone numbers or customer details in URLs or logs. ID photos and medical notes are
  kept out of search, customer profiles and any AI feature.
- **Automation:** may never issue refunds, change roles or adjust finances unattended.
- **Content:** business text and thresholds live in PostgreSQL and are edited in the admin.
- **Dependencies and cost:** no new packages, providers or paid services without approval.
- **Definition of done:** real API integration, server-side permissions, loading, empty and error
  states, 390px and 1440px layouts, tests run, documentation updated.

## Decisions needed before later phases

| Topic | Needed for |
|---|---|
| Meta template approval and messaging budget | Phase 8 messaging |
| Email provider | Phase 8 email campaigns |
| Retention period for ID photos and medical notes | Launch, phase 7 offline mode |
| Policy for refunding gear payments on cancellation | Phase 4 cancellations |
| GST registration status | Phase 6 tax invoices |
| AI provider, budget and data rules | Phase 10 assistant |
