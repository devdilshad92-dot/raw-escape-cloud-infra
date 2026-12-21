# AGENTS.md --- Raw Escape Project Guidelines

> Quick architecture & commands map: see [docs/repo_map.md](docs/repo_map.md).

## 1. Project Overview

**Project:** Raw Escape (`raw-escape`)\
**Business:** Raw Escape Tours & Expeditions (`rawescape.in`)\
**Purpose:** Build a production-ready travel and adventure trek booking
platform while demonstrating strong backend engineering, cloud
infrastructure, DevOps, security, and operational practices.

Raw Escape is an existing Kerala-based group trekking and adventure
travel brand. The platform will initially support trips such as
Netravathi Peak, Kedarkantha Trek, Kodikuthimala, Wayanad, and Goa.

The initial business workflow is handled through Instagram, WhatsApp,
and phone calls. The platform should gradually digitize trip discovery,
batch availability, reservations, payments, customer communication, and
operational accounting.

### Product and engineering principles

- Build a reliable, maintainable product before adding complexity.
- Prioritize customer booking and operational workflows over
    portfolio-only features.
- Prefer a modular monolith over premature microservices.
- Treat security, payment correctness, data integrity, accessibility,
    and mobile usability as core requirements.
- Do not introduce cloud resources or paid services without a clear
    need and cost estimate.
- All business-managed public content must be configurable through the
    admin CMS and stored in PostgreSQL.
- Do not delay job applications or employment activities because of
    this project.

## 2. Technology Stack and Architecture

### Frontend (`/frontend`)

- React with Vite and TypeScript.
- Tailwind CSS.
- Framer Motion for purposeful UI animations.
- Vitest and React Testing Library for frontend tests.
- Follow the Raw Escape design system and Google Stitch project
    `Raw Escape Trek Booking App` where its assets and specifications
    are available.

### Backend (`/backend`)

- Python 3.12 and FastAPI.
- Async SQLAlchemy.
- Pydantic v2.
- Alembic migrations.
- JWT-based authentication.
- Secure password hashing using a maintained library.
- `boto3` for AWS S3 integration.
- Pytest for unit and integration tests.
- Use a modular monolith with clearly separated API, domain, service,
    persistence, integration, and worker responsibilities.

### Database

- PostgreSQL 16.
- Local development: PostgreSQL in Docker Compose.
- Production: AWS RDS PostgreSQL when budget and operational
    requirements justify it.
- SQLAlchemy models and Alembic migrations are the schema source of
    truth.

### Media storage

- AWS S3 for public website media and private operational documents.
- Use short-lived presigned URLs for browser-to-S3 uploads.
- Backend issues and validates upload authorization; browser uploads
    directly to S3.
- Keep backend containers stateless.
- Separate public media from private documents through separate
    buckets or clearly separated prefixes and policies.
- Do not make invoices, customer documents, or private files publicly
    readable.
- Validate file type, size, ownership, and permitted object key before
    issuing upload URLs.

### Payments and customer communication

- Razorpay for online payments, subject to merchant onboarding and
    applicable terms.
- Verify Razorpay webhook signatures using the raw request body.
- Process webhook events idempotently.
- Keep payment, booking, refund, and commission records separate.
- WhatsApp Cloud API for transactional notifications, subject to Meta
    onboarding, templates, consent, and current pricing.
- A payment redirect or frontend callback is not proof of successful
    payment.

### Containerization

- Multi-stage Docker builds.
- Frontend served as static assets through Nginx.
- Backend served through Uvicorn with an appropriate production
    process and worker configuration.
- Run containers as non-root wherever practical.
- Use Docker Compose for local development and the initial simple
    deployment model.
- Do not introduce Kubernetes, ECS, or other orchestration platforms
    into the MVP without an explicit operational or scaling requirement.

### Infrastructure as Code (`/infra/terraform`)

Terraform may provision the resources required by the selected
deployment architecture:

- VPC and networking.
- EC2 or ECS compute, depending on the approved deployment design.
- RDS PostgreSQL when required.
- S3 buckets and CORS configuration.
- Security groups.
- IAM roles and policies.
- DNS and supporting infrastructure where appropriate.

