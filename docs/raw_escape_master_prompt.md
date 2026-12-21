# Raw Escape implementation master prompt

Act as the lead engineer, product designer and QA owner for Raw Escape Tours & Expeditions. Work in the existing raw-escape-cloud-infra repository. Implement, integrate and verify the complete roadmap below. Start with the business-critical group workflow. Continue through every phase in this session where possible. Keep a durable checklist so the next session can resume at the first unverified item. Give a concise plan and then start coding. A plan or a mock UI alone is insufficient.

## Business outcome

Most leads start in Instagram DMs or WhatsApp. A college coordinator or company HR manager may request a private trip for 220 people before knowing all names. The same departure may instead receive more than 200 distinct bookings. Support both workloads alongside ordinary solo and small-group customers. Keep the organizer, organization, passenger, payer, booking, departure and payment distinct.

The primary journey is Instagram or WhatsApp → attributed enquiry → staff follow-up → customized proposal and brochure → quote approval → capacity allocation → advance or full payment → participant invitations and roster → balance collection → passes and check-in → trip reconciliation → verified reviews and repeat bookings.

## Working agreement

1. Read AGENTS.md, nested instructions, TODO.md if present, docs/repo_map.md, relevant plans, API contracts and runbooks. Inspect git status, branch, migrations, open changes and current tests. Preserve other contributors’ work. Use focused feature branches and small Conventional Commits following project rules. Never rewrite history, discard unrelated changes, or push or deploy without approval.
2. Use Claude, agy and Codex where available and authorized. Assign one coordinator, a single writer per work area and independent review for capacity, payment, privacy and migration changes. Follow the repository’s model-specific guidance. Give helpers bounded tasks and no production secrets. Verify their work yourself. If a helper is unavailable, continue directly.
3. Inventory each requirement as verified, partial, missing or blocked, with file references and executable acceptance checks. Reuse the existing React/Vite/TypeScript/Tailwind and FastAPI/SQLAlchemy/PostgreSQL modular monolith. Avoid duplicate modules. Keep business copy, imagery, offers and prices in the PostgreSQL CMS. Use existing components, providers and design tokens. No new paid services, infrastructure or architectural rewrites without justification and authorization.
4. Use isolated synthetic data, local PostgreSQL 16 and test providers. No real charges, refunds, messages, production writes, customer exports or production restores. Keep the owner’s local data and CMS switches intact. Run available checks without waiting for routine confirmations. For a genuine business decision, state the issue, choose a reversible local assumption where safe and continue independent work.
5. Keep money in exact units with explicit currency and rounding. Enforce authorization, ownership, capacity, consent and validation on the server. Preserve audited financial records. Keep sensitive data out of public URLs, analytics, logs and persistent browser storage. Follow the existing private document and media rules.

## Start from the actual implementation

Recheck these handoff observations against the current branch. Do not mark them complete based on this document.

- The existing system has lead capture and attribution, a quotation editor, Brochure Studio, CMS, waitlist notifications, desk booking, a traveler portal, QR check-in, finance and analytics. Verify which workflows are actually connected.
- A local API test passed for one 220-person offline booking at ₹3,000 each, ₹100,000 advance, ₹560,000 due, full-batch rejection and cancellation. That test did not exercise 220 separate orders or browser checkout.
- Batch and quotation schemas have supported 500. Recent backend changes extended staff booking and roster schemas and added organization, organizationType and headcount fields. Verify the migrations and downstream integrations. Check backend/app/schemas, backend/app/services/admin_cms.py, leads.py, booking_exports.py and backend/tests/test_offline_bookings_and_exports.py.
- Inspect frontend/src/components/admin/AdminOfflineBookingDesk.tsx, RosterImport.tsx, DirectEnquiry.tsx, AdminLeadsSection.tsx, quotations/QuotationEditor.tsx, frontend/src/pages/AdminDashboardPage.tsx, EnquirePage.tsx, frontend/src/utils/deskPrefill.ts and rosterCsv.ts. Search for every 20-seat clamp, 19-person import limit, 7+ fallback, related draft/roster/document limits and conflicting types. Preserve unrelated limits such as the number of saved drafts. Verify the server’s ordinary self-service limit before changing it.
- Route pins, brochure history, saved-trip sorting, data-saving carousel and section reordering have recent work. Verify the current migration head, stale update handling, accessibility and mobile layout. Run the restore drill again after the latest migration. Check for concurrent changes before each commit.

## Phase 1 — Institutional sales and 200+ capacity

