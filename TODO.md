# Raw Escape — MVP Implementation Checklist

## Phase 0: Repository & Setup

- [x] Finalize 7 UI screens and design system in Google Stitch
- [x] Add `AGENTS.md` to `main` branch
- [ ] Link `CLAUDE.md` and `GEMINI.md` to `AGENTS.md`
- [x] Add `.gitignore`, `.env.example`, and `README.md`
- [x] Configure frontend and backend environment variables
- [ ] Define API contracts and common response/error formats
- [x] Create feature branches and establish Git workflow

---

## Phase 1: Backend API & Database

**Branch:** `feat/fastapi-backend`

### Foundation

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
- [ ] Create `SocialGallery` model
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

## Phase 2: Frontend UI & Admin CMS

**Branch:** `feat/frontend-ui`

### Foundation

- [x] Setup React + Vite + TypeScript
- [x] Configure Tailwind CSS and Framer Motion
- [x] Implement Raw Escape design system
- [x] Configure API client and environment settings
- [ ] Implement loading, empty, validation, and error states

### Customer Website

- [x] Build Landing Page (`/`)
- [x] Dynamic hero and announcement bar
- [x] Category filters and upcoming batch cards
- [x] Instagram/social gallery & floating WhatsApp button
- [x] Build Explore Destinations (`/destinations`)
- [x] Build Trek Details (`/destinations/:slug`)
- [x] Build itinerary, inclusions, exclusions, and pickup points
- [x] Build batch availability and seat selection
- [ ] Build Reservation and Checkout (`/book/:batchId`)
- [ ] Integrate Razorpay checkout
- [ ] Build Booking Confirmation (`/booking/:bookingId`)
- [ ] Implement QR booking pass
- [ ] Add PDF and calendar downloads after core flow works

### Admin CMS

- [ ] Build protected Admin Login (`/admin/login`)
- [ ] Build Admin Dashboard (`/admin/dashboard`)
- [ ] Global site settings management
- [ ] Homepage content management
- [ ] Category and destination management
- [ ] Trip and itinerary management
- [ ] Batch and seat capacity management
- [ ] Booking management
- [ ] Payment and refund visibility
- [ ] S3 media upload interface
- [ ] Role-based admin navigation

### Integration (Early Milestone Checkpoint)

- [x] **Milestone 1:** Connect Homepage & Destinations to real APIs (End-to-End Trek Discovery Flow)
- [ ] Test complete customer booking and payment journey
- [ ] Test admin CRUD workflows
- [ ] Test authorization and error handling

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

# SEO missed to add into list
