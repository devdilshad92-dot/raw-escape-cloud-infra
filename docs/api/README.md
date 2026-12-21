# Raw Escape API — Conventions and Contracts

This document defines the shared contract for every Raw Escape backend endpoint:
URL layout, JSON conventions, authentication, rate limiting, and the common error
format. The per-endpoint reference lives in [endpoints.md](endpoints.md).

The FastAPI OpenAPI schema is the authoritative, machine-readable source for request
and response fields:

- Swagger UI: `GET /docs` (disabled when `APP_ENV=production`)
- ReDoc: `GET /redoc` (disabled when `APP_ENV=production`)
- OpenAPI JSON: `GET /openapi.json`

If this document and the OpenAPI schema disagree, the code is correct and this
document must be updated.

## URL layout

| Prefix | Audience | Authentication |
| --- | --- | --- |
| `/health` | Load balancers, uptime checks | None |
| `/sitemap.xml` | Search engines | None |
| `/metrics` | Prometheus | None in app; **must be network-restricted** at proxy/security group |
| `/api/public/*` | Customer website | None (booking lookups require ownership proof) |
| `/api/system/status` | Customer website footer | None |
| `/api/system/telemetry` | Admin dashboard | Bearer token + role |
| `/api/admin/*` | Admin CMS | Bearer token + role |
| `/api/webhooks/*` | Payment providers | Provider signature |

## JSON conventions

- Request and response bodies are JSON (`Content-Type: application/json`), except the
  Razorpay webhook, which is verified against the raw request body.
- **Field names are camelCase** (`leadEmail`, `seatCount`, `publicReference`). Schemas
  inherit `CamelModel`, which also accepts snake_case input for internal callers.
- Timestamps are ISO 8601 strings in UTC (for example `2026-12-08T12:14:46Z`).
- Money is an **integer number of paise** in fields ending in `Paise`
  (`amountPaise: 249900` = ₹2,499.00). Floats are never used for money.
- Identifiers are UUIDs, except customer-facing booking references, which are
  non-guessable uppercase strings (`publicReference`).
- Successful responses return the resource directly (no `data` envelope). Collections
  are JSON arrays.
- `201 Created` is returned when a resource is created, `202 Accepted` when work is
  queued with a provider (refunds), and `204 No Content` for deletes and logout.

## Authentication (admin)

1. `POST /api/admin/auth/login` with `{ "email", "password" }`.
2. The response body contains a short-lived `accessToken` (default 15 minutes,
   `ACCESS_TOKEN_EXPIRE_MINUTES`), `tokenType: "bearer"`, `expiresIn` (seconds), and the
   `admin` profile with role and permissions.
3. The response also sets an **HttpOnly** refresh cookie `raw_escape_refresh`
   (path `/api/admin/auth`, `SameSite=Lax`, `Secure` in staging and production,
   default lifetime 7 days via `REFRESH_TOKEN_EXPIRE_DAYS`).
4. Send the access token on every admin request:
   `Authorization: Bearer <accessToken>`.
5. When the access token expires, call `POST /api/admin/auth/refresh`; the browser sends
   the cookie automatically. Keep the access token in memory, not `localStorage`.
6. `POST /api/admin/auth/logout` clears the refresh cookie.

There is no public admin registration endpoint. Accounts are created only with the
`scripts.create_admin` CLI.

### Platform admin (hidden)

A **platform admin** is a hidden Super Admin for the business owner, created with
`python -m scripts.create_admin --email you@rawescape.in --name "Owner" --platform-admin`
(a shortcut for `--hidden --devops`). A hidden account:

- never appears in the Team listing, payroll, or any team-management API (update,
  two-factor reset and payout all return 404 for it), and cannot be created or managed
  through the UI;
- is the **only** account that can read `GET /api/system/telemetry` and open the DevOps
  telemetry drawer, via the per-account `can_view_devops` flag — not a role, so even an
  ordinary Super Admin is refused;
- still has every action recorded in the audit log, but is shown there to other admins
  under the neutral label **"Platform admin"** with no id or role.

The flags only ever turn on, never off, so a stray CLI run cannot un-hide an account.

### Roles

Authorization is enforced on the backend in `app/api/deps/auth.py`. Super Admin passes
every role check.

| Role slug | Scope |
| --- | --- |
| `super_admin` | Everything, including audit logs, Team & Roles, trip deletion. DevOps telemetry only with the hidden platform admin's `can_view_devops` flag |
| `content_manager` | Site settings, categories, trips (no delete), reviews, Q&A, FAQs, gallery, public media |
| `operations_manager` | Desk, trips (no delete), batches, bookings, customer ID photos, waitlist, leads; batch-level finance only (batch ledger & `EXPENSE` lines; no monthly P&L) |
| `finance_manager` | Bookings (read/export), batches (read), refunds, P&L, expenses, margins, monthly overheads, finance documents |
| `trek_leader` | Ground only: batches, trips and bookings (read), check-in, forest permits, balance collected, offline desk bookings. No ID photos, refunds, finance, CMS, promos or audit logs |

