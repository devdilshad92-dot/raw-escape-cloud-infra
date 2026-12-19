# Repository Map (`raw-escape-cloud-infra`)

Modular monolith trek booking & CMS platform (`React + Vite` storefront/admin + `FastAPI + PostgreSQL 16` backend).

## Structure & Entrypoints

- `frontend/src/main.tsx`, `frontend/src/App.tsx`: Vite/React 19 SPA routes (`/`, `/destinations`, `/destinations/:slug`, `/book/:batchId`, `/booking/:bookingId`, `/admin/login`, `/admin/dashboard`).
- `frontend/src/pages/`, `frontend/src/components/`, `frontend/src/services/`, `frontend/src/context/`: Storefront & admin views, typed API clients, in-memory `AdminAuthProvider`.
- `frontend/src/components/admin/departures/`: Departure Center (list, roster and scan check-in, checklist, logistics, transport and rooms, incidents). Check-ins made without signal wait in `services/checkInSync.ts` (memory only). Admin tab and departure live in the URL (`?tab=&batch=`).
- `frontend/src/components/admin/bookings/`: booking drawer (details, timeline, notes, payments; opens from `?tab=bookings&booking=`) and saved views. Tasks, notification bell and repeat-batch dialog sit in `components/admin/`.
- `frontend/src/components/admin/customers/` and `quotations/`: customer directory, profile drawer (`?tab=customers&customer=`), duplicate merge, quotation list and editor. API client: `services/customersApi.ts`. The lead list and board are in `AdminLeadsSection.tsx`.
- `frontend/src/components/admin/locations/`: location library (`?tab=locations`): list, drawer, form and the reusable `LocationPicker`, also used in the trek form. API client: `services/locationsApi.ts`; favourites and recents: `hooks/useLocationShortcuts.ts`. Backend: `services/locations.py`, `routes/admin_locations.py`.
- `frontend/src/components/admin/trek-form/`: trek form parts: day editor, editable choice lists, templates, copy a trek, place suggestions, progress and unsaved-changes dialog. Rules are pure functions in `utils/{trekAdvice,trekCompleteness,trekSections,locationSuggestions,tripDraft}.ts`.
- `frontend/src/components/admin/finance/`: vendors and bills, receivables, payment reconciliation, expense approvals, staff reimbursements. API client: `services/financeOpsApi.ts`.
- `frontend/src/components/admin/insights/`: demand and forecast, follow-ups, travel credit, money checks, trek page check, policies and alerts, plus the cost plan and leader suggestions shown inside a departure. API client: `services/insightsApi.ts`; loading and actions: `hooks/useAdminResource.ts`, `hooks/useAdminAction.ts`. Backend: `services/insights/`, `routes/admin_insights.py`.
- Booking changes (cancel or move seats, return money, credit, gear): `components/admin/bookings/BookingChangesPanel.tsx`, client `services/bookingChangesApi.ts`; backend `services/cancellations.py`, `booking_moves.py`, `travel_credits.py`. Customers see the rules through `components/booking/RefundRulesList.tsx`.
- Waivers: text versions in `components/admin/insights/WaiverEditor.tsx`; signing form shared by customers and staff in `components/waiver/`; client `services/waiverApi.ts`; backend `services/waivers.py`.
- Typed commands in the admin search: `utils/paletteCommands.ts` (fixed patterns, no outside service).
- Staff availability, reimbursements and notification preferences: `AdminAvailabilitySection.tsx`, `NotificationBell.tsx`, client `services/staffOpsApi.ts`; backend `services/availability.py`, `reimbursements.py`, `notifications.py`. A new notification kind must be added to `NOTIFICATION_KINDS`.
- `frontend/src/components/admin/campaigns/`, `loyalty/` and `messaging/`: manual WhatsApp campaigns, loyalty settings, message templates and the template picker. API client: `services/loyaltyMessagingApi.ts`. Backend: `services/loyalty.py`, `services/messaging.py`.
- CMS depth: `components/admin/AdminPagesSection.tsx` (pages and journal), `AdminMediaLibrarySection.tsx`, `ContentVersionDrawer.tsx`, `AdminRedirectsPanel.tsx`. API client: `services/cmsDepthApi.ts`. Backend: `services/content_pages.py`, `content_versions.py`, `media_library.py`, `redirects.py`.
- Analytics and automations: `components/admin/analytics/`, `components/admin/automations/`, backend `services/analytics.py`, `services/automations.py`, worker `app/workers/automations.py` (rules are off by default).
- Customer portal: `pages/MyTripsPage.tsx` (token in memory only), `components/admin/AdminChangeRequestsPanel.tsx`, backend `services/customer_portal.py`.
- Shared rules: `services/admin_sessions.py` (staff sign-ins that can be ended), `api/deps/booking_access.py` (booking ownership from headers), `core/search.py` (safe search patterns), frontend `utils/bookingStatus.ts`.
- Admin look and preferences: `frontend/src/styles/adminPalette.ts` (light/dark pairs behind Tailwind's background, text and line colours; dark only under `html[data-admin-theme='dark']`), `styles/admin-dark.css`, `hooks/useAdminTheme.ts`, `hooks/useAdminPreferences.ts` (pins, recent tabs, density, booking columns: keys only, per admin, in localStorage), `components/admin/AdminSessionsDrawer.tsx`. Wrap customer-facing previews in `admin-light-preserve`.
- `frontend/tests/`: Vitest + React Testing Library specs (`tests/*.test.{ts,tsx}`).
- `backend/app/main.py`: FastAPI entrypoint wiring API routers and middleware.
- `backend/app/api/routes/`: `public.py`, `bookings.py`, `payments.py`, `admin_auth.py`, `admin_cms.py`, `admin_departures.py`, `admin_booking_actions.py`, `admin_tasks.py`, `admin_notifications.py`, `admin_search.py`, `media.py`, `system.py`, `seo.py`.
- `backend/app/models/`, `schemas/`, `services/`, `integrations/`, `workers/`: Async SQLAlchemy models, Pydantic v2 `CamelModel` contracts, atomic seat-locking/payment/CMS services, Razorpay/WhatsApp/S3 integrations.
- `backend/alembic/`, `backend/scripts/seed.py`: Schema migrations and idempotent local seed script (five flagship treks live in `backend/scripts/flagship_treks.py`).
- `docker-compose.yml`: Local PostgreSQL 16 service (`raw-escape-postgres`).
- `docs/`: API specs (`docs/api/`) and deployment runbooks (`docs/deployment/`).

## Build, Lint & Test Commands

- Frontend (`cd frontend`): `npm run dev` | `npm run build` | `npm run lint` | `npm test -- --run`
- Backend (`cd backend`): `.venv/bin/uvicorn app.main:app --reload` | `.venv/bin/alembic upgrade head` | `.venv/bin/pytest -q` | `.venv/bin/ruff check .`
- Local DB: `docker compose up -d postgres`