- Support College, Company and ordinary enquiries on public forms, staff DM entry and permitted bot ingestion. Capture organization, coordinator, contact details, exact headcount, preferred dates, trip, pickup, budget, invoice requirements and notes as appropriate. Avoid collecting unnecessary identity data at enquiry time. Keep the original channel, campaign and first-contact date. Support repeat enquiries from the same coordinator for different trips or organizations without merging unrelated groups. Make conflicting headcounts visible to staff.
- Carry the exact headcount into estimates, per-person quantities, package comparisons, proposal PDFs, quote totals, approved price snapshots, desk prefill, drafts, reservations, invoices, exports and manifests. Keep 7+ for broad discovery only. Never silently change 220 to 7 or 20. Distinguish participants from chargeable seats and complimentary staff where supported. Make discounts, transport, accommodation, meals, add-ons and taxes explicit. Do not invent tax rules.
- Give coordinators an online group enquiry and approved quote acceptance path. Give operations a fast offline flow with numeric seat entry, capacity breakdown, duplicate prevention and roster-later support. Support at least 220 participants in one approved booking and 220 individual bookings on one batch. Support up to the validated departure limit. Do not open unrestricted public inventory holds. Route groups above normal checkout limits to a clearly labeled staff-approved flow. Support private departures without publishing them in public search.
- Add CSV and Excel import for participant lists and a separate validated multi-booking import where required. Supply downloadable templates, explicit lead inclusion rules, Unicode names, row errors, duplicate review, preview, safe size limits, explicit confirmation and retry protection. Reject partial or malformed submissions without silent data loss. Do not infer identity from a name alone. Paginate or virtualize large editable rosters. Confirm before replacing existing entries. Support authorized correction and audited cancellation.
- Use database transactions, row locks, idempotency and capacity constraints for all online, offline, move, cancellation, blocked-seat and waitlist flows. Respect existing policy for authorized overrides and hard ceilings. Quote creation alone must not consume inventory. Make hold expiry and release retry-safe. Explain insufficient capacity and offer alternatives without an automatic overbooking or unapproved batch split.
- Provide group progress for invited, completed, waived, paid, outstanding, checked-in and missing details. Give participants scoped, expiring, revocable invitations to complete only their own data. Keep coordinators’ access role-appropriate. Use private storage for ID documents. Support QR passes, duplicate check-in prevention, offline synchronization and printable manifests, including transport and room assignments.

## Phase 2 — Payments, customer portal and operations

- Preserve existing small-group checkout. Support organizer-paid, advance and balance, and participant split payments. Design the ledger and lifecycle before enabling new payment paths. Separate order, payment, allocation, refund and settlement records. Handle simultaneous payments, overpayment, partial payment expiry, retries, cancellation, failed or delayed callbacks, duplicate events and late verified capture. Never confirm payment from a redirect alone. Use provider test mode or the existing fake gateway. Do not enable live flows without approval.
- Show itemized fare, cancellation terms and estimated refund before purchase. Preserve agreed terms on accepted bookings. Make refund approvals, partial refunds, credits, commissions and reconciliation auditable. Verify customer booking recovery, invoices, receipts, payment history, changes, digital passes and upcoming trips on mobile.
- Automate waitlist offers fairly when capacity reopens. Match group size, respect consent, use an expiry window, and avoid double allocation. Differentiate an offer, a hold and a paid confirmation. Preserve existing bookings when online booking or payments are paused.

## Phase 3 — Instagram, WhatsApp and retention

- Build on Leads & Enquiries and the WhatsApp Desk. Provide source filters, quick capture, source-tagged trip links, coordinator timeline, assignment, sales stages, next action, due and overdue follow-ups, quotation reminders, lost reasons and conversion reporting. Keep the original channel through booking and export.
- Use supported Meta integrations for authorized inbound events and approved outbound templates. Handle retries and duplicates, respect consent and opt-out, and provide manual alternatives. Provide CMS-editable English and Malayalam messages. Include abandoned checkout recovery, roster reminders, balance reminders, departure updates and review requests. Keep automation disabled until configured. Never claim live delivery from a mock response.

## Phase 4 — Brochures, quotations and attribution