Use reusable modules when they reduce duplication and improve clarity.
Do not provision both EC2 and ECS by default. Choose one deployment
model per environment and document the reason.

### CI/CD (`/.github/workflows`)

GitHub Actions workflows should cover:

- Formatting and linting.
- Frontend and backend tests.
- Dependency and security checks.
- Docker image builds.
- Trivy image scanning.
- Terraform formatting and validation.
- Controlled deployment to staging and production.
- Deployment health checks and rollback procedures.

Prefer GitHub Actions OIDC federation to AWS over long-lived AWS access
keys. Use least-privilege IAM permissions.

### Observability (`/monitoring`)

- Prometheus for metrics.
- Grafana for dashboards.
- `prometheus-fastapi-instrumentator` or an equivalent maintained
    instrumentation approach.
- Structured application logs that do not contain secrets or
    unnecessary personal data.
- Uptime and availability checks.
- Actionable alerts.
- Restricted metrics and administrative telemetry endpoints.

## 3. Repository Structure

Inspect the existing repository before creating or moving files. This is
the intended structure, not permission to overwrite existing work.

``` text
raw-escape/
├── .github/
│   └── workflows/
│       ├── ci.yml
│       ├── deploy.yml
│       └── security-scan.yml
├── frontend/
│   ├── src/
│   └── tests/
├── backend/
│   ├── app/
│   │   ├── api/
│   │   ├── core/
│   │   ├── models/
│   │   ├── schemas/
│   │   ├── services/
│   │   ├── integrations/
│   │   │   ├── razorpay/
│   │   │   ├── whatsapp/
│   │   │   └── s3/
│   │   └── workers/
│   ├── alembic/
│   └── tests/
├── infra/
│   └── terraform/
├── monitoring/
│   ├── prometheus/
│   └── grafana/
├── docs/
│   ├── architecture/
│   ├── api/
│   ├── deployment/
│   └── runbooks/
├── AGENTS.md
├── CLAUDE.md
├── GEMINI.md
├── docker-compose.yml
├── .env.example
└── README.md
```

`CLAUDE.md` and `GEMINI.md` may point to or reproduce this shared
guidance as supported by the development environment. Check existing
files and symlinks before changing them.

## 4. Application Pages and Core Flows

The initial experience consists of seven core screens.

1. **Home / Landing Page (`/`)**
    - Dynamic hero banner.
    - Configurable announcement bar.
    - Category filters.
    - Upcoming batch cards.
    - Accurate seat availability.
    - Footer with basic service status indicator.
2. **Explore Destinations (`/destinations`)**
    - Searchable and filterable trip catalog.
    - Filters based on supported attributes such as category, date,
        duration, price, and difficulty.
3. **Trek Detail and Itinerary (`/destinations/:slug`)**
    - Photo gallery.
    - Day-by-day itinerary.
    - Inclusions and exclusions.
    - Pickup points.
    - Batch availability and pricing.
    - Reservation call to action.
4. **Seat Reservation and Checkout (`/book/:batchId`)**
    - Traveler details.
    - Group size and participant information.
    - Temporary seat reservation.
    - Payment initiation.
    - Clear pending, success, failure, and expiry states.
5. **Booking Confirmation (`/booking/:bookingId`)**
    - Booking reference.
    - Confirmed participant and trip details.
    - QR code or booking pass where useful.
    - Booking lookup with appropriate authorization and privacy
        protections.
6. **Admin Login (`/admin/login`)**
    - Secure authentication.
    - Rate limiting and appropriate session/token handling.
    - No public registration for privileged admin accounts unless
        explicitly designed and secured.
7. **Admin Dashboard and CMS (`/admin/dashboard`)**
    - Role-protected administration.
    - Manage site content, trips, batches, bookings, payments,
        refunds, and operational records according to permissions.

## 5. Dynamic Admin CMS Rules

### Zero-hardcoding business-content rule

All business-managed public content must be stored in PostgreSQL and
served through backend APIs. This includes:

