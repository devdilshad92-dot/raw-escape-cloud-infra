# Raw Escape — MVP Implementation Checklist

## Phase 0: Repository & Setup ✅

- [x] Finalize 7 UI screens and design system in Google Stitch
- [x] Add `AGENTS.md` to `main` branch
- [x] Link `CLAUDE.md` and `GEMINI.md` to `AGENTS.md`
- [x] Add `.gitignore`, `.env.example`, and `README.md`
- [x] Configure frontend and backend environment variables
- [x] Define API contracts and common response/error formats
- [x] Create feature branches and establish Git workflow

---

## Phase 1: Backend API & Database ✅

**Branch:** `feat/fastapi-backend`

### Backend Foundation

- [x] Initialize FastAPI project structure
- [x] Configure application settings and environment validation
- [x] Implement `/health` and `/metrics`
- [x] Configure PostgreSQL and async SQLAlchemy
- [x] Configure Alembic migrations
- [x] Add centralized exception handling and structured logging

### Database

- [x] Create `Settings` model
- [x] Create `Categories` and `Trips` models
- [x] Create `Batches` model
- [x] Create `Bookings` and `Travelers` models
- [x] Create `Payments` and `Refunds` models
- [x] Create `SocialGallery` model
- [x] Create `AdminUsers` and `Roles` models
- [x] Add audit history for important admin and financial operations

### Authentication and Authorization

- [x] Implement secure admin login
- [x] Implement JWT authentication
- [x] Implement backend-enforced role-based access control
- [x] Protect admin endpoints
- [x] Add login rate limiting

### Core APIs

- [x] Implement public site settings API
- [x] Implement categories and destinations APIs
- [x] Implement trip details and itinerary APIs
- [x] Implement batch availability API
- [x] Implement admin CRUD APIs
- [x] Implement S3 presigned upload URL endpoint

### Booking and Payments

- [x] Implement atomic seat reservation using database transactions and `SELECT ... FOR UPDATE`
- [x] Implement reservation expiration and automatic seat release
- [x] Implement Razorpay payment order creation
- [x] Implement webhook signature verification
- [x] Implement idempotent webhook processing
- [x] Implement booking confirmation after verified payment
- [x] Implement payment failure and refund handling
- [x] Implement booking status history

### System

- [x] Implement restricted DevOps telemetry endpoint
- [x] Implement notification service interfaces
- [x] Add backend unit and integration tests
- [x] Add booking concurrency and payment webhook tests

---

## Phase 2: Frontend UI & Admin CMS ✅

**Branch:** `feat/frontend-ui`

### Frontend Foundation

- [x] Setup React + Vite + TypeScript
- [x] Configure Tailwind CSS and Framer Motion
- [x] Implement Raw Escape design system
- [x] Configure API client and environment settings
- [x] Implement loading, empty, validation, and error states

### Customer Website

- [x] Build Landing Page (`/`)
- [x] Dynamic hero and announcement bar
- [x] Category filters and upcoming batch cards
- [x] Instagram/social gallery & floating WhatsApp button
- [x] Build Explore Destinations (`/destinations`)
- [x] Build Trek Details (`/destinations/:slug`)
- [x] Build itinerary, inclusions, exclusions, and pickup points
- [x] Build batch availability and seat selection
- [x] Build Reservation and Checkout (`/book/:batchId`)
- [x] Integrate Razorpay checkout
- [x] Build Booking Confirmation (`/booking/:bookingId`)
- [x] Implement QR booking pass
- [x] Add PDF and calendar downloads after core flow works
- [x] SEO: per-page titles and meta descriptions, canonical URLs, OpenGraph/Twitter tags, TouristTrip JSON-LD, `noindex` on private pages, `robots.txt`, and a backend `/sitemap.xml`

### Admin CMS

- [x] Build protected Admin Login (`/admin/login`)
- [x] Build Admin Dashboard (`/admin/dashboard`)
- [x] Global site settings management
- [x] Homepage content management
- [x] Category and destination management
- [x] Trip and itinerary management
- [x] Batch and seat capacity management
- [x] Booking management
- [x] Payment and refund visibility
- [x] S3 media upload interface
- [x] Role-based admin navigation

### Integration (Early Milestone Checkpoint)

- [x] **Milestone 1:** Connect Homepage & Destinations to real APIs (End-to-End Trek Discovery Flow)
- [x] Test complete customer booking and payment journey
- [x] Test admin CRUD workflows
- [x] Test authorization and error handling

### Conversion, Trust & Community Features

Each feature has backend tests, frontend tests, and API docs in `docs/api/endpoints.md`.

