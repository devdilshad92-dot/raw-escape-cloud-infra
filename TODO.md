# Raw Escape — MVP Implementation Checklist

## Phase 0: Repository & Setup

- [x] Finalize 7 UI screens and design system in Google Stitch
- [x] Add `AGENTS.md` to `main` branch
- [ ] Link `CLAUDE.md` and `GEMINI.md` to `AGENTS.md`
- [ ] Add `.gitignore`, `.env.example`, and `README.md`
- [ ] Configure frontend and backend environment variables
- [ ] Define API contracts and common response/error formats
- [ ] Create feature branches and establish Git workflow

---

## Phase 1: Backend API & Database

**Branch:** `feat/fastapi-backend`

### Foundation

- [ ] Initialize FastAPI project structure
- [ ] Configure application settings and environment validation
- [ ] Implement `/health` and `/metrics`
- [ ] Configure PostgreSQL and async SQLAlchemy
- [ ] Configure Alembic migrations
- [ ] Add centralized exception handling and structured logging

### Database

- [ ] Create `Settings` model
- [ ] Create `Categories` and `Trips` models
- [ ] Create `Batches` model
- [ ] Create `Bookings` and `Travelers` models
- [ ] Create `Payments` and `Refunds` models
- [ ] Create `SocialGallery` model
- [ ] Create `AdminUsers` and `Roles` models
- [ ] Add audit history for important admin and financial operations

### Authentication and Authorization

- [ ] Implement secure admin login
- [ ] Implement JWT authentication
- [ ] Implement backend-enforced role-based access control
- [ ] Protect admin endpoints
- [ ] Add login rate limiting

### Core APIs

- [ ] Implement public site settings API
- [ ] Implement categories and destinations APIs
- [ ] Implement trip details and itinerary APIs
- [ ] Implement batch availability API
- [ ] Implement admin CRUD APIs
- [ ] Implement S3 presigned upload URL endpoint

### Booking and Payments

- [ ] Implement atomic seat reservation using database transactions and `SELECT ... FOR UPDATE`
- [ ] Implement reservation expiration and automatic seat release
- [ ] Implement Razorpay payment order creation
- [ ] Implement webhook signature verification
- [ ] Implement idempotent webhook processing
- [ ] Implement booking confirmation after verified payment
- [ ] Implement payment failure and refund handling
- [ ] Implement booking status history

### System

- [ ] Implement restricted DevOps telemetry endpoint
- [ ] Implement notification service interfaces
- [ ] Add backend unit and integration tests
- [ ] Add booking concurrency and payment webhook tests

---

## Phase 2: Frontend UI & Admin CMS

**Branch:** `feat/frontend-ui`

### Foundation

- [ ] Setup React + Vite + TypeScript
- [ ] Configure Tailwind CSS and Framer Motion
- [ ] Implement Raw Escape design system
- [ ] Configure API client and environment settings
- [ ] Implement loading, empty, validation, and error states

### Customer Website

- [ ] Build Landing Page (`/`)
- [ ] Dynamic hero and announcement bar
- [ ] Category filters and upcoming batch cards
- [ ] Instagram/social gallery & floating WhatsApp button
- [ ] Build Explore Destinations (`/destinations`)
- [ ] Build Trek Details (`/destinations/:slug`)
- [ ] Build itinerary, inclusions, exclusions, and pickup points
- [ ] Build batch availability and seat selection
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

- [ ] **Milestone 1:** Connect Homepage & Destinations to real APIs (End-to-End Trek Discovery Flow)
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