- Site title, logo, contact information, social links, and footer
    content.
- Homepage hero content and announcement bar.
- Homepage section visibility and ordering.
- Categories and destinations.
- Trip descriptions, images, itineraries, inclusions, and exclusions.
- Pickup points.
- Pricing and batch dates.
- Seat capacities and availability.

Static frontend code may contain layout, reusable components, design
tokens, accessibility labels, and non-business interface text. It must
not contain hardcoded business data that administrators are expected to
manage.

### Configurable modules

1. **Global Site Settings:** Logo, site title, contact details, social
    links, and footer content.
2. **Landing Page Builder:** Hero image and content, headline,
    supporting text, CTA labels, announcement bar, section visibility,
    and ordering.
3. **Category and Trip Manager:** CRUD for categories and trips,
    galleries, itineraries, inclusions, exclusions, pickup points,
    pricing, batch dates, and seat capacities.
4. **Booking Management:** Search and filter bookings, view details,
    manage permitted status transitions, view payment/refund status, and
    export authorized operational data.
5. **Finance and Operations:** Record batch expenses, attach bills and
    receipts in private S3 storage, view trip-level
    revenue/refunds/expenses, track technology commissions, and export
    records for accounting review.

### S3 upload pipeline

- Backend endpoint: `POST /api/admin/upload-url`.
- Authenticate and authorize the administrator.
- Validate content type, file size, and allowed upload category.
- Generate a unique object key; never trust an unrestricted
    client-supplied key.
- Return a short-lived presigned PUT URL and object key.
- Return a public/CDN URL only for assets intentionally configured for
    public delivery.
- Keep private documents private and serve them through authorized
    access.
- Configure bucket CORS narrowly for required frontend origins and
    methods.

## 6. Booking, Payment, and Financial Integrity

### Booking and seat reservation

- Every booking must have a unique, non-guessable public reference.
- Use database transactions and row-level locking, such as
    `SELECT ... FOR UPDATE`, when allocating seats.
- Enforce capacity constraints in the database transaction; do not
    rely only on frontend seat counts.
- Create temporary reservations with a configurable expiry.
- Release seats when reservations expire or payment definitively
    fails.
- Make reservation expiry safe to retry.
- Record booking status transitions with timestamps and relevant audit
    information.
- Prevent duplicate reservations and confirmations through idempotency
    controls.

### Suggested booking lifecycle

The internal lifecycle should explicitly represent states such as:

- `PENDING`
- `RESERVED`
- `PAYMENT_PENDING`
- `CONFIRMED`
- `PAYMENT_FAILED`
- `EXPIRED`
- `CANCELLED`
- `REFUND_PENDING`
- `REFUNDED`
- `PARTIALLY_REFUNDED`

Use only the states required by the implemented workflow. Define
permitted transitions in backend domain logic. These are suggested
internal names, not claimed Razorpay or supplier API status values.

### Razorpay integration

- Create payment orders on the backend.
- Associate every payment order with an internal booking and amount.
- Verify payment signatures according to Razorpay's documented
    procedure.
- Verify webhook signatures using the unmodified raw request body.
- Store webhook event identifiers and process each event idempotently.
- Handle duplicate, delayed, and out-of-order webhook events safely.
- Do not confirm bookings solely from frontend callbacks or redirects.
- Maintain separate booking, payment, refund, and reconciliation
    records.
- Reconcile internal payment records with provider records.
- Never store or process raw card details.

### Refunds and financial records

- Record refund requests, provider references, amounts, statuses, and
    timestamps.
- Support partial refunds only if business rules and provider flows
    permit them.
- Do not assume a refund request is a completed refund.
- Maintain an auditable history of financial state changes.
- Calculate reports from payment, refund, and expense records rather
    than booking totals alone.
- Distinguish gross collections, refunds, payment fees, operating
    expenses, and net proceeds.
- Keep technology commission calculations transparent and separately
    auditable.

### Customer notifications

- Send booking confirmation only after verified payment success and
    confirmed booking state.