`/api/admin/auth/login`, `/refresh` and `/me` return the admin's `role` and `isActive`.
Every protected request reloads the admin, so a suspended account is rejected at once.

The exact role required by each endpoint is listed in [endpoints.md](endpoints.md).

## Customer booking access

Public booking endpoints never expose another customer's booking. To read, cancel, or
pay for a booking, the caller must prove ownership with **one** of these query
parameters:

- `token` — the `lookupToken` returned once by `POST /api/public/bookings`.
- `email` — the lead traveler's email (case-insensitive).

A missing or wrong proof returns `404 not_found`, so references cannot be enumerated.

## Idempotency

- `POST /api/public/bookings` accepts an optional `Idempotency-Key` header. Repeating the
  request with the same key returns the original reservation with `200 OK` instead of
  `201 Created`, and no extra seats are held.
- Razorpay webhooks are de-duplicated by event ID; a repeated event responds `200` with
  `status: "duplicate_ignored"`.

## Rate limiting

| Endpoint | Default limit | Settings |
| --- | --- | --- |
| `POST /api/admin/auth/login` | 5 attempts / 60 s | `LOGIN_RATE_LIMIT_MAX_ATTEMPTS`, `LOGIN_RATE_LIMIT_WINDOW_SECONDS` |
| `POST /api/admin/auth/login`, any email from one address | 30 attempts / 300 s | `LOGIN_IP_RATE_LIMIT_MAX_ATTEMPTS`, `LOGIN_IP_RATE_LIMIT_WINDOW_SECONDS` |
| `POST /api/public/bookings` | 10 attempts / 60 s | `BOOKING_RATE_LIMIT_MAX_ATTEMPTS`, `BOOKING_RATE_LIMIT_WINDOW_SECONDS` |

Exceeding a limit returns `429 rate_limit_exceeded` with a `Retry-After` header (seconds).
The limiter is in-memory and per process; it must move to a shared store before running
multiple backend instances.

## Error format

Every handled error uses the same envelope:

```json
{
  "error": {
    "code": "conflict",
    "message": "Not enough seats are available for this batch."
  }
}
```

- `code` is a stable, machine-readable string. Clients branch on `code`, never on
  `message`.
- `message` is safe to show to users and never contains stack traces, SQL, secrets, or
  infrastructure details.
- `details` is present only on validation errors. Each entry has `type`, `loc`, and `msg`;
  submitted values are never echoed back, so passwords and personal data stay out of
  responses.

Validation errors (`422`) include the field-level errors from Pydantic:

```json
{
  "error": {
    "code": "validation_error",
    "message": "Request validation failed.",
    "details": [
      { "type": "greater_than_equal", "loc": ["body", "seatCount"], "msg": "Input should be greater than or equal to 1" }
    ]
  }
}
```

Unexpected exceptions are logged server-side and returned as `500 internal_error` with a
generic message.

### Error codes

| HTTP | `code` | Meaning |
| --- | --- | --- |
| 400 | `bad_webhook` | Webhook body is not valid JSON |
| 400 | `unsupported_media_type` | Upload content type is not allowed for its category |
| 401 | `unauthorized` | Missing, expired, or invalid token; also an invalid Razorpay payment or webhook signature (includes `WWW-Authenticate: Bearer`) |
| 403 | `forbidden` | Authenticated, but the role does not permit the action |
| 404 | `not_found` | Resource does not exist, or the caller may not see it |
| 405 | `method_not_allowed` | The route exists but does not accept this HTTP method |
| 409 | `conflict` | Seat capacity exhausted, invalid status transition, or duplicate key |
| 413 | `file_too_large` | Upload exceeds the size allowed for its category |
| 422 | `validation_error` | Request body, path, or query failed validation |
| 429 | `rate_limit_exceeded` | Too many attempts; see `Retry-After` |
| 500 | `internal_error` | Unexpected server error |
| 502 | `payment_gateway_error` | Razorpay rejected or failed the request |
| 503 | `payment_gateway_unconfigured` | Razorpay credentials are not configured |
| 503 | `storage_unconfigured` | S3 storage is not configured |

Framework errors such as unknown routes (`404 not_found`) and unsupported methods
(`405 method_not_allowed`, with an `Allow` header) use the same envelope. Any other
framework HTTP error is returned as `http_error` with its original status code.

## Versioning

The API is unversioned during the MVP and is consumed only by the Raw Escape frontend in
this repository. Breaking changes are made together with the matching frontend change in
the same pull request. A `/api/v1` prefix will be introduced before any third-party
consumer depends on the API.