- Complete premium magazine-style templates for retail, college, corporate and private trips. Include organization branding, itinerary, inclusions, exclusions, pricing tiers, validity and accurate contacts from CMS. Support reusable presets, accessible section ordering, personalized drafts, desktop and phone previews, actual PDF proofing, version restoration and expiring revocable share links.
- Current CMS edits may update drafts. Accepted quotes and issued documents must retain approved terms. Test long itineraries, 220-person pricing, page breaks, multilingual fonts, missing photography, mobile download, revision conflicts and private exports.
- Connect enquiry, brochure view/download, quote acceptance, booking and verified revenue using privacy-preserving identifiers. Define attribution windows, repeat-event handling and unknown sources. Exclude admin previews and private test exports. Keep analytics accurate after navigation and distinguish downloads from unique customers.

## Phase 5 — Public design and admin experience

- Preserve Obsidian Pine, Linen Alabaster, champagne hairlines, Fraunces and Plus Jakarta Sans. Refine homepage, discovery, trek detail, galleries, booking, portal and admin screens with editorial typography, curated CMS photography, clear price hierarchy, consistent spacing and visible loading, empty, validation, retry and success states. Respect reduced motion. No fabricated reviews, stock business facts or unapproved third-party assets.
- Finish interactive route landmarks and elevation profiles, trek comparison, saved-trip recommendations, verified traveler photos and reviews, up-to-date seat counts, clear freshness indicators and responsive calls to action. Optimize responsive images, lazy loading, data-saver behavior and large JavaScript bundles. Measure mobile performance before and after.
- Finish the executive dashboard, booking calendar, departure occupancy, daily collections, balances due, expenses, profit, institutional pipeline, customer timeline, role-based approval queues, notification center, CMS preview/publish, change history and restoration. Verify every tab and subtab with relevant roles, including mobile tables, drawers, dialogs and keyboard navigation.

## Roadmap coverage checklist

Use these six groups to audit the implementation phases above. Each box tracks verification on the current branch. For each item record existing behavior, any gap, the fix and evidence in the progress log. Check it only after the acceptance test passes. Keep blocked items open with the reason. Earlier status labels are historical.

Follow one test customer through the entire journey from Instagram Reel → DM → personalized trek link → premium brochure → group booking → payment → confirmation → WhatsApp updates → repeat booking. Repeat with WhatsApp as the first contact. Use simulated messaging and payment events locally.

### Customer website

- [ ] Cinematic homepage with CMS photography, readable text and accessible slideshow controls.
- [ ] Interactive trek route map with selectable landmarks and clear disclosure of schematic paths.
- [ ] Elevation profile synchronized with the day-by-day itinerary.
- [ ] Side-by-side trek comparison on desktop and mobile.
- [ ] Automatic seat availability refresh with stale-data and reconnect handling.
- [ ] Instant real-time availability across active sessions. Measure update delay after holds, expiry, confirmation and cancellation in two browsers. Verify fallback polling separately.
- [ ] Mobile booking from discovery to confirmation on Pixel 9.
- [ ] Personalized recommendations with an appropriate fallback for first-time visitors.
- [ ] Verified traveler reviews and photographs with permission and moderation.
- [ ] Slow-network optimization measured with throttling, data saver and interrupted requests.

### Booking experience

- [ ] Online and offline group booking with consistent capacity and prices.
- [ ] Individual traveler invitation links with expiry, revocation and completion tracking.
- [ ] Split payments between friends with accurate per-person and group balances.
- [ ] Resume existing reservations after reload without allocating seats twice.
- [ ] Automatic waitlist promotion with eligibility, offer expiry and an explicit acceptance step.
- [ ] Cancellation and refund estimates before payment, including partial group cancellations.
- [ ] Digital boarding passes and QR check-in, including duplicate scans.
- [ ] Customer self-service dashboard with trips, invoices, payment history and changes.
- [ ] Payment failure recovery after declined, interrupted or timed-out checkout.

### Brochure Studio

- [ ] Multiple premium retail, college, corporate and private brochure templates.
- [ ] Drag-and-drop page arrangement with touch and keyboard alternatives. Check the exported PDF order and document any fixed-layout template restrictions.
- [ ] Desktop and phone previews compared with the generated PDF.
- [ ] Personalized quotations using the exact group size and agreed terms.
- [ ] Reusable design presets that exclude prior clients’ private details.
- [ ] Expiring brochure links with revocation and clear expired-link feedback.
- [ ] Brochure version restoration with preview, confirmation and conflict handling.
- [ ] CMS pricing integration with current draft prices and preserved accepted quotes.
- [ ] Download analytics with repeat-event handling and staff previews excluded.
- [ ] Download-to-booking conversion analytics with verified revenue and unattributed bookings reported separately.

### Admin command center