- Handle notification retries without uncontrolled duplicates.
- Record notification attempts and provider results.
- Respect WhatsApp opt-in, approved templates, current Meta policies,
    and applicable pricing.
- Do not expose customer phone numbers or booking details in public
    endpoints.

## 7. UI, UX, and Design System

- Follow the seven core screens and the `Raw Escape — Design System`
    from Google Stitch when source assets and specifications are
    available.
- Primary palette:
  - Obsidian Pine primary: `#0B1F17` to `#1E4635` (Tailwind
        `primary` / `secondary`, `bg-pine-gradient`).
  - Linen Alabaster canvas: `#F6F3EC`; Porcelain cards: `#FFFFFF` with
        champagne hairline borders.
  - Brushed Champagne Gold `#B8894A` (`champagne`) for 1px hairlines,
        rules and card borders only; champagne text (eyebrows) uses
        `champagne-ink` `#8A5E26`, which passes WCAG AA.
  - Terracotta Gold accent: `#C67D3B` as a fill only (`accent`, text on
        it uses `on-accent`); amber text uses `accent-ink` `#9A5A22`,
        because `#C67D3B` fails WCAG AA contrast as text.
  - Typography: Fraunces display headings with Plus Jakarta Sans body;
        `tabular-nums` for prices and altitudes.
  - Tokens live in `frontend/tailwind.config.ts`.
- Use responsive, mobile-first layouts.
- Ensure forms, navigation, dialogs, and booking flows are keyboard
    accessible.
- Provide visible loading, empty, validation, success, and error
    states.
- Use Framer Motion for purposeful, restrained transitions.
- Prefer `transform` and `opacity` animations for performance.
- Respect reduced-motion preferences.
- Do not let animation obscure important booking, payment, or
    accessibility information.

### Live DevOps telemetry UI

A telemetry drawer may be accessible from the footer or an admin-only
interface.

- Public status may show basic service availability and last status
    update.
- Detailed latency, deployment version, database status, storage
    status, and infrastructure telemetry must be restricted to
    authorized administrators.
- Backend endpoint example: `GET /api/system/telemetry`.
- Never expose credentials, environment variables, internal IP
    addresses, database connection strings, private infrastructure
    details, or sensitive logs.
- Do not claim a dependency is healthy unless its status has actually
    been checked.
- Keep Prometheus scraping endpoints private or appropriately
    network-restricted.

## 8. Authentication, Authorization, and Security

- Enforce authorization on the backend for every protected operation.
- Use secure password hashing with a maintained algorithm and library.
- Use short-lived access tokens and a considered refresh-token
    strategy.
- Store tokens securely; avoid insecure browser storage patterns.
- Apply rate limiting to login, booking, and other abuse-sensitive
    endpoints.
- Validate and normalize all external input.
- Use parameterized database operations through SQLAlchemy.
- Apply least-privilege IAM policies and roles.
- Prefer instance/task roles over static AWS credentials.
- Never expose AWS credentials to frontend code.
- Use HTTPS for all production traffic.
- Restrict CORS to explicitly configured origins.
- Keep private S3 documents private.
- Protect against insecure direct object reference (IDOR) by checking
    resource ownership and authorization.
- Avoid logging passwords, tokens, payment secrets, or unnecessary
    personal data.
- Define retention and deletion practices for customer information.
- Keep dependencies updated and scan them for known vulnerabilities.

### Suggested admin roles

- **Super Admin:** Full administrative access.
- **Operations Manager:** Trips, batches, and bookings.
- **Finance Manager:** Payments, refunds, expenses, and financial
    exports.
- **Content Manager:** Homepage, categories, destinations, and trip
    content.

These roles are starting points. Implement only roles and permissions
the business needs. Enforce permissions in FastAPI, not merely by hiding
frontend controls.

## 9. DevOps, Infrastructure, and Reliability

### Environment separation

Maintain distinct local, staging, and production configurations. Never
reuse production secrets or customer data in local development.

### Terraform

- Commit Terraform configuration, not state files or state backups.
- Store production state in an appropriately secured remote backend
    with locking where supported.
