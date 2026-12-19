# Admin Dashboard 3.0: master plan

Inventory and delivery order for the full admin roadmap. It extends the existing React, FastAPI and
PostgreSQL application; nothing is rebuilt and no working feature is removed. Inventory date:
2026-12-19, updated the same day after phases 4 to 11 were built.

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
| 1 | Access control: trek leader scoping, controlled overbooking | Built |
| 2 | Daily-operations wave (steps 1 to 10 below) | Built |
| 3 | Launch: `TODO.md` Phases 3 and 4 | Docker, AWS, CI/CD and monitoring are done by the project owner |
| 4 | Booking productivity, notifications, tasks, receipts | Built |
| 5 | Customer CRM, sales pipeline, quotations | Built |
| 6 | Finance depth, vendors, approvals | Built. Standard invoicing: approved for implementation. GST registration: optional, disabled by default. Live GST tax treatment: pending registration and accounting review |
| 7 | Advanced field operations | Built; offline mode waits for a retention decision |
| 8 | Loyalty, campaigns, messaging | Built for manual WhatsApp; automatic sending needs a provider |
| 9 | CMS, brochure and media depth, customer portal | Built |
| 10 | Analytics, reports, automation | Built; the AI assistant needs a provider and a decision |
| 11 | Dark mode, customisation, accessibility and performance review | Built |

The owner builds the DevOps work personally, so phases 4 to 11 continue alongside it.

## Feature inventory

Component names are in `frontend/src/components/admin/`; services are in `backend/app/services/`. File locations: `docs/repo_map.md`.

| # | Group | Status | Still open |
|---|---|---|---|
| 1 | Usability and navigation | Built | None |
| 2 | Overview and attention center | Built | None |
| 3 | Global search and palette | Built | None |
| 4 | WhatsApp Desk | Built | None |
| 5 | Booking management | Partial | Cancelling part of a group waits for a refund policy |
| 6 | Departure Center | Built | None |
| 7 | Traveller check-in | Built | None |
| 8 | Trek leader mobile | Built | None |
| 9 | Transport and accommodation | Built | None |
| 10 | Calendar and capacity | Built | None |
| 11 | Customer CRM | Built | None |
| 12 | Sales pipeline and quotations | Built | None |
| 13 | WhatsApp templates | Built | None |
| 14 | Communication automation | Partial, External | Meta template approval, delivery status, automatic reminders |
| 15 | Finance and expenses | Partial | Standard invoicing: approved for implementation. GST registration: optional, disabled by default. Live GST tax treatment: pending registration and accounting review |
| 16 | Vendors | Built | None |
| 17 | Loyalty and referrals | Built | Off until the owner sets the rates |
| 18 | Marketing campaigns | Partial, External | Automatic sending, email, attribution |
| 19 | Automation builder | Built | Needs the scheduled worker on the server; rules are off by default |
| 20 | Website CMS | Built | None |
| 21 | SEO | Partial | Pages are drawn in the browser, so some social previews may show only the default card |
| 22 | Media library | Built | None |
| 23 | Brochure Studio 2.0 | Partial | Quotation brochure (quotations have their own PDF) |
| 24 | Customer portal | Built | Change requests are answered by staff; nothing changes automatically |
| 25 | Analytics and BI | Built | None |
| 26 | AI assistant | Missing, Approval | Provider, budget and privacy decision first |
| 27 | Staff and tasks | Built | None |
| 28 | Roles and permissions | Built | None |
| 29 | Notification center | Built | None |
| 30 | Offline field operations | Missing, Approval | Data-retention decision first |
| 31 | Dark mode | Built | Admin only; the public site stays light |
| 32 | Settings and reliability | Partial | Backup status (DevOps work) |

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
| GST registration and accountant review | Live GST tax treatment only; standard invoices and receipts do not wait for it |
| AI provider, budget and data rules | Phase 10 assistant |
