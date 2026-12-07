# Raw Escape — Automated Trek & Adventure Booking Platform

[![CI Pipeline](https://img.shields.io/badge/CI-GitHub%20Actions-2088FF?logo=github-actions&logoColor=white)](#cicd--observability)
[![Backend](https://img.shields.io/badge/Backend-FastAPI%20%7C%20Python%203.12-009688?logo=fastapi&logoColor=white)](#tech-stack)
[![Frontend](https://img.shields.io/badge/Frontend-React%20%7C%20Vite%20%7C%20Tailwind-38B2AC?logo=react&logoColor=white)](#tech-stack)
[![Infrastructure](https://img.shields.io/badge/IaC-Terraform%20%7C%20AWS-7B42BC?logo=terraform&logoColor=white)](#cloud--devops-architecture)
[![Monitoring](https://img.shields.io/badge/Observability-Prometheus%20%7C%20Grafana-E6522C?logo=prometheus&logoColor=white)](#cicd--observability)

**Raw Escape** (`rawescape.in`) is a production-grade travel and adventure trek booking platform built for a Kerala-based group trekking brand (supporting expeditions like *Netravathi Peak, Kedarkantha Trek, Kodikuthimala, Wayanad,* and *Goa*).

Designed as a **modular monolith**, this project digitizes trip discovery, real-time batch seat allocation, online payments, and operational accounting while showcasing end-to-end **Backend Engineering**, **Cloud Infrastructure (AWS)**, and **DevOps Automation**.

---

## Key Features

### Customer Experience

* **Dynamic Trip Discovery:** Search and filter upcoming treks by category, difficulty, duration, price, and batch dates.
* **Concurrency-Safe Seat Reservations:** Atomic database transactions (`SELECT ... FOR UPDATE`) with temporary seat locks and automatic expiration to prevent overbooking under concurrent traffic.
* **Verified Payment & Booking Lifecycle:** Integrated Razorpay order creation with raw-body webhook signature verification and idempotent event processing.
* **Digital Adventure Pass:** Instant booking confirmation screen with unique public references and QR code passes.

### Full-Control Admin CMS (`/admin/dashboard`)

* **Zero-Hardcoding Architecture:** All site settings, hero banners, announcement bars, categories, itineraries, inclusions/exclusions, and batch capacities are dynamically managed via PostgreSQL.
* **Stateless Direct-to-S3 Media Pipeline:** Short-lived AWS S3 Presigned PUT URLs enable direct browser uploads for public galleries and private operational receipts without burdening backend containers.
* **Role-Based Access Control (RBAC):** Granular backend enforcement across *Super Admin, Operations Manager, Finance Manager,* and *Content Manager* roles.
* **Live DevOps System Telemetry:** Slide-over status drawer exposing public service health alongside admin-restricted infrastructure latency, database connectivity, and deployment metadata.

---

## Tech Stack

| Layer | Technologies |
| :--- | :--- |
| **Frontend** | React 18, TypeScript, Vite, Tailwind CSS, Framer Motion, Vitest |
| **Backend** | Python 3.12, FastAPI, Async SQLAlchemy, Pydantic v2, Alembic, Pytest |
| **Database & Storage** | PostgreSQL 16, AWS S3 (Presigned URLs + CORS) |
| **Payments & Comms** | Razorpay (Webhooks + Signature Verification), WhatsApp Cloud API |
| **Containerization** | Multi-stage Docker builds (Nginx + Uvicorn), Docker Compose |
| **Cloud & IaC** | AWS (VPC, EC2, S3, IAM, RDS), Terraform |
| **CI/CD & Security** | GitHub Actions (OIDC Auth), Trivy Vulnerability Scanning, Ruff/ESLint |
| **Observability** | Prometheus (`prometheus-fastapi-instrumentator`), Grafana |

---

## System Architecture

```text
[ Browser / Mobile ]
       │
       ├──► Direct Media Upload (Presigned PUT) ──► [ AWS S3 Media Bucket ]
       │
       ▼
[ Nginx Reverse Proxy ]
       │
       ├──► Static Assets (React + Vite SPA)
       └──► /api/* ──► [ FastAPI Modular Monolith ]
                             │
                             ├──► [ PostgreSQL 16 ] (Row-level Seat Locking)
                             ├──► [ Razorpay Webhooks ] (Idempotent Verification)
                             └──► /metrics ──► [ Prometheus ] ──► [ Grafana ]
```

---

## Repository Structure

```text
raw-escape/
├── .github/workflows/   # CI, security scanning (Trivy), and AWS deployment pipelines
├── frontend/            # React + TypeScript + Tailwind + Framer Motion SPA
├── backend/             # FastAPI modular monolith (API, services, models, integrations)
├── infra/terraform/     # AWS Infrastructure as Code (VPC, EC2, S3, Security Groups, IAM)
├── monitoring/          # Prometheus scrape configs and Grafana dashboards
├── docs/                # Architecture decisions, API contracts, and operational runbooks
├── AGENTS.md            # Engineering standards and AI agent execution guidelines
├── TODO.md              # Phased MVP implementation checklist
└── docker-compose.yml   # Local multi-container development environment
```

---

## Local Development Setup

### Prerequisites

* Docker & Docker Compose
* Node.js 20+ & Python 3.12+ (for running tests/linters outside containers)

### Quick Start

1. **Clone the repository:**

   ```bash
   git clone [https://github.com/](https://github.com/)<your-username>/raw-escape.git
   cd raw-escape
   ```

2. **Configure environment variables:**

   ```bash
   cp .env.example .env
   ```

3. **Start the full stack with Docker Compose:**

   ```bash
   docker-compose up --build
   ```

   * **Frontend:** `http://localhost:3000`
   * **Backend API & Swagger Docs:** `http://localhost:8000/docs`
   * **Prometheus Metrics:** `http://localhost:9090`
   * **Grafana Dashboards:** `http://localhost:3001`

---

## CI/CD & Observability

* **Automated Quality Gates:** Every pull request triggers linting, unit/integration tests (`Pytest` & `Vitest`), `terraform validate`, and **Trivy** container image vulnerability scanning.
* **Keyless AWS Authentication:** GitHub Actions authenticates to AWS via **OIDC Federation** using least-privilege IAM roles (zero long-lived AWS access keys).
* **Metrics & Alerting:** FastAPI exposes Prometheus metrics tracking HTTP request latency, error rates, and database connection health visualized in Grafana.

---

## Documentation & Roadmap

* **Engineering Rules:** See [`AGENTS.md`](./AGENTS.md) for security, database integrity, and Git workflow conventions.
* **Implementation Tracker:** See [`TODO.md`](./TODO.md) for current MVP progress and upcoming Phase 2 enhancements.