- Enable encryption and access control for state storage.
- Review plans before applying infrastructure changes.
- Use variables for environment-specific configuration.
- Avoid wildcard IAM permissions.
- Apply resource tags for ownership, environment, and cost tracking.
- Use `terraform fmt`, `terraform validate`, and plan review in CI.
- Do not run production `apply` automatically from unreviewed pull
    requests.

### AWS cost control

- Estimate costs before provisioning resources.
- Prefer the simplest architecture that meets actual requirements.
- Configure billing alerts and budgets.
- Avoid leaving unused EC2, RDS, NAT Gateway, load balancer, or other
    billable resources running.
- Do not assume Free Tier eligibility or pricing without checking the
    current AWS account and region.
- Do not deploy EKS for the MVP solely for portfolio value.

### Deployment

- Build immutable Docker images.
- Use explicit image tags; avoid relying on `latest` for production.
- Run database migrations in a controlled, observable step.
- Perform health checks before marking deployment successful.
- Document rollback steps.
- Avoid destructive database migrations without a reviewed migration
    and recovery plan.
- Require explicit human approval for production deployment unless an
    approved release process says otherwise.

### Backups and recovery

- Configure automated database backups appropriate to business
    recovery needs.
- Keep backups separate from the application host.
- Restrict access to backup storage.
- Document recovery point and recovery time objectives when agreed
    with the business.
- Test restoration periodically; an untested backup is not a verified
    recovery plan.

## 10. Testing and Quality Assurance

### Backend

- Unit tests with Pytest.
- API integration tests.
- Authentication and authorization tests.
- Database migration tests.
- Booking concurrency and seat-capacity tests.
- Reservation expiry and retry tests.
- Payment signature and webhook idempotency tests.
- Refund and reconciliation tests.
- S3 upload authorization tests.

### Frontend

- Component tests with Vitest and React Testing Library.
- Form validation tests.
- Loading, error, and empty-state tests.
- Booking journey tests.
- Accessibility checks for critical pages.

### End-to-end and infrastructure

- Test the complete customer booking journey in a non-production
    environment.
- Test payment success, failure, duplicate webhook, and delayed
    webhook scenarios.
- Test backup restoration.
- Validate Docker builds.
- Run Trivy scans and review findings.
- Validate Terraform formatting and configuration.
- Verify deployment health checks and rollback procedures.

Do not claim a test passed unless it was actually executed. Report
skipped tests and environmental limitations accurately.

## 11. Git Workflow and Atomic Commit Discipline

- Inspect the current branch and working tree before making changes.
- Never commit large features directly to `main`.
- Use focused feature branches, for example:
  - `feat/frontend-landing`
  - `feat/booking-flow`
  - `feat/admin-cms`
  - `feat/fastapi-backend`
  - `infra/terraform-aws`
  - `ci/github-actions`
- Merge through reviewed pull requests or the repository's agreed
    merge process.
- Make small, logical commits using Conventional Commit prefixes:
  - `feat:`
  - `fix:`
  - `refactor:`
  - `infra:`
  - `ci:`
  - `docs:`
  - `test:`
  - `chore:`
- **Atomic Commit Cadence (One Subtask = One Commit):** Make a separate, granular commit immediately after completing every single model, API route, UI component, test file, or Terraform resource.
- Aim for a detailed, incremental commit history (30–50+ meaningful commits across feature branches) rather than batching multiple files into a single commit.
- Always stage and commit working increments before moving to the next checklist item in `TODO.md`.
- Do not bundle unrelated changes into one commit.
- Never rewrite or discard user changes without explicit permission.
- Do not force-push shared branches unless explicitly approved.

## 12. Documentation Requirements

- Keep `README.md` accurate and useful for developers and recruiters.
- Maintain architecture diagrams and decisions under
    `docs/architecture/`.
- Document API contracts and authentication under `docs/api/`.
- Document environment setup and deployments under `docs/deployment/`.
- Maintain operational procedures under `docs/runbooks/`.
- Update documentation whenever API routes, data models,
    infrastructure resources, or operational procedures materially
    change.