- [x] Trip brochure PDF generator with an admin brochure studio
- [x] CMS trust badges and genuine reference (strikethrough) prices
- [x] Promo codes (percent/flat, validity window, usage limits) and automatic group discounts, with live checkout quotes
- [x] Advance deposit at checkout, with balance tracking and offline balance recording
- [x] Sold-out batch waitlist with WhatsApp seats-reopened alerts
- [x] Trip packing lists, a booking readiness checklist, and context-aware WhatsApp enquiry prefill
- [x] Trek completion certificates (PDF with QR code) and public `/verify-certificate/:code`
- [x] Admin-managed FAQs (landing and trek pages) and a configurable "New to Trekking?" guide
- [x] "Share Your Trek Story" submissions with honeypot, rate limiting, and admin approval
- [x] Trip "How to Reach" notes (bus/train/air/road) and cancellation policy
- [x] Multi-tier trip packages (e.g. pickup cities): server-priced per seat, with their own deposits, booking snapshots, a trek-page selector, and checkout/pass/admin display
- [x] "Gear to Rent or Buy" rate card with optional checkout add-ons: server-priced, never discounted, charged with the first payment, itemized on the pass and in admin
- [x] Categorized packing list on trek pages; older flat lists still work, shown under "Essentials" on trek pages, booking checklists and brochures
- [x] Trek page sticky action bar: per-seat price for the selected package and batch, Book Now/Join Waitlist, and a context-aware WhatsApp button that keeps the floating button clear on phones
- [x] CMS-managed header menu (labels, desktop/mobile visibility, order, CTAs)
- [x] Upcoming Batches filters and card controls configured in admin settings
- [x] Optional elevation and distance profile chart on trek pages, from per-day itinerary altitude and distance
- [x] Vibe badges on trips and batches, and a CMS-configured side-by-side trek comparison on the Destinations page
- [x] Gear added and paid for on the booking pass after confirmation (separate Razorpay payment, webhook-safe, off by default)
- [x] "Check Your Trek Readiness" quiz on trek pages with admin-managed questions, answer weights and per-difficulty advice
- [x] Live base-camp weather (cached Open-Meteo 5-day forecast) & CMS trail condition badges/notes on trips
- [x] Shareable "Split Cost with Friends" group quote calculator with server-verified splits and pre-hydrated share URLs
- [x] Post-booking "Expedition Countdown & Readiness Hub" with calendar GEO coordinates and emergency contact editor
- [x] Interactive visual Altitude Landmark Scale inside trip details with CMS-configurable peak benchmarks
- [x] Trek community Q&A ("Ask an Expedition Leader") with rate-limited public submission and admin moderation queue
- [x] "Bring Your Squad" auto-generated personal referral codes on confirmed passes with checkout discount redemption
- [x] Hardened offline/WhatsApp manual booking (`POST /api/admin/bookings/offline` with `SELECT ... FOR UPDATE`), partial/full balance collection (`record-payment`), check-in toggle, and `pass_access_token` pass security
- [x] Filtered Excel (`.xlsx` with formula-injection sanitization) and print-ready WeasyPrint PDF Field Manifest exports
- [x] CMS quick-WhatsApp templates, Collected vs Pending Balance KPI split, and Dropped/Expired Holds filter

### Business, Legal & Operations Backlog

All business text, legal copy, company details, templates and toggles in this backlog must
be stored in PostgreSQL and edited through the admin CMS (zero hardcoding). The company is
not GST-registered yet, so every receipt and invoice must work without GST by default; GST
fields stay optional behind a CMS toggle that is off by default.

#### Offline / WhatsApp Manual Bookings & Field Operations

- [x] Manual offline booking entry (`POST /api/admin/bookings/offline`) for `WHATSAPP`, `PHONE`, `WALK_IN` and `INSTAGRAM` sources, with row-level seat locking (`SELECT ... FOR UPDATE`), manual discounts, zero/partial/full initial payments, and exclusion from auto-expiry
- [x] Cryptographically random `pass_access_token` on `/booking/:bookingId?token=...`, protecting traveller PII while keeping WhatsApp pass links one-click
- [x] Offline balance payments (`POST /api/admin/bookings/{bookingId}/record-payment`) with a `recorded_by_admin_id` audit trail, plus a mobile base-camp check-in toggle (`PATCH /api/admin/bookings/{bookingId}/check-in`)
- [x] CMS-editable WhatsApp quick-message templates (`SiteSettings`) and a "Dropped / Expired Holds" follow-up filter in Admin Bookings

#### Filtered Booking Exports & Batch P&L Accounting