- [ ] Executive dashboard showing daily collections, occupancy, outstanding balances and profit.
- [ ] Booking calendar with departures, capacity and booking details.
- [ ] Bulk CSV traveler import into one booking.
- [ ] Excel multi-booking import creating separate bookings with row validation and safe retries.
- [ ] Customer timeline spanning enquiries, quotes, trips, payments and follow-ups.
- [ ] Approval workflows for refunds and sensitive changes with an audit trail.
- [ ] CMS draft, preview and publishing with unpublished edits kept off the public site.
- [ ] Content version restoration with change history and rollback verification.
- [ ] Notification center with actionable alerts and read states.
- [ ] Instagram and WhatsApp lead management with attribution, ownership and follow-up filters.

### Operational reliability

- [ ] Payment reconciliation across orders, captures, refunds and settlements.
- [ ] Concurrent booking protection under contention for the last seats.
- [ ] Automatic reservation expiry with safe retries and seat release.
- [ ] Refund lifecycle verification including pending, failed, partial and completed refunds.
- [ ] Database backup restoration drill with integrity checks. Track local and approved production recovery evidence separately.
- [ ] Production monitoring verification covering health, alert delivery and recovery. Keep open until authorized checks run.
- [ ] Accessibility audit covering keyboard navigation, screen readers, contrast, focus, zoom and reduced motion.
- [ ] Automated regression coverage for critical public, admin, booking, payment and recovery journeys.

### Premium design refinement

- [ ] Editorial redesign of the homepage, destination catalog and trek detail pages.
- [ ] Consistent typography, spacing, imagery and brand colors across all screens.
- [ ] Loading skeletons that reserve final layout space and avoid unnecessary animation.
- [ ] Refined transitions that respect reduced motion and keep critical actions accessible.
- [ ] Mobile admin optimization for navigation, tables, large rosters, forms and drawers.
- [ ] Consistent dialogs, confirmations, validation, error recovery and success feedback.
- [ ] CMS-managed English and Malayalam communication templates with reviewed translations and correct placeholders.

## Required acceptance evidence

Run these checks in a disposable environment. Record actual results, timings, commands, sanitized screenshots and what remains unverified.

1. Enter a 220-person college lead via Instagram and a company enquiry via WhatsApp. Verify organization, source and exact headcount through follow-up, quote, brochure, approval, online and desk workflows. Check repeated requests, changed counts and two unrelated trips from one coordinator.
2. On a 220-seat batch, confirm one 220-person group. Verify 220 travelers, ₹660,000 total at ₹3,000 per person, ₹100,000 advance and ₹560,000 outstanding. Reject one extra seat without override. Exercise cancellation and financial reconciliation separately. Verify the final capacity.
3. On a fresh 220-seat batch, create 220 distinct confirmed one-seat bookings with unique references and no duplicate allocations. Mix online test payments and offline bookings. Check pagination, manifests, reports and the 221st attempt. In PostgreSQL race competing buyers for the last seat and retry the same request concurrently. Confirm exact database counts. Include held seats, blocked seats, expiry, capacity changes and failed payments.
4. Test limits 1, 19, 20, 21, 199, 200, 201, 220, 250, 499, 500 and 501 where applicable. Verify 219 co-travelers plus the lead, malformed CSV/XLSX, repeated uploads, interrupted imports, draft reload, invitation expiry, split payments, duplicate callbacks, partial refunds, overpayment prevention and repeat check-in. Keep generated test records separate from real users.
5. Use visible headed Chrome with Playwright for desktop and Pixel 9 emulation. Check localhost:3000 if available and the isolated test stack for mutations. Record the actual URLs and viewport. Test admin CRUD from scratch using only disposable records. Exercise the entire public booking journey, CMS edits, mobile interactions, downloads, keyboard navigation, network loss and recovery. Verify rendered PDF text, figures and pagination. Never delete existing customer records.
6. Run relevant Pytest and Vitest suites, PostgreSQL concurrency and migration tests, lint, TypeScript build, accessibility checks and Docker validation. Run backend/scripts/restore_drill.sh on disposable data. Verify monitoring, alerts and recovery procedures where configured. Report skipped checks and pre-existing failures clearly. Use fake provider evidence only for local correctness.
7. Update API docs, operating procedures and the feature checklist. Review the final diff, status and commit history. Summarize what shipped locally, which tests passed, findings still open, production prerequisites and precise next steps. Do not label the system production-ready until every critical acceptance gate has evidence.

Begin with a short status report and implement the first incomplete institutional booking workflow now. Do not stop after the audit. Keep going through the remaining phases, preserving checkpoints when a dependency requires human input.