- Document important architectural decisions, including why a simpler
    option was chosen over a more complex alternative.

## 13. AI Agent Execution Protocol

These instructions apply to Claude, Gemini, and other coding agents
working in this repository.

For every task:

1. Read this `AGENTS.md` and any relevant nested agent instructions.
2. Inspect the existing repository, files, conventions, and working
    tree before editing.
3. Identify the requested outcome and the smallest safe implementation.
4. Check existing components, services, utilities, and dependencies
    before creating new ones.
5. Present a concise plan for multi-file or high-impact changes.
6. Implement one logical subtask at a time.
7. Run relevant formatting, linting, tests, and validation commands.
8. Inspect the final diff for accidental or unrelated changes.
9. Update documentation when required.
10. Report files changed, commands executed, test results, and remaining
    limitations.
11. Pause for human verification after each independent milestone when
    requested or when the change is high-impact.

### Agent prohibitions

Agents must not:

- Invent API contracts, environment variables, credentials, or
    provider capabilities.
- Commit secrets, private keys, `.env` files, or Terraform state.
- Delete existing functionality without explicit approval.
- Rewrite unrelated working code.
- Introduce unnecessary dependencies or infrastructure.
- Claim tests, deployments, or external integrations succeeded without
    evidence.
- Apply production infrastructure changes or deploy to production
    without explicit authorization.
- Expose private customer, payment, or infrastructure information.
- Treat frontend validation as a substitute for backend validation and
    authorization.

## 14. Definition of Done

A task is complete only when applicable conditions are met:

- Implementation matches the requested behavior.
- Authorization and validation are enforced server-side.
- Relevant tests have been executed and results reported.
- No secrets or sensitive data are introduced.
- Errors and edge cases are handled.
- Documentation is updated where necessary.
- The diff contains only intended changes.
- Deployment or infrastructure changes have been reviewed and approved
    as required.

For customer-facing booking or payment changes, include tests for
failure, retry, duplicate request, and concurrency scenarios where
relevant.

For infrastructure changes, include a reviewed Terraform plan and
cost/security considerations.

## Balanced Model Routing (Opus 5.5 + agy Helium-High + codex reviewer)

For Claude Code only; other agents, including `agy` and `codex`, ignore this
section. It is standing permission to start the `agy-executor` subagent
(`~/.claude/agents/agy-executor.md`) and to run `codex` as a read-only reviewer.

- **Default flow:** Opus writes the spec plus failing tests or acceptance
    criteria; `agy-executor` implements and runs targeted tests; `codex`
    reviews risky diffs; Opus makes the final call and commits after the
    user approves.

- **Delegate to `agy-executor`:** reading files over 200 lines, codebase-wide
    searches, multi-file implementations, boilerplate, and running or fixing
    test suites.
- **Keep on Opus 5.5:** upfront architectural plans, debugging stuck issues, and
    inspecting `git diff` on critical business logic or security paths (payments,
    seats, authorization, migrations) before finishing. Opus makes the commits.
- **Check the result:** a subagent report is a lead, not proof. Confirm test
    results with one final run that prints only result lines.
- **Review risky diffs with `codex`:** for payments, seats, authorization and
    migrations, run `codex exec --sandbox read-only` with a narrow prompt, such
    as "Assume this diff has a bug. Find race conditions, auth gaps and data
    integrity issues. Do not rewrite it." Its findings are leads; Opus decides
    and tests settle disagreements.
- **Escalate, don't loop:** after two failed attempts on a bug, switch models
    (`codex` to debug if `agy` was stuck) or rewrite the spec.
- **One writer at a time:** do not edit files while `agy-executor` is writing;
    `codex` never writes project files.
- **Context hygiene:** never echo full files in chat, and remind the user to run
    `/compact` after completing a major feature.

------------------------------------------------------------------------

**Core principle:** Build the smallest secure and reliable solution that
solves a real Raw Escape business problem. Learn through implementation,
verify through tests, operate through observability, and document the
work so another engineer can understand and maintain it.