- [x] Multi-sheet Excel export (`GET /api/admin/bookings/export.xlsx`, `openpyxl`) with `Bookings & Revenue` and `Traveller Manifest` sheets, active filters (`batchId`, `status`, `source`, `search`), and formula-injection sanitization
- [x] Print-ready A4 trip leader field manifest PDF (`GET /api/admin/bookings/export.pdf`, WeasyPrint) with emergency contacts, gear checklist and highlighted balance-due alerts
- [x] Admin batch expense and net profit (P&L) tracker: itemized `finance_entries` ledger in integer paise (per-batch expenses, overheads), P&L computed from captured payments, processed refunds and ledger lines, with a quick expense logger in the Money workspace
- [x] Attach bills/receipts to finance ledger entries (private S3, presigned upload, authorized download)
- [x] Travel credit (issue, use, return, cancel and expiry; separate from refunds). Off until a super admin sets how long it lasts

#### Legal Compliance, Waivers, Insurance & Payment Receipts

- [x] Basic safety waiver and medical self-declaration on the booking pass (acceptance timestamp, emergency contact, blood group, medical notes)
- [x] Traveller waivers: versioned text, one signature per traveller (drawn or typed), guardian consent under 18, signed PDF made from the stored record, departure check. Nobody is asked to sign until a super admin publishes a version
- [ ] Waiver legal wording from the owner's lawyer, then publish it
- [x] Emergency contact with relationship for every traveller (the lead at checkout, others on the booking pass)
- [x] Gear not yet collected is refunded in full in a whole-booking cancellation quote; staff still approve the payment
- [x] Downloadable booking payment receipt PDF (WeasyPrint) built from payment records, with CMS company details and no GST wording
- [x] Standard invoicing, approved for implementation: numbered invoices, advance, balance and refund receipts with branded PDFs, register, export, void and correct, and expiring share links
- [x] GST registration settings: optional, disabled by default (super admin, System > Business & tax)
- [ ] Live GST tax treatment: pending registration and accounting review (tax on advances, credit notes for refunds, and charging tax on top of the price at checkout)
- [x] Signature and stamp image on invoices and receipts issued after it is saved
- [ ] Optional adventure travel insurance checkout add-on, with policy number tracking on the field manifest
- [ ] CMS-managed batch emergency and SOS contacts (nearest hospital, forest range office, rescue team) on the pass and field manifest
- [x] Traveller ID photo upload for forest-permit treks (client-compressed, private S3, presigned PUT/GET, token-gated customer roster with masked ID numbers)
- [x] Delete traveller ID photos 30 days after the trek (`python -m app.workers.id_photo_retention`; needs a daily schedule in production)

#### Admin Command Center & Lead Funnel

- [x] Five-workspace admin Command Center (WhatsApp Desk, Bookings & Refunds, Trips & Batches, Money & P&L, Website & System) with role-aware sidebar, workspace pills and a mobile thumb-bar
- [x] Public `/enquire` "Find Your Trek" lead form that unlocks brochure and pricing, with admin lead tracking
- [x] Convert leads and waitlist entries into prefilled WhatsApp Desk bookings; "Notify WhatsApp" link on waitlist entries
- [x] Cmd/Ctrl+K booking finder in the bookings ledger
- [x] Forest permit progress per batch, Repeat Batch, and per-trip permit badges
- [x] Manual refund of post-booking gear payments from the bookings ledger
- [x] Audit log shows the acting admin's name and role
- [ ] Decide policy for automatically refunding gear payments when a booking is cancelled
- [ ] Visual browser QA of all admin workspaces at 390px and 1440px against the Stitch designs

#### Admin Dashboard 3.0

Status per feature group: `docs/admin_dashboard_3_master_plan.md`.

- [x] Departure Center with readiness checklist, trek leader phone view, per-traveller check-in and QR scan
- [x] Attention list, dashboard-wide search, notifications, staff tasks, saved booking views and bulk actions
- [x] Booking transfer, no-show, offline refunds, internal notes, timeline and payment receipt PDF
- [x] Customer profiles, consent and merging, lead follow-ups, quotations with PDF
- [x] Vendors, bills and payments, receivables, reconciliation, expense receipts and approvals
- [x] Vehicles, rooms and incident reports per departure
- [x] Loyalty ledger, message templates, manual WhatsApp campaigns with opt-out links
- [x] Version history, scheduled publishing, pages and journal, redirects, media library, brochure presets
- [x] Customer "My trips" portal with change requests
- [x] Analytics with saved reports and Excel export; internal automation rules with their own worker
- [x] Admin dark mode, pinned and recent tabs, sign-in sessions, accessibility pass
- [x] Two-factor sign-in for staff (optional per person; set `TWO_FACTOR_KEY` first) and payment webhook history
- [x] Cancel or move part of a group booking (the charge is entered by hand until a policy is published)
- [x] Repeat-safe refunds, and offline refunds for any captured payment
- [x] Cancellation policy versions and partial cancellation (backend; no policy active)
- [x] Cancellation screens, travel credits and rescheduling (plan in `docs/cancellation_and_travel_credit_plan.md`)
- [x] WhatsApp Desk: saved drafts, payment link, payment proof upload
- [x] Booking cutoff time and held-back seats per batch
- [x] Cancel a wrongly recorded vendor payment, with a reason
- [x] Staff availability calendar, reimbursements and notification preferences
- [x] Invoices and receipts with optional GST (off by default)
- [ ] Automatic WhatsApp or email sending (needs a provider, approved templates and a budget)
- [ ] Offline check-in for trek leaders (needs a data-retention decision)
- [ ] AI assistant (needs a provider, budget and privacy decision)

#### Organic Growth & B2B Group Funnel

- [x] CMS trek guides and SEO blog module: admin-authored articles with slug, cover image, SEO metadata and linked trips
- [ ] Corporate and college custom expedition enquiry form (rate-limited, honeypot) with an admin B2B lead tracker
- [ ] Automated post-trek review and loyalty workflow: CMS Google Review link, certificate QR link, and a next-trip loyalty discount code (consent-aware WhatsApp delivery)

---

### Trek Details 2.0 (plan: `docs/trek_details_2_master_plan.md`)

- [x] Require weather location and daily altitude on every new trek, drafts included
- [x] Location library: places, verification, related places and the trek form picker (Upgrade 4.0 Stage 1)
- [x] Batch 1: itinerary details, quick facts, section links, gallery, departures, booking card and sheet
- [ ] Fill in the last missing altitudes: Goa, Wayanad, Netravathi day 1 (the Trips list shows what each trek lacks)
- [x] Trek form: say why Save is blocked, and move to the missing field
- [x] Smart upgrade 4.0 app stages (checklist and leftovers in `docs/raw_escape_smart_upgrade_plan.md`)
- [ ] Owner decisions: publish a refund policy, set credit validity, approve trek places, review alert limits
- [x] Replace the free Open-Meteo forecast: its terms do not allow commercial use (now MET Norway)
- [x] Smart trek creation (4.0 Stage 2): suggestions, day details, choice lists, templates, copy, progress
- [x] Set a real `WEATHER_CONTACT` and check the forecast against the live MET Norway service
- [ ] Batch 2: storytelling content
- [ ] Batch 3: trust and conversion
- [ ] Batch 4: CMS layout, analytics, SEO and speed
- [ ] Batch 5: full QA

---

## Phase 3: Docker, AWS Terraform & CI/CD

**Branches:** `infra/terraform-aws`, `ci/github-actions`

### Containerization

- [ ] Create multi-stage frontend `Dockerfile` (Nginx)
- [ ] Create multi-stage backend `Dockerfile` (Uvicorn)
- [ ] Configure Nginx reverse proxy & caching
- [ ] Configure `docker-compose.yml`
- [ ] Use non-root containers
- [ ] Add container health checks

### AWS Infrastructure

- [ ] Configure Terraform backend and state security
- [ ] Provision VPC and networking
- [ ] Provision EC2
- [ ] Provision Security Groups
- [ ] Provision least-privilege IAM roles
- [ ] Provision S3 media bucket and CORS
- [ ] Configure domain and HTTPS
- [ ] Configure RDS only when justified by budget
- [ ] Configure billing alerts and resource tags

### CI/CD

- [ ] Create GitHub Actions CI workflow
- [ ] Run frontend and backend tests
- [ ] Run linting and formatting checks
- [ ] Build Docker images
- [ ] Run Trivy vulnerability scanning
- [ ] Run `terraform fmt` and `validate`
- [ ] Configure AWS authentication using GitHub OIDC
- [ ] Configure staging deployment
- [ ] Add deployment health checks
- [ ] Document rollback procedure
- [ ] Require approval for production deployment

### Monitoring

- [ ] Configure Prometheus
- [ ] Configure Grafana
- [ ] Create application metrics dashboard
- [ ] Monitor API availability and latency
- [ ] Configure downtime alerts
- [ ] Restrict metrics and infrastructure telemetry

---

## Phase 4: Production Readiness & Launch

- [ ] Test payment success and failure scenarios
- [ ] Test concurrent seat reservations
- [ ] Test reservation expiration
- [ ] Test duplicate webhook delivery
- [ ] Test refund workflows
- [ ] Test mobile responsiveness
- [ ] Perform security review
- [ ] Configure database backups
- [ ] Test database restoration
- [ ] Verify admin authorization
- [ ] Verify production environment variables
- [ ] Complete production deployment
- [ ] Conduct test booking with business approval
- [ ] Launch Raw Escape website
- [ ] Add website link to Instagram profile
- [ ] Monitor first real bookings
- [ ] Document architecture and deployment for portfolio
