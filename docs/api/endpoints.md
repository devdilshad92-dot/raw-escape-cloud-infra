# Raw Escape API — Endpoint Reference

Conventions, authentication, and the error format are defined in [README.md](README.md).
Field-level request and response schemas are in the OpenAPI document at `/docs`.

"Role" lists the roles allowed in addition to `super_admin`, who may call every admin
endpoint.

## System

| Method | Path | Auth | Success | Response | Notes |
| --- | --- | --- | --- | --- | --- |
| GET | `/health` | None | 200 | `HealthResponse` | `status` is `ok` or `degraded`; checks the database |
| GET | `/sitemap.xml` | None | 200 | `application/xml` | `/`, `/destinations`, and each published trip at `/destinations/{slug}` (with `lastmod`). URLs use `PUBLIC_SITE_URL`. Cached 1 hour |
| GET | `/metrics` | None (network-restricted) | 200 | Prometheus text | Excluded from OpenAPI |
| GET | `/api/system/status` | None | 200 | `PublicServiceStatusResponse` | Footer status: `state`, `summary`, `lastCheckedAt` |
| GET | `/api/system/telemetry` | Bearer: `operations_manager` | 200 | `AdminTelemetryResponse` | Never returns secrets, hosts, or connection strings |

## Public catalog

| Method | Path | Query | Success | Response |
| --- | --- | --- | --- | --- |
| GET | `/api/public/landing` | — | 200 | `LandingPageResponse` |
| GET | `/api/public/settings` | — | 200 | `SiteSettingsSchema` |
| GET | `/api/public/categories` | — | 200 | `CategoryDetailSchema[]` |
| GET | `/api/public/trips` | `category`, `difficulty`, `search`, `min_price`, `max_price` | 200 | `TripSummarySchema[]` |
| GET | `/api/public/trips/{slug}` | — | 200 / 404 | `TripDetailSchema` |
| GET | `/api/public/batches` | `trip` (slug), `category` (slug) | 200 | `TripBatchCardSchema[]` |
| GET | `/api/public/social-gallery` | — | 200 | `SocialMomentSchema[]` |
| GET | `/api/public/reviews` | — | 200 | `ReviewSchema[]` |
| GET | `/api/public/faqs` | `category` (case-insensitive) | 200 | `FaqSchema[]` |
| POST | `/api/public/reviews/submit` | — | 202 / 422 / 429 | `ReviewSubmitResponse` |

Only active, published content is returned. `/landing` embeds the social gallery as
`socialGallery`: section copy from site settings plus the active photos from
`/social-gallery`, ordered by `displayOrder`.

`/landing` also includes `reviews`: the active reviews, ordered by `sortOrder` and then
newest first. Each public review has these fields only: `id`, `authorName`, `tripTitle`,
`rating`, `comment` and `isVerified`.

`/landing` also includes `faqs` (active FAQs ordered by `sortOrder`, each with `id`,
`question`, `answer` and `category`) and `beginnerGuide` (`null` until configured).

`sections` always lists every known section (`hero`, `upcoming_batches`,
`social_gallery`, `reviews`, `beginner_guide`, `faqs`). If a saved layout predates a section, that section is
appended as visible after the stored ones.

## Public bookings

| Method | Path | Auth | Success | Response | Notes |
| --- | --- | --- | --- | --- | --- |
| POST | `/api/public/bookings` | None; optional `Idempotency-Key` header | 201 (200 on replay) | `BookingReservationResponse` | Holds seats for `RESERVATION_HOLD_MINUTES` (default 15). Returns `lookupToken` **once**. Rate limited. |
| GET | `/api/public/bookings/{publicReference}` | `token` or `email` query | 200 | `BookingReservationResponse` | `lookupToken` is not returned |
| POST | `/api/public/bookings/{publicReference}/cancel` | `token` or `email` query | 200 | `BookingReservationResponse` | Optional body `{ "reason" }`. Only unpaid reservations; releases seats |

Request body for `POST /api/public/bookings`:

```json
{
  "batchId": "8f1c…",
  "seatCount": 2,
  "leadName": "Asha Menon",
  "leadEmail": "asha@example.com",
  "leadPhone": "+919800000000",
  "pickupPoint": "Kozhikode",
  "whatsappOptIn": true,
  "promoCode": "MONSOON10"
}
```

Common errors: `404` batch not found, `409` batch ended / not accepting bookings /
not enough seats / idempotency key reused with a different payload (including a different
`promoCode`, `leadEmail` or `leadPhone`), `422 invalid_promo_code`, `429` rate limited.

### Discounts and the price breakdown

| Method | Path | Auth | Success | Response | Notes |
| --- | --- | --- | --- | --- | --- |
| POST | `/api/public/pricing/quote` | None | 200 / 404 / 429 | `PriceQuoteResponse` | Body `{ "batchId", "seatCount", "promoCode"?, "packageId"?, "gear"? }`. Nothing is reserved. Rate limited per IP |

The server prices every booking:

1. **Subtotal.** Per-seat price × `seatCount`. The per-seat price is the chosen package's
   `priceInr` when the trip has packages (see [Trip packages](#trip-packages)), otherwise
   the batch `priceInr`.
2. **Group discount.** Applies when the trip has `groupDiscountMinSeats` and `groupDiscountPercent` set and `seatCount` is at least `groupDiscountMinSeats`. It is a percentage of the subtotal.
3. **Promo discount.** Calculated on the amount left after the group discount.
   - A `PERCENT` promo may be capped by `maxDiscountInr`.
   - A `FLAT` promo is a fixed number of rupees.
   - A promo never reduces the total below ₹1.
4. **Total.** Subtotal − group discount − promo discount. This is the amount the payment order charges.

Percentage discounts are rounded down to whole rupees. Promo codes are case-insensitive.

Bookings store the breakdown as it was at reservation time: `subtotalInr`,
`groupDiscountPercent`, `groupDiscountInr`, `promoCode`, `promoDiscountInr` and
`totalAmountInr`. The database enforces `total = subtotal − discounts + add-ons` (see
[Gear rate card and add-ons](#gear-rate-card-and-add-ons)).

**Quote response.** If the promo does not apply, the quote still returns `200`. The
breakdown leaves the promo out and `promoError` gives the reason. `POST
/api/public/bookings` rejects the same code with `422 invalid_promo_code`. Messages:

| Situation | Message |
| --- | --- |
| Unknown, malformed, inactive, outside its date window, or limited to other trips | "This promo code is not valid for this booking." (one message, so responses do not reveal which codes exist) |
| Below `minSeats` | "This promo code needs at least N travellers." |
| Below `minSubtotalInr` | "This promo code applies to bookings of ₹N or more." |
| `maxUses` reached | "This promo code has reached its usage limit." |
| `maxUsesPerEmail` reached (bookings only) | "This promo code has already been used with this email address." |

**Usage counting.** Uses are counted from bookings, not from a stored counter. A booking
counts while its seat hold is live and permanently once it is confirmed, even if it is
later cancelled or refunded. Expired or cancelled unpaid reservations free their use
automatically. The reservation locks the promo row, so two customers cannot both take
the last use.

Quote limits: `PRICING_QUOTE_RATE_LIMIT_MAX_ATTEMPTS` (default 30) per
`PRICING_QUOTE_RATE_LIMIT_WINDOW_SECONDS` (default 60). Choose codes that are hard to
guess, because the rate limit slows guessing but does not prevent it.

### Advance deposits

A batch may set `advanceAmountInr`, a per-seat deposit. It must be greater than 0 and
less than `priceInr`; the database enforces this with a check constraint.

- `BatchAvailabilitySchema` exposes `advanceAmountInr`.
- The quote returns `advanceAmountInr`, `advanceTotalInr` (deposit × seats) and
  `balanceAfterAdvanceInr`. The last two are `null` when the batch has no deposit, or when
  discounts bring the total to or below the deposit.
- `POST /api/public/bookings` accepts `"paymentOption": "FULL" | "ADVANCE"` (default
  `FULL`). `ADVANCE` without an available deposit returns `422 advance_not_available`, and
  no seats are held.
- The booking stores `paymentOption`, `upfrontAmountInr` (charged online) and
  `balanceDueInr`; responses also include `upfrontFormatted` and `balancePaidAt`. The
  payment order charges `upfrontAmountInr` only.
- An idempotent replay must use the same `paymentOption`, otherwise it returns `409`.
- A trip may also set a trip-wide default `advanceAmountInr` (greater than 0 and less than
  `basePriceInr`; `409` on update, `422` on create otherwise). The per-seat deposit is the
  chosen package's, else the batch's, else the trip default. It is offered only while
  deposit × seats is below the discounted total. `TripSummarySchema` and `TripDetailSchema`
  expose the trip default.
- The balance is collected offline (cash, UPI or bank transfer) and recorded by an admin,
  as described below.

### Sold-out waitlist

| Method | Path | Auth | Success | Response | Notes |
| --- | --- | --- | --- | --- | --- |
| POST | `/api/public/batches/{batchId}/waitlist` | None | 201 / 404 / 409 / 422 / 429 | `WaitlistJoinResponse` | Body `{ "name", "email", "phone", "seatsRequested" (1–20), "whatsappOptIn" }`. Rate limited per IP |

Sign-up rules:

- The batch must be published, not ended, and `OPEN` or `FULL`.
- The batch must not have enough free seats for `seatsRequested`. If it does, the API
  returns `409` and the traveller should book directly. A group larger than the remaining
  seats can still join.
- Joining again with the same email updates the entry and re-arms its notification. The
  response never reveals who else is waiting.

Rate limit: `WAITLIST_RATE_LIMIT_MAX_ATTEMPTS` (default 5) per
`WAITLIST_RATE_LIMIT_WINDOW_SECONDS` (default 600).

**Seats-reopened notifications** (`app/services/waitlist.py`). These hooks run the
notifier:

- A customer cancels an unpaid reservation.
- An admin cancels a booking.
- An admin edits a batch, for example raising capacity.
- The expiry worker (`app/workers/reservation_expiry.py`) runs a pass. Each pass sweeps
  every batch with waiting entries, so it also covers seats freed by expired holds,
  failed payments and refunds.

Each run notifies waiting travellers in join order while their requested seats fit the
free seats. Travellers notified within `WAITLIST_NOTIFY_GRACE_MINUTES` (default 120)
keep priority. Each entry is claimed (`notifiedAt`) before the provider is called, so it
is alerted at most once. The outcome goes into `notificationStatus`:

- `sent:whatsapp`
- `skipped:<reason>`, for example `skipped:whatsapp_unconfigured` or
  `skipped:whatsapp_opt_in_false`
- `failed`

Staff can see the status in the admin and follow up manually. A notification does not
hold seats. The WhatsApp template `waitlist_seats_available_v1` must be approved in Meta
before messages can be sent.

## Payments (Razorpay)

| Method | Path | Auth | Success | Response | Notes |
| --- | --- | --- | --- | --- | --- |
| POST | `/api/public/payments/order` | `token` or `email` query | 201 | `PaymentOrderResponse` | Body `{ "bookingReference" }`. Creates a Razorpay order for the amount computed on the server |
| POST | `/api/public/payments/verify` | `token` or `email` query | 200 | `PaymentVerifyResponse` | Body `{ "bookingReference", "razorpayOrderId", "razorpayPaymentId", "razorpaySignature" }`. Verifies the checkout signature |
| POST | `/api/webhooks/razorpay` | `X-Razorpay-Signature` header | 200 | `WebhookProcessResponse` | Raw-body HMAC verification; idempotent by event ID |
| POST | `/api/admin/bookings/{bookingId}/refund` | Bearer: `finance_manager` | 202 | `RefundResponse` | Required `Idempotency-Key` header (8–64 letters, numbers, `-`, `_`). Body `{ "amountPaise"?, "reason", "paymentId"?, "keepSeats"?, "cancellationId"? }`; omitting `amountPaise` requests a full refund. Omit `paymentId` for the booking payment, or pass a captured `BALANCE` or `ADDONS` payment ID |

The browser checkout callback is never proof of payment. A booking becomes `CONFIRMED`
only after a verified signature or a verified webhook.

- `payment.captured` for a `BALANCE` payment clears `balanceDueInr` idempotently (same
  helper as `/balance/verify`). If the booking is no longer `CONFIRMED`, `COMPLETED` or
  `PARTIALLY_REFUNDED`, or the balance was already collected, the capture is recorded with
  a `failure_reason` noting a refund is required.
- A delayed `payment.captured` for a `PAYMENT_FAILED`, `PENDING` or `EXPIRED` booking
  recovers seats when capacity remains. If the booking is `CANCELLED` or sold out, the
  payment stays `CAPTURED` and the booking moves to `REFUND_PENDING` without allocating
  seats (and admin refunds work on it without decrementing `bookedSeats`).
- Replayed captures for an already-`CAPTURED` booking payment never change booking status,
  seats or timestamps.
- Retrying `POST /api/public/payments/order` after `PAYMENT_FAILED` re-holds the seats
  first with a fresh `reservedUntil`; if the gateway call fails nothing is committed.
- When a booking, balance or gear order already has an `AUTHORIZED` payment, creating a
  second order returns `409`.
- `refund.failed` restores a `REFUND_PENDING` booking that still holds seats to
  `PARTIALLY_REFUNDED` (if any non-gear refund is `PROCESSED`) or `CONFIRMED` when no
  other non-gear refund is `PENDING`.
- A booking with both advance and balance payments becomes `REFUNDED` (and releases seats)
  only once `PROCESSED` refunds cover all `CAPTURED` `BOOKING` and `BALANCE` payments, and
  never when the refund was sent with `keepSeats` or a `cancellationId`.
- A refund is saved as `PENDING` before Razorpay is called. The booking becomes
  `REFUND_PENDING` only when the refund would end it; after a part refund the group stays on
  the roster. A refusal marks the row `FAILED` (`502 refund_rejected`). With no clear answer it
  stays `PENDING` (`502 refund_unconfirmed`) and is retried with
  `POST /api/admin/bookings/{bookingId}/refunds/{refundId}/retry`, which can never pay twice.

Common errors: `401` invalid payment or webhook signature, `409` reservation expired or
booking not payable/refundable, `502 payment_gateway_error`,
`503 payment_gateway_unconfigured`.

## Admin authentication

| Method | Path | Auth | Success | Response | Notes |
| --- | --- | --- | --- | --- | --- |
| POST | `/api/admin/auth/login` | None | 200 | `AdminTokenResponse` | Sets HttpOnly refresh cookie. Rate limited |
| POST | `/api/admin/auth/refresh` | Refresh cookie (or body `refreshToken`) | 200 | `AdminTokenResponse` | |
| POST | `/api/admin/auth/logout` | None | 204 | — | Clears refresh cookie |
| GET | `/api/admin/auth/me` | Bearer: any active admin | 200 | `AdminProfileSchema` | |

## Admin CMS

| Method | Path | Role | Success | Response |
| --- | --- | --- | --- | --- |
| GET | `/api/admin/settings` | `content_manager` | 200 | `AdminSettingsResponse` |
| PUT | `/api/admin/settings` | `content_manager` | 200 | `AdminSettingsResponse` |
| GET | `/api/admin/online-booking` | `operations_manager`, `finance_manager`, `trek_leader` | 200 | `OnlineBookingStatusResponse` |
| PUT | `/api/admin/online-booking` | `operations_manager` | 200 | `OnlineBookingStatusResponse` |
| GET | `/api/admin/social-gallery` | `content_manager` | 200 | `AdminSocialGalleryItemResponse[]` |
| POST | `/api/admin/social-gallery` | `content_manager` | 201 | `AdminSocialGalleryItemResponse` |
| PATCH | `/api/admin/social-gallery/{itemId}` | `content_manager` | 200 | `AdminSocialGalleryItemResponse` |
| DELETE | `/api/admin/social-gallery/{itemId}` | `content_manager` | 204 | — |
| GET | `/api/admin/reviews?pending=` | `content_manager` | 200 | `AdminReviewResponse[]` |
| POST | `/api/admin/reviews` | `content_manager` | 201 | `AdminReviewResponse` |
| PATCH | `/api/admin/reviews/{reviewId}` | `content_manager` | 200 | `AdminReviewResponse` |
| DELETE | `/api/admin/reviews/{reviewId}` | `content_manager` | 204 | — |
| GET | `/api/admin/faqs` | `content_manager` | 200 | `AdminFaqResponse[]` |
| POST | `/api/admin/faqs` | `content_manager` | 201 | `AdminFaqResponse` |
| PATCH | `/api/admin/faqs/{faqId}` | `content_manager` | 200 | `AdminFaqResponse` |
| DELETE | `/api/admin/faqs/{faqId}` | `content_manager` | 204 | — |
| GET | `/api/admin/categories` | `content_manager`, `operations_manager` | 200 | `AdminCategoryResponse[]` |
| POST | `/api/admin/categories` | `content_manager` | 201 | `AdminCategoryResponse` |
| PATCH | `/api/admin/categories/{categoryId}` | `content_manager` | 200 | `AdminCategoryResponse` |
| DELETE | `/api/admin/categories/{categoryId}` | `content_manager` | 204 | — |
| GET | `/api/admin/trips` | `content_manager`, `operations_manager`, `trek_leader` | 200 | `AdminTripResponse[]` (includes optional `locationId`) |
| POST | `/api/admin/trips` | `content_manager`, `operations_manager` | 201 | `AdminTripResponse` (accepts optional `locationId`) |
| PATCH | `/api/admin/trips/{tripId}` | `content_manager`, `operations_manager` | 200 | `AdminTripResponse` (omit `locationId` to keep, send `null` to clear) |
| DELETE | `/api/admin/trips/{tripId}` | `super_admin` only | 204 | — |
| GET | `/api/admin/batches?trip_id=` | `operations_manager`, `finance_manager`, `trek_leader` | 200 | `AdminBatchResponse[]` |
| POST | `/api/admin/batches` | `operations_manager` | 201 | `AdminBatchResponse` |
| PATCH | `/api/admin/batches/{batchId}` | `operations_manager` | 200 | `AdminBatchResponse` |
| POST | `/api/admin/bookings/{bookingId}/balance-payment` | `operations_manager`, `finance_manager`, `trek_leader` (own batches, else 404) | 200 | `AdminBookingSummaryResponse` |
| GET | `/api/admin/waitlist?batch_id=` | `operations_manager` | 200 | `AdminWaitlistEntryResponse[]` |
| DELETE | `/api/admin/waitlist/{entryId}` | `operations_manager` | 204 | — |
| GET | `/api/admin/promo-codes` | `operations_manager`, `finance_manager` | 200 | `AdminPromoCodeResponse[]` |
| POST | `/api/admin/promo-codes` | `operations_manager`, `finance_manager` | 201 | `AdminPromoCodeResponse` |
| PATCH | `/api/admin/promo-codes/{promoId}` | `operations_manager`, `finance_manager` | 200 | `AdminPromoCodeResponse` |
| DELETE | `/api/admin/promo-codes/{promoId}` | `operations_manager`, `finance_manager` | 204 | — |
| GET | `/api/admin/bookings?status=&search=` | `operations_manager`, `finance_manager`, `trek_leader` (scoped to coordinated batches) | 200 | `AdminBookingSummaryResponse[]` |
| PATCH | `/api/admin/bookings/{bookingId}/status` | `operations_manager` | 200 | `AdminBookingSummaryResponse` |
| GET | `/api/admin/audit-logs?limit=` | `super_admin` only | 200 | `AuditLogResponse[]` |

### Online booking pause switch

`GET /api/admin/online-booking` and `PUT /api/admin/online-booking` control a temporary kill-switch
for new website reservations independently of `PUT /api/admin/settings` (neither request nor
response of `/api/admin/settings` includes these fields, so a stale CMS save cannot undo a pause).

- Request (`PUT`): `{ "enabled": bool, "message": string | null }` (`message` max 300 chars;
  trimmed, blank normalized to `null`). Writes an `AuditLog` entry
  (`settings.online_booking_paused` or `settings.online_booking_resumed`).
- Response (`GET`/`PUT`): `OnlineBookingStatusResponse` (`{ "enabled", "message" }`).
- Public settings (`GET /api/public/settings`) expose `onlineBookingEnabled` (default `true`) and
  `onlineBookingPausedMessage` (`null` when unset).
- While paused, `POST /api/public/bookings` returns `409` with the configured message (or
  `"Online booking is paused for now. Please contact us to reserve your seats."`) and leaves
  `reserved_seats` unchanged. Idempotent replays of existing reservations, payments for existing
  holds, balance/gear payments, webhooks, cancellation, lookup, quotes, waitlist, enquiries, and
  admin offline bookings keep working.

### Operations settings, departures, attention, search & customer lookup

| Method | Path | Role | Success | Response | Notes |
| --- | --- | --- | --- | --- | --- |
| GET | `/api/admin/operations-settings` | `operations_manager` | 200 | `OperationsConfig` | Returns defaults when `site_settings` or `operations_config` is unset |
| PUT | `/api/admin/operations-settings` | `operations_manager` | 200 / 404 / 422 | `OperationsConfig` | Replaces checklist (max 20 unique keys) and alert windows; untouched by `PUT /api/admin/settings`. Audited as `operations.settings_updated` (field names only) |
| GET | `/api/admin/departures?view=upcoming\|past` | `operations_manager`, `finance_manager`, `trek_leader` (scoped) | 200 | `DepartureSummaryResponse[]` | `upcoming` (default): `endDate >= today`, non-cancelled. `past`: newest first, limit 50 |
| GET | `/api/admin/departures/{batchId}` | `operations_manager`, `finance_manager`, `trek_leader` (scoped, else 404) | 200 / 404 | `DepartureDetailResponse` | Includes readiness checks, operations details, pickup groups (no ID numbers, medical notes, or email), and `finance` only when `can_manage_expenses` applies |
| PUT | `/api/admin/departures/{batchId}/operations` | `operations_manager` (or `can_manage_batches`; trek leaders still scoped) | 200 / 404 / 422 | `DepartureDetailResponse` | Full replace of vehicle, stay, reporting note, and `minSeats`; blank strings become `null`. Audited as `departure.operations_updated` (field names only) |
| PUT | `/api/admin/departures/{batchId}/checklist/{itemKey}` | `operations_manager`, `trek_leader` (scoped) | 200 / 404 | `DepartureDetailResponse` | Body `{ "done": bool }`. Idempotent both ways; 404 if key not in active checklist. Audited as `departure.checklist_updated` |
| GET | `/api/admin/attention` | Any authenticated admin | 200 | `AttentionItem[]` | Live role-scoped feed (`critical`, `high`, `medium`, `info`), ordered by severity then earliest departure |
| POST | `/api/admin/search` | Any authenticated admin | 200 / 422 | `AdminSearchResponse` | Body `{ "query": string }` (2–80 chars). Max 5 results per kind (`booking`, `lead`, `trip`, `batch`, `staff`), role-filtered; LIKE wildcards escaped; digits-only phone match when 4+ digits |
| POST | `/api/admin/customers/lookup` | `operations_manager` | 200 / 422 | `CustomerLookupResponse` | Body `{ "phone": string, "batchId"?: uuid }`. Normalised with `to_e164` (`422` if invalid); matches past/active bookings and flags active bookings on `batchId` |

### Field operations (transport, rooms, incidents, check-in scan)

| Method | Path | Role | Success | Response | Notes |
| --- | --- | --- | --- | --- | --- |
| GET | `/api/admin/departures/{batchId}/vehicles` | `operations_manager`, `trek_leader` (scoped) | 200 / 403 / 404 | `BatchVehicleResponse[]` | Includes `assignedCount` |
| POST | `/api/admin/departures/{batchId}/vehicles` | `operations_manager` (or `can_manage_batches`) | 201 / 403 / 404 | `BatchVehicleResponse` | Optional `vendorId`, `capacity` (> 0) |
| PATCH | `/api/admin/departures/{batchId}/vehicles/{vehicleId}` | `operations_manager` (or `can_manage_batches`) | 200 / 409 / 404 | `BatchVehicleResponse` | 409 if reducing capacity below assigned count |
| DELETE | `/api/admin/departures/{batchId}/vehicles/{vehicleId}` | `operations_manager` (or `can_manage_batches`) | 204 / 404 | — | Assigned travellers become unassigned (`SET NULL`) |
| GET | `/api/admin/departures/{batchId}/rooms` | `operations_manager`, `trek_leader` (scoped) | 200 / 403 / 404 | `BatchRoomResponse[]` | Includes `assignedCount` |
| POST | `/api/admin/departures/{batchId}/rooms` | `operations_manager` (or `can_manage_batches`) | 201 / 403 / 404 | `BatchRoomResponse` | `capacity` 1–20 |
| PATCH | `/api/admin/departures/{batchId}/rooms/{roomId}` | `operations_manager` (or `can_manage_batches`) | 200 / 409 / 404 | `BatchRoomResponse` | 409 if reducing capacity below assigned count |
| DELETE | `/api/admin/departures/{batchId}/rooms/{roomId}` | `operations_manager` (or `can_manage_batches`) | 204 / 404 | — | Assigned travellers become unassigned (`SET NULL`) |
| PUT | `/api/admin/departures/{batchId}/assignments` | `operations_manager`, `trek_leader` (scoped) | 200 / 409 / 422 | `BulkAssignmentsResponse` | Body `{ "assignments": [{ "travelerId", "vehicleId"?, "roomId"? }] }`; batch row locked; 409 over capacity; 422 if the traveller, vehicle or room belongs to another batch or the booking is no longer active. Cancelled bookings free their seat and bed; a transfer clears both |
| GET | `/api/admin/departures/{batchId}/incidents` | `operations_manager`, `trek_leader` (scoped) | 200 / 403 / 404 | `IncidentReportResponse[]` | Ordered newest first |
| POST | `/api/admin/departures/{batchId}/incidents` | `operations_manager`, `trek_leader` (scoped) | 201 / 403 / 422 | `IncidentReportResponse` | `HIGH`/`CRITICAL` notify active `operations_manager` and `super_admin` with batch code and severity only. Summary/details/actionTaken are never written to audit logs or notifications |
| POST | `/api/admin/departures/{batchId}/incidents/{incidentId}/resolve` | `operations_manager` | 200 / 403 / 404 / 409 | `IncidentReportResponse` | Body `{ "actionTaken"?: string }`; 409 if already resolved |
| POST | `/api/admin/departures/{batchId}/checkin-scan` | `operations_manager`, `trek_leader` (scoped) | 200 / 404 | `DepartureBookingRow` | Body `{ "code": string }` (bare reference or booking-pass URL). Does not check anyone in. Unknown, inactive, or other-batch codes return the same 404. Code is never logged |

`PATCH /api/admin/bookings/{bookingId}/check-in` accepts an optional `occurredAt` ISO timestamp (at most 72 hours old; up to 5 minutes ahead is accepted for fast phone clocks and stored as now). The first recorded check-in time wins on retries.

**Offline check-in queue note:** On weak trail signals, failed check-in requests are queued **in memory only** (`frontend/src/services/checkInSync.ts`, one queue per admin session, cleared on sign-out) and retried when `online` fires and every 20 seconds, warning before leaving the page. No customer data is written to `localStorage`, `sessionStorage`, or `IndexedDB`; full offline persistence awaits the owner's data-retention decision.

### Team & Roles (`super_admin` only)

| Method | Path | Success | Response | Notes |
| --- | --- | --- | --- | --- |
| GET | `/api/admin/team/roles` | 200 | `AdminRoleOption[]` | `slug`, `name`, `description` for the five roles |
| GET | `/api/admin/team` | 200 | `AdminStaffResponse[]` | `id`, `fullName`, `email`, `role`, `roleName`, `isActive`, `createdAt`, `lastLoginAt`; never the password hash |
| POST | `/api/admin/team` | 201 / 409 / 422 | `AdminStaffResponse` | Body `{ fullName, email, role, password }`; email normalised to lower case, 409 if taken; password at least 12 characters, stored hashed |
| PATCH | `/api/admin/team/{staffId}` | 200 / 404 / 409 / 422 | `AdminStaffResponse` | Any of `fullName`, `role`, `isActive`, `password` (reset). 409 when the change would demote or suspend the last active super admin |

Every change writes an audit log (`resource_type = "admin_user"`): `team.staff_created`,
`team.role_changed`, `team.staff_suspended`, `team.staff_reactivated`, `team.password_reset`,
or `team.staff_updated` for a combined change. Passwords never appear in audit details.
A suspended admin is rejected (401) on the next request, at login and at token refresh.

**Staff profile & pay.** `POST`/`PATCH /api/admin/team` also accept `phone` and
`emergencyContactPhone` (normalised to E.164), `bloodGroup` (`A+`…`O-`),
`emergencyContactName`, `certificationNote`, `payType`
(`monthly_salary` | `per_trip_fee` | `commission_only` | `hybrid`), `monthlySalaryInr`,
`perTripFeeInr`, `referralCommissionPerSeatInr` (decimal INR, max 2 places) and `upiId`.
Responses return the amounts as `*Paise` integers. Contact changes are audited by field name
only; pay changes (`team.compensation_changed`) record from/to values.

**Permission overrides.** `PATCH` takes `permissionOverrides`, a map that replaces the stored
one: `can_view_id_photos`, `can_manage_expenses`, `can_issue_refunds`, `can_manage_batches`,
`can_edit_cms` → `true` (grant beyond the role) or `false` (revoke the role default). A missing
key means the role default. Super admins are never narrowed. The map is returned by login,
refresh and `/me` as `permissionOverrides`, and audited as `team.permissions_changed`.

| Capability | Endpoints it grants or revokes |
| --- | --- |
| `can_view_id_photos` | `GET /api/admin/bookings/{id}/travelers/{id}/id-photo-url` |
| `can_manage_expenses` | `GET /api/admin/finance/batches/{id}`, `POST/PATCH/DELETE /api/admin/finance/entries`; a grant also opens `GET /finance/pnl` and overhead/margin lines |
| `can_issue_refunds` | `POST /api/admin/bookings/{id}/refund` |
| `can_manage_batches` | `POST/PATCH /api/admin/batches`, coordinator endpoints; a grant also opens `GET /batches` |
| `can_edit_cms` | `GET/PUT /api/admin/settings`, `/api/admin/social-gallery` |

**Payroll.**

| Method | Path | Success | Response | Notes |
| --- | --- | --- | --- | --- |
| GET | `/api/admin/team/payroll?month=YYYY-MM` | 200 | `StaffPayrollResponse` | Per staff: base salary (monthly/hybrid), trip fees (coordinated non-cancelled batches starting that IST month × fee; per-trip/hybrid), referral commission (seats on CONFIRMED/COMPLETED bookings created that month × rate; every pay type — attribution is stored on the booking (`referredByAdminId`) when the desk booking or admin roster edit is saved, by matching the source to a single active staff name; renames keep history; staff names must be unique (409)), total and any recorded payout |
| POST | `/api/admin/team/{staffId}/payouts` | 201 / 409 / 422 | `StaffPayrollLine` | Body `{ "month": "YYYY-MM" }`. Recomputes the total server-side and writes one `OVERHEAD`/`SALARY` finance entry. 409 if that month is already recorded (unique staff+month); 422 for a future month or nothing due. Audited as `team.payout_recorded`. Deleting the Salary ledger line removes the payout so the month can be recorded again |

`GET /api/admin/bookings/referral-sources` now lists active staff names first, then past sources.

### Batch coordinators (`operations_manager`, or `can_manage_batches`)

| Method | Path | Success | Response | Notes |
| --- | --- | --- | --- | --- |
| GET | `/api/admin/batches/coordinators` | 200 | `AdminCoordinatorOption[]` | Active trek leaders and operations managers |
| PUT | `/api/admin/batches/{batchId}/coordinator` | 200 / 404 / 422 | `{ batch, warnings[] }` | Body `{ "coordinatorAdminId": uuid \| null }`. Overlapping non-cancelled batches already run by the same person come back as `warnings`; the assignment is still saved. Audited as `batch.coordinator_assigned` |

Booking status updates take `{ "status": "CONFIRMED" | "CANCELLED" | "COMPLETED", "reason" }`.
`COMPLETED` issues completion certificates (see "Trek completion certificates").

Social gallery photos are created with `{ "imageUrl", "imageAlt", "caption"?, "postUrl",
"displayOrder"?, "isActive"? }`. `imageUrl` and `postUrl` must be `https://` URLs; upload
images first through `/api/admin/upload-url` with category `social_moment`. The gallery
heading, subtitle, and CTA are part of site settings (`socialGallery` in
`PUT /api/admin/settings`); any `moments` sent there are ignored.

Reviews are created with `{ "authorName", "tripTitle"?, "rating", "comment",
"isVerified"?, "isActive"?, "sortOrder"? }`. Rules:

- `rating` must be 1–5; the database enforces this too.
- `comment` is at most 1000 characters.
- Text fields are trimmed. A blank `authorName` or `comment` returns `422`.
- `PATCH` rejects explicit `null` values.
- Only enter genuine customer feedback.
- Set `isVerified` only when the author is confirmed to have travelled with Raw Escape.

Link and image fields in `PUT /api/admin/settings` are allow-listed because the public site
renders them as `href`/`src`. Anything else returns `422 validation_error`:

| Fields | Allowed |
| --- | --- |
| `whatsappUrl`, `socialLinks[].url` | `https://` URLs |
| `logoUrl`, `heroImageUrl` | `https://` URLs or `/relative` paths |
| `heroCtaHref`, `announcementCtaHref`, `socialGallery.ctaUrl` | `https://` URLs, `/relative` paths, or `#anchors` |

`javascript:`, `data:`, `http://`, protocol-relative (`//host`, `/\host`), embedded
credentials, and whitespace are always rejected.

`trustBadges` in `PUT /api/admin/settings` is an ordered list of short labels, such as
"Malayalam-speaking trek leaders". Rules:

- At most 8 badges, each 1–80 characters.
- Whitespace is collapsed before saving.
- Blanks and case-insensitive duplicates return `422 validation_error`.
- Like every settings field, omitting `trustBadges` from the `PUT` clears the list.
- Public clients read the list as `trustBadges` from `/api/public/settings` and from `siteSettings` in `/api/public/landing`.

### Header navigation

`navigation` in `PUT /api/admin/settings` controls the site header menu:

- `links` is an ordered list of `{key, label, showOnDesktop, showOnMobile}`.
  - `key` is one of `home`, `upcoming_treks`, `destinations`, `beginner_guide`,
    `traveller_stories`, `faqs` or `verify_certificate`, and fixes where the link points.
  - Admins choose the `label` (1–40 characters) and where the link shows.
  - Leaving a key out of the list hides that link.
  - Each key may appear only once; a repeated key returns `422`.
- `desktopCta` and `whatsappCta` (`{enabled, label}`) control the desktop header button
  and the mobile menu's WhatsApp button.
- Sending `null` keeps the default menu. Stored values that no longer validate also fall
  back to the default, so a public page never fails.

Public clients read `navigation` and `homepageSections` from `/api/public/settings`.
`homepageSections` lists the visible homepage sections in display order, so menus link
only to sections that exist.

### Homepage batch discovery

`/api/public/landing` adds three things for the Upcoming Batches section:

- `batchDiscovery` holds the admin-controlled settings (it falls back to defaults when
  unset or invalid):
  - which filters show: `showMonthFilter`, `showRegionFilter`, `showDifficultyFilter`,
    `showCategoryPills`;
  - their labels and `anyOptionLabel`;
  - the `showFreshnessBadge` toggle and `freshnessLabel`;
  - `datePillLimit` (0–3);
  - the card buttons: `primaryCtaLabel`, `whatsappCtaEnabled` and `whatsappCtaLabel`.
  - the scarcity badge: `fillingFastSeats` (0–50; cards with that many seats left or fewer, 0 hides it) and `fillingFastLabel` (default "Filling Fast"). Both default when omitted.
- `batchesUpdatedAt` is the latest change to any listed batch.
- Each card adds `startDate`, `endDate`, `difficulty`, `region` and `datePills`. The
  date pills are the trip's first three upcoming departures, including this one, with
  `id`, `startDate`, `endDate` and `seatsLeft`.

Admins edit these settings as `batchDiscovery` in `PUT /api/admin/settings`. Trips take
an optional `region` (up to 80 characters; blank clears it), which drives the region
filter.

### Trek Elevation & Distance Profile

Each itinerary day accepts two optional figures:

- `altitudeFt`: the highest point reached that day, in feet (0–30000);
- `distanceKm`: the distance walked that day, in km (0–100, decimals allowed).

**Required for every trek.** `POST /api/admin/trips` returns `409` without a weather location
(`latitude` and `longitude`), without itinerary days, or with a day that has no `altitudeFt`
(`0` is valid), for drafts too. `PATCH` checks the same when the trip is being published, or is
published and the request sends `itinerary`, `latitude` or `longitude`; other edits to an older
incomplete trip still work.

Admin trip responses list what is absent in `missingTrailDetails` (plain text, empty when
complete) and include `itinerary`, `inclusions`, `exclusions`, `pickupPoints` and
`packingList`, so drafts and hidden trips can be edited. Restoring an older version that
lacks these details keeps today's values for them.

The trek page always draws the profile. `showElevationProfile` is still accepted and
returned for compatibility but no longer hides it.

### Vibe badges

Trips and batches take `vibeBadges`: up to 4 short tags of at most 24 characters each,
for example `"Sunrise Summit"` or `"Full Moon Batch"`. Blank tags and case-insensitive
repeats are dropped. `null` or `[]` clears the list.

- Trip summaries and trip detail return the trip's badges.
- Each `batches[]` entry on the trip detail returns that departure's own badges.
- Upcoming-batch cards return the departure's badges first, then the trip's, without
  repeats, up to 4 in total.

Trip summaries also return `maxAltitudeM` so the comparison table can show it.

### Trek comparison

`/api/public/settings` returns `trekComparison`. It falls back to defaults when unset or
invalid:

- `enabled`;
- `compareLabel` (the button on each trip card, up to 30 characters);
- `openLabel` (the tray button, up to 40 characters);
- `maxTrips` (2–3);
- `fields`: the table rows, in order, as `{ key, label }`. `key` is one of `price`,
  `duration`, `difficulty`, `region`, `location`, `max_altitude`, `next_departure`,
  `upcoming_batches` or `vibe_badges`, and each key may appear only once.

Admins edit it as `trekComparison` in `PUT /api/admin/settings`. Sending `null` keeps
the defaults.

### Trail conditions and live weather

Trips have these admin fields:

- `latitude` (−90 to 90) and `longitude` (−180 to 180), the base-camp location. Required for
  every new or published trek. Set both or neither; a PATCH that would leave only one returns `409`.
- `trailCondition`: `CLEAR`, `SNOW_COVERED`, `MONSOON_LUSH`, `PERMIT_LIMITED` or `null`.
- `trailStatusNote` (up to 200 characters; blank clears it).

The public trip detail returns `trailCondition`, `trailStatusNote` and
`hasWeatherLocation` (true when coordinates are set). It does not return the
coordinates.

`/api/public/settings` returns `liveWeather`: `enabled`, `heading`, `currentLabel`,
`forecastLabel`, `trailLabel`, `unavailableMessage` and `conditionLabels`, the public
text for each trail condition keyed by its value. It falls back to defaults when unset
or invalid. Admins edit it as `liveWeather` in `PUT /api/admin/settings`; `null` keeps
the defaults.

`GET /api/public/trips/{slug}/weather` returns:

- `available`: boolean (`false` when unavailable; all optional fields below are `null`, `daily` is `[]`).
- `current`: `{ temperatureC, weatherCode, windKph }` (entry closest to now, not in the far past).
- `daily`: up to 5 days from today (place timezone, else `Asia/Kolkata`) of
  `{ date, weatherCode, maxC, minC, precipitationChance, precipitationMm }`.
  `precipitationChance` is always `null`; `precipitationMm` avoids double counting `next_1_hours`
  and `next_6_hours`.
- `fetchedAt`, `updatedAt` (from MET Norway `properties.meta.updated_at`).
- `locationName` (`weatherLocationLabel` if set, else the linked place's name only when public,
  verified, and active) and `locationElevationM` (only when the linked place is public, verified,
  active, and within 0.01° of the trek coordinates).
- Attribution when available: `sourceName` (`"MET Norway"`), `sourceUrl` (`"https://api.met.no/"`),
  `licenseName` (`"CC BY 4.0"`), `licenseUrl` (`"https://creativecommons.org/licenses/by/4.0/"`).
- Weather codes are WMO codes mapped from all 41 MET Norway Locationforecast 2.0 symbol codes.

The backend calls MET Norway (`MET_NORWAY_FORECAST_URL`, default
`https://api.met.no/weatherapi/locationforecast/2.0/complete`) with
`User-Agent: raw-escape-api/1.0 <contact>`, where `<contact>` is `WEATHER_CONTACT` or
`PUBLIC_SITE_URL` when it is non-local `https://`. Without a contact, no upstream request is made
(logged once at INFO) and `available: false` is returned. Coordinates are rounded to 3 decimal
places, and integer `altitude` is sent when a linked place's coordinates match within 0.01°.
Responses are cached across workers in `weather_forecast_cache` keyed by rounded coords, elevation,
and timezone for at least `max(WEATHER_CACHE_SECONDS, 10800)` seconds (3 hours), respecting later
`Expires` headers and conditional `If-Modified-Since` / `304` refreshes. On upstream failure, a
stored forecast under 24 hours old is served; otherwise `available: false`. Failures back off in
memory for `WEATHER_FAILURE_CACHE_SECONDS` (300). Unknown or unpublished trips return `404`.

`GET /api/admin/weather/preview?latitude&longitude&elevationM?&timezone?` (`operations_manager`,
`content_manager`) returns `TripWeatherSchema` using the same cached service even when the public
weather card is switched off (rate-limited at 30/min per admin; `422` for out-of-range, non-finite,
or unknown timezone).

### Cost splitter

`/api/public/settings` returns `costSplitter`, the trek-page "Split Cost with Friends"
drawer: `enabled`, `openLabel`, `heading`, `intro` (optional), `perPersonLabel`,
`copyLabel`, `copiedMessage`, `whatsappLabel`, `shareIntro`, `bookLabel` and `note`
(optional). It falls back to defaults when unset or invalid. Admins edit it as
`costSplitter` in `PUT /api/admin/settings`; `null` keeps the defaults.

The drawer prices the group with `POST /api/public/pricing/quote`, so the split uses the
same rules as checkout. Its share link opens the trek page as
`/destinations/{slug}?batch={id}&package={id}&travellers={n}&gear={itemId}:{RENT|BUY}:{qty},...&split=1`.
Invalid or unknown values in the link are ignored. Checkout also accepts the `gear`
parameter.

### Booking-pass departure hub

`/api/public/settings` returns `departureHub`, the labels for the confirmed booking
pass's countdown, readiness progress, calendar links and emergency-contact form:
`enabled`, `countdownHeading`, `departedMessage`, `readinessHeading`,
`paymentStepLabel`, `contactsStepLabel`, `packingStepLabel`, `calendarHeading`,
`googleCalendarLabel`, `icsLabel`, `contactsHeading`, `contactsIntro` (optional),
`contactsSaveLabel` and `contactsSavedMessage`. It falls back to defaults when unset or
invalid. Admins edit it as `departureHub` in `PUT /api/admin/settings`; `null` keeps the
defaults.

Trip pickup points accept optional `latitude` and `longitude` (set both or neither).
Booking lookups return `meetingPoint`: the trip pickup point that matches the booking's
`pickupPoint` (`"name • time"` or the name) or its package pickup location, or `null`.
The browser builds the Google Calendar link and the `.ics` file (an all-day event for
the batch dates, with the meeting point and its coordinates when set); the server does
not generate them.

`PUT /api/public/bookings/{reference}/emergency-contacts?email=...|token=...` takes
`{ "contacts": [{ "travelerId", "name" (2–150), "phone" (7–32; digits, spaces, + - ( )) }] }`
with 1–20 entries and each traveller at most once. It uses the same ownership check as
the booking lookup and returns the updated booking.

- `404` when the booking, email/token or a traveller does not match.
- `409` unless the booking is `CONFIRMED` and the batch starts after today.
- `429` after `BOOKING_UPDATE_RATE_LIMIT_MAX_ATTEMPTS` (10) requests per client per
  `BOOKING_UPDATE_RATE_LIMIT_WINDOW_SECONDS` (600).
- Contact details are never written to logs.

### Trek readiness check

`/api/public/settings` returns `readinessCheck`, the "Check Your Trek Readiness" quiz on
the trek page. It falls back to defaults when unset or invalid:

- `enabled` (on by default);
- labels: `heading`, `intro`, `submitLabel`, `retakeLabel`, `readyTitle`,
  `borderlineTitle`, `notReadyTitle`;
- `questions` (1–8): `{ question, options }`, with 2–5 options as `{ label, weight }`
  and `weight` from 0 to 10 (higher means better prepared). At least one answer must
  have a weight above 0;
- `advice` (1–8): `{ difficulty, readyMinPercent, borderlineMinPercent, readyMessage,
  borderlineMessage, notReadyMessage }`. Exactly one entry has `difficulty: null`; it
  applies to trips with no matching entry. Difficulties are unique, ignoring case, and
  `borderlineMinPercent` cannot exceed `readyMinPercent`.

The browser scores the quiz and sends nothing to the server. The score is the sum of
the chosen weights as a percentage of the best possible total. The advice entry
matching the trip's difficulty (ignoring case), or else the default entry, decides the
result: ready at or above `readyMinPercent`, borderline at or above
`borderlineMinPercent`, otherwise not ready.

Admins edit it as `readinessCheck` in `PUT /api/admin/settings`. Sending `null` keeps
the defaults.

### Visual altitude landmark scale

`/api/public/settings` returns `altitudeScale`:

- `enabled` (on by default);
- `heading` (1–60) and `subtitle` (up to 200);
- `landmarks` (2–8): `{ "name" (1–60, unique ignoring case), "altitudeM" (0–9000) }`,
  automatically sorted ascending by `altitudeM`.

Admins edit it as `altitudeScale` in `PUT /api/admin/settings`. Sending `null` keeps the
defaults.

### Trek community Q&A ("Ask an Expedition Leader")

| Method | Path | Auth | Success | Response | Notes |
| --- | --- | --- | --- | --- | --- |
| GET | `/api/public/trips/{slug}/questions` | None | 200 / 404 | `TripQuestionPublicSchema[]` | Only approved, published, answered entries; private email never exposed |
| POST | `/api/public/trips/{slug}/questions` | None | 202 / 404 / 422 / 429 | `TripQuestionSubmitResponse` | Rate limited per IP; moderated before publication |
| GET | `/api/admin/questions` | Bearer: `content_manager` or `operations_manager` | 200 | `AdminTripQuestionResponse[]` | Optional `status` (`PENDING`, `APPROVED`, `REJECTED`) and `tripId` query filters |
| PATCH | `/api/admin/questions/{questionId}` | Bearer: `content_manager` or `operations_manager` | 200 / 404 / 409 | `AdminTripQuestionResponse` | Reply (`answerText`), change `status`, toggle `isPublished`; audited |
| DELETE | `/api/admin/questions/{questionId}` | Bearer: `content_manager` or `operations_manager` | 204 / 404 | — | Audited |

`POST /api/public/trips/{slug}/questions` takes `{ "askerName" (2–120), "askerEmail"? ,
"questionText" (8–600), "website"? }`.

- `website` is a hidden honeypot field; non-empty values return the same `202` acknowledgement
  without persisting.
- Rate limit: `QUESTION_SUBMIT_RATE_LIMIT_MAX_ATTEMPTS` (default 5) per
  `QUESTION_SUBMIT_RATE_LIMIT_WINDOW_SECONDS` (default 3600).
- `PATCH /api/admin/questions/{questionId}` returns `409 conflict` if setting `status: "APPROVED"`
  or `isPublished: true` without an `answerText`.

### "Bring Your Squad" auto-referral codes

`/api/public/settings` and `PUT /api/admin/settings` expose:

- `enableSquadReferrals` (boolean, default `true`): enables personal squad referral code
  generation on booking confirmation and discount redemption at checkout.
- `referralDiscountInr` (integer 0–50000, default `250`): flat INR discount per booking
  when a valid `SQUAD-XXXXXX` code is applied.

When `enableSquadReferrals` is enabled and a booking transitions to `CONFIRMED`, it receives
a unique `squadReferralCode` (e.g. `SQUAD-XXXXXX`), returned on `BookingReservationResponse`.
Friends can send `referralCode` (or enter `SQUAD-...` in `promoCode`) on
`POST /api/public/pricing/quote` and `POST /api/public/bookings`:

- Self-referral using the same `leadEmail` is rejected.
- `PriceQuoteResponse` includes `referralCode`, `referralDiscountInr`, and `referralError`.
- `BookingReservationResponse` includes `squadReferralCode`, `referralCodeUsed`, and
  `referralDiscountInr`.
- Referral discount is subtracted after group and promo discounts and cannot reduce the
  discounted fare below ₹1.

### Offline / WhatsApp manual bookings, check-in, exports & WhatsApp templates

| Method | Path | Auth | Success | Response | Notes |
| --- | --- | --- | --- | --- | --- |
| POST | `/api/admin/bookings/offline` | Bearer: `operations_manager`, `trek_leader` | 201 / 403 / 409 / 422 | `AdminBookingSummaryResponse` | Uses `SELECT ... FOR UPDATE` on batch; rejects overbook unless `allowOverbook: true` (requires `can_manage_batches` / ops; raises `totalSeats` and audits `batch.capacity_raised`) |
| POST | `/api/admin/bookings/{bookingId}/record-payment` | Bearer: `operations_manager`, `finance_manager` | 200 / 404 / 409 | `AdminBookingSummaryResponse` | Partial or full offline balance collection (`CASH`, `UPI_DIRECT`, `BANK_TRANSFER`, `UPI`); 404 for out-of-scope `trek_leader` |
| PATCH | `/api/admin/bookings/{bookingId}/check-in` | Bearer: `operations_manager`, `trek_leader` (own batches, else 404) | 200 / 404 / 409 | `AdminBookingSummaryResponse` | Body `{ "checkedIn": true \| false, "travelerId"?: uuid }`. With `travelerId` only that traveller changes and the booking is checked in once every seat has a checked-in traveller; without it booking and all travellers update together |
| PATCH | `/api/admin/bookings/{bookingId}/forest-permit` | Bearer: `operations_manager`, `trek_leader` (own batches, else 404) | 200 / 404 | `AdminBookingSummaryResponse` | Body `{ "forestPermitTaken": true \| false, "travelerId"?: uuid }`. With `travelerId` only that traveller changes and the booking flag becomes true when every traveller has a permit; without it the booking and all travellers change together. Audited as `booking.forest_permit_updated` |
| GET | `/api/admin/bookings/export.xlsx` | Bearer: `operations_manager`, `finance_manager` | 200 | `.xlsx` workbook | Filters: `batchId`, `status` (supports `DROPPED`), `source` (`ALL`\|`WEBSITE`\|`OFFLINE`), `search`; max 1,000 rows; formula-sanitized |
| GET | `/api/admin/bookings/export.pdf` | Bearer: `operations_manager`, `finance_manager`, `trek_leader` (requires `batchId` for own batch; else 422 / 404) | 200 / 404 / 422 | `application/pdf` | Print-ready A4 Trip Leader Field Manifest with emergency contacts, gear, and balance alerts |

- Offline bookings (`bookingSource != "WEBSITE"`) are excluded from automatic reservation hold expiry and receive a random `passAccessToken` so `?token=...` pass links work without exposing unauthenticated PII.
- `GET /api/system/telemetry` also returns `collectedRevenueInr` (sum of `CAPTURED` payments) and `pendingBalanceDueInr` (sum of `balanceDueInr` on `CONFIRMED`/`COMPLETED` bookings).
- `/api/public/settings` and `PUT /api/admin/settings` expose `whatsappTemplates` (`bookingConfirmed`, `balanceReminder`, `pickupDetails`, `certificateReady`).

### Hero carousel, motion preset and carousel layouts

Stored on `site_settings` and saved with `PUT /api/admin/settings` (content managers and super admins).

| Field | Values | Default |
| --- | --- | --- |
| `animationPreset` | `NONE`, `SUBTLE`, `CINEMATIC` | `CINEMATIC` |
| `heroSlides` | up to 8 slides, in display order | `[]` |
| `heroAutoplayMs` | `0` (off) or `2000`–`20000` | `5000` |
| `storiesLayout` | `CAROUSEL`, `GRID` (traveller stories) | `CAROUSEL` |
| `galleryLayout` | `CAROUSEL`, `GRID` (social gallery) | `CAROUSEL` |

A slide is `{ id, imageUrl, imageAlt, badgeText, headline, subheadline, primaryCtaLabel,
primaryCtaHref, secondaryCtaLabel, secondaryCtaHref }`. `id` is letters, digits, `-` or `_`
and unique; `imageUrl` and the CTA links pass the same allow-list as the single hero (no
`javascript:` and similar); each CTA needs both a label and a link, or neither. Invalid input
returns `422`.

`GET /api/public/settings` adds `animationPreset`, `storiesLayout` and `galleryLayout`.
`GET /api/public/landing` adds `heroSlides` and `heroAutoplayMs`. Batch cards also carry the trip's `maxAltitudeM`. With no slides saved,
`heroSlides` holds one slide built from the single hero fields. `heroAutoplayMs` is `0`
whenever there is only one slide. A stored slide that no longer validates is skipped.

### Seasonal trip availability

Trips carry `availabilityStatus` (`ACTIVE` default, `SEASONALLY_CLOSED`, `HIDDEN`), an optional
`reopensLabel` (up to 80 chars, e.g. "Reopens October 2027") and `seasonalNotice` (up to 500).
They are set on `POST /api/admin/trips` and `PATCH /api/admin/trips/{id}` (a one-field PATCH is
the quick status toggle; blank text clears).

| Status | Public lists, search, sitemap, brochure | Trip page | New reservations, quotes, waitlist |
| --- | --- | --- | --- |
| `ACTIVE` | listed | shown with batches | allowed |
| `SEASONALLY_CLOSED` | listed, `upcomingBatchesCount: 0` | shown, `batches: []` | `409`, message includes `reopensLabel` |
| `HIDDEN` | removed | `404` | `404` |

Existing booking passes, payments and certificates keep working for hidden or closed trips.
Public trip summaries and details include `availabilityStatus`, `reopensLabel` and
`seasonalNotice`.

### Enquiry leads, lead popup and Google Sheets sync

`POST /api/public/leads` (`202 {"received": true}`; rate-limited per IP,
`LEAD_SUBMIT_RATE_LIMIT_*`):

```json
{ "fullName": "Anu Thomas", "phone": "98450 12345", "interestedTripSlug": "kedarkantha",
  "preferredMonth": 1, "groupSize": "4-6", "sourceChannel": "ENQUIRE_LINK",
  "campaignSource": "instagram", "sourcePage": "/enquire?source=instagram" }
```

- `sourceChannel`: `WEBSITE_POPUP` (default), `ENQUIRE_LINK`, `SEASON_NOTIFY`. `campaignSource`
  (`instagram`, `whatsapp`, `meta_ad`) overrides it to `INSTAGRAM` / `WHATSAPP` / `META_AD`.
- `phone` is normalised to E.164 (Indian mobiles may omit `+91`; other countries need `+`).
  Invalid numbers and obvious junk (`9999999999`, `1234567890`, two-digit patterns) get `422`.
- `groupSize`: `1`, `2-3`, `4-6`, `7+`; `preferredMonth`: 1–12. An unknown trip slug is dropped.
- The same phone within 24 hours updates the earlier lead (fills blanks, score only rises)
  instead of creating a new one.
- Score: trek +2, month +1, group size 0–3, `/enquire` or social channel +1. `HOT` at 5+,
  `WARM` at 2+, else `LOW`.

`POST /api/webhooks/social-leads`: the same body with `sourceChannel` `INSTAGRAM`, `WHATSAPP`
or `META_AD`, for ManyChat / Meta DM bots. Requires header `X-Webhook-Secret` equal to the
admin-set `socialWebhookSecret` (`401` otherwise, including when no secret is set).

Admin (operations manager or super admin):

- `GET /api/admin/leads?score=HOT|WARM|LOW&status=NEW|CONTACTED|CONVERTED|CLOSED&search=`
- `PATCH /api/admin/leads/{id}` with `{ "status"?, "agentNotes"? }`
- `GET /api/admin/leads/export.xlsx` (same filters; formula-looking text is escaped)

When an online reservation or an offline booking is created, `NEW` / `CONTACTED` leads with
the same phone become `CONVERTED`.

Site settings (`PUT /api/admin/settings`):

| Field | Notes | Default |
| --- | --- | --- |
| `leadPopupEnabled` | | `true` |
| `leadPopupDelaySeconds` | 0–120 | `6` |
| `leadPopupBadge`, `leadPopupTitle`, `leadPopupSubtitle`, `leadPopupCtaLabel` | popup copy | seeded text |
| `enquiryPage` | `/enquire` copy: `heading`, `subtitle`, `submitLabel`, `successHeading`, `successMessage`, `brochureCtaLabel`, `whatsappCtaLabel`, `whatsappMessage` (`{name}`, `{trip}`) | defaults |
| `socialWebhookSecret` | write-only, 24+ chars; omit/null keeps, `""` clears; responses show `socialWebhookSecretSet` | unset |
| `enableGoogleSheetsSync` | needs a URL | `false` |
| `googleSheetsWebhookUrl` | must be `https://script.google.com/macros/s/.../exec` | unset |

The popup fields and `enquiryPage` are public; the secret, the Sheets URL and the sync switch
are admin-only. With sync on, each new lead (not dedupe updates) is POSTed as JSON to the
Apps Script URL in a background task (8 s timeout, redirects not followed); a `2xx` or Apps
Script's `302` sets `googleSheetSyncedAt`.

`sectionCopy` (public and admin; null keeps defaults) holds `storiesHeading`, `shareStoryLabel`,
`questionsHeading`, `questionsSubtitle` (`{trip}` is replaced with the trek title) and
`allTripsLabel` (the first category pill on the homepage).

### Carousel photo upload

`POST /api/admin/uploads/carousel-image` (multipart field `file`; content manager, operations
manager or super admin) → `201 { url, width, height, sizeBytes }`.

- JPEG, PNG, WebP or AVIF up to 10 MB (`S3_MAX_UPLOAD_BYTES`); the bytes must match the
  declared type (`415` otherwise, `413` when too large or over 40 megapixels).
- The EXIF orientation is applied, all metadata (GPS, camera) is dropped, images wider than
  1920 px are scaled down, and the result is stored as WebP under `public/carousel/`.
- Stored in `S3_PUBLIC_BUCKET` (URL via `S3_PUBLIC_CDN_BASE_URL` when set). In local
  development without a bucket, files go to `LOCAL_MEDIA_DIR` and are served at `/media/...`;
  social gallery and slide image fields accept those `/media/` paths.

### Payment changes in this release

- A booking takes one discount code: sending both `promoCode` and `referralCode` returns `422`
  `discount_codes_conflict` (a `SQUAD-` code typed into `promoCode` still counts as a referral).
- `POST /api/public/payments/order|verify` and the gear add-on `order|verify` routes are
  rate-limited per IP (`PAYMENT_RATE_LIMIT_*`, `429` with `Retry-After`).
- `POST /api/admin/bookings/{id}/refund` accepts `paymentId` to refund a captured gear
  (`ADDONS`) payment in any booking status; it never changes the booking status or seats.
  Refundable amounts are tracked per payment.

### Share Your Story (customer review submissions)

`POST /api/public/reviews/submit` takes `{ "authorName" (2–120), "tripTitle"? (≤200),
"rating" (1–5), "comment" (20–1000), "email"? , "website"? }`.

- Submissions are saved as reviews with `source: "CUSTOMER"`, `isActive: false` and
  `isVerified: false`. They are not public until approved.
- `email` is optional and private. It is shown only to admins (`contactEmail`) so they can
  check the author travelled with Raw Escape.
- `website` is a honeypot that the real form leaves empty. A filled value returns the same
  `202` response, but nothing is saved.
- Rate limit: `REVIEW_SUBMIT_RATE_LIMIT_MAX_ATTEMPTS` (default 3) per
  `REVIEW_SUBMIT_RATE_LIMIT_WINDOW_SECONDS` (default 3600). Honeypot hits count too.

Moderation (`content_manager`):

- Admin review responses include `source`, `approvedAt` and `contactEmail`.
- A customer story is **pending approval** while `approvedAt` is `null`. List only those
  with `GET /api/admin/reviews?pending=true`.
- The first `PATCH` that leaves a customer story active approves it: it sets `approvedAt`
  and is audited as `review.approved`. Hiding it later does not make it pending again.
- Reject a story by deleting it.

### FAQs and the beginner guide

FAQs are created with `{ "question" (3–300), "answer" (1–3000), "category"? (1–60, default
"General"), "sortOrder"?, "isActive"? }`. Text is trimmed, `PATCH` rejects explicit
`null`, and every change is audited (`faq.created`, `faq.updated`, `faq.deleted`).

`beginnerGuide` in `PUT /api/admin/settings` configures the landing page's "New to
trekking?" guide: `{ "heading" (1–160), "subtitle"? (≤300), "steps": [{ "title" (1–80),
"description" (1–300) }] }` with 1–3 steps. Send `null` (or omit it) to hide the guide. Its
position and visibility come from the `beginner_guide` entry in `sectionsConfig`.

### Promo codes and group discounts

Promo codes are created with these fields:

| Field | Rule |
| --- | --- |
| `code` | 3–32 letters, digits, `-` or `_`; stored upper-case; unique; cannot be changed later |
| `description` | Optional internal note, at most 200 characters; never public |
| `discountType` | `PERCENT` or `FLAT` |
| `discountValue` | Percent 1–90, or whole rupees |
| `maxDiscountInr` | Optional cap, `PERCENT` only |
| `minSeats` | 1–20, default 1 |
| `minSubtotalInr` | Optional minimum subtotal |
| `startsAt`, `endsAt` | Optional ISO timestamps; values without an offset are treated as UTC. `endsAt` is exclusive and must be after `startsAt` |
| `maxUses`, `maxUsesPerEmail` | Optional limits |
| `isActive` | Default `true` |
| `tripIds` | Empty applies the code to every trip |

Behaviour:

- Responses include `uses`, counted as described under "Discounts and the price breakdown".
- `PATCH` checks the merged values. A combination that breaks the rules, such as `FLAT` with a `maxDiscountInr`, returns `409`.
- Codes that have been applied to any booking cannot be deleted (`409`). Set `isActive: false` instead.
- Every change is written to the audit log.

Trips accept `groupDiscountMinSeats` (2–20) and `groupDiscountPercent` (1–50):

- Set both or neither. One without the other returns `422` on create and `409` on `PATCH`.
- Send both as `null` to remove the discount.
- `TripDetailSchema` exposes both fields publicly.

Admin booking summaries include `subtotalInr`, `groupDiscountInr`, `promoCode`,
`promoDiscountInr`, `paymentOption`, `upfrontAmountInr`, `balanceDueInr` and
`balancePaidAt`.

### Recording an advance booking's balance

`POST /api/admin/bookings/{bookingId}/balance-payment` takes the body
`{ "method": "CASH" | "UPI" | "BANK_TRANSFER", "amountInr", "reference"?, "note"? }`.

- The booking must be `CONFIRMED` and have a balance due. `amountInr` must equal the
  whole balance; partial collections are not tracked. Otherwise the API returns `409`.
- The collection is stored as its own captured `Payment` row with provider
  `offline_<method>`. Finance totals therefore still come from payment records.
- The API sets `balanceDueInr` to 0, stamps `balancePaidAt`, and writes the
  `booking.balance_recorded` audit entry (including `reference` and `note`).
- Razorpay refunds cover only online payments. Any payment can be returned by cash, UPI or
  bank transfer with `offline-refund`.

Batches accept `advanceAmountInr` (send `null` to stop offering a deposit). On create, a
deposit that is not below `priceInr` returns `422`. On `PATCH`, the merged values are
checked and a violation returns `409`.

### Trek completion certificates

| Method | Path | Auth | Success | Response | Notes |
| --- | --- | --- | --- | --- | --- |
| GET | `/api/public/bookings/{reference}/certificate.pdf?token=` or `?email=` | Booking holder | 200 / 404 / 409 / 429 | `application/pdf` | One landscape A4 page per traveller. `409` until the booking is `COMPLETED`. Shares the brochure render rate limit. `Cache-Control: private, no-store` |
| GET | `/api/public/certificates/{code}` | None | 200 / 404 / 429 | `CertificateVerificationResponse` | Case-insensitive; dashes optional. Rate limited per IP |

How certificates are issued:

- An operations admin sends `PATCH /api/admin/bookings/{id}/status` with
  `{ "status": "COMPLETED", "reason" }`. Only `CONFIRMED` bookings whose batch `endDate`
  is today or earlier can be completed; otherwise the API returns `409`. `COMPLETED` is
  terminal.
- Completion creates one `trek_certificates` row per traveller, or one for the lead
  traveller when no participants were entered. Each row snapshots the name, trip title,
  batch code, dates, duration and the trip's `maxAltitudeM`, so later catalog edits do not
  change issued certificates.
- Codes look like `ABCD-EFGH-JKMN`: 12 characters from an unambiguous 32-letter alphabet
  (about 60 bits), generated with `secrets`.
- Each certificate carries a QR code and link to `{PUBLIC_SITE_URL}/verify-certificate/{code}`.
- Verification returns only `code`, `travelerName`, `tripTitle`, `batchCode`, `startDate`,
  `endDate`, `durationLabel`, `maxAltitudeM` and `issuedAt`. It never returns contact or
  booking details.

Rate limit: `CERTIFICATE_VERIFY_RATE_LIMIT_MAX_ATTEMPTS` (default 30) per
`CERTIFICATE_VERIFY_RATE_LIMIT_WINDOW_SECONDS` (default 60).

Trips accept an optional `maxAltitudeM` (1–9000, `null` clears). `TripDetailSchema` exposes it.

### How to reach and cancellation policy

Trips accept two optional fields:

- `howToReach`: `{ "bus"?, "train"?, "air"?, "road"? }`, each up to 1000 characters.
  Blank notes are dropped. If every note is blank, or you send `null`, the field is cleared.
- `cancellationPolicy`: text up to 4000 characters. Blank or `null` clears it.

`TripDetailSchema` and `AdminTripResponse` expose both. Public responses always list all four
modes, with `null` for modes that have no note.

### Group discount label, reporting time and Malayalam summary

Trips accept three optional display fields; blank or `null` clears each:

- `groupDiscountLabel`: one line up to 80 characters, e.g. "Group Discount Available".
  It is a badge only and never changes prices; the automatic discount still comes from
  `groupDiscountMinSeats` / `groupDiscountPercent`.
- `reportingTimeLabel`: one line up to 200 characters, e.g. "6:30 AM at Prince Chowk,
  near Dehradun Railway Station". Printed above the pickup table on brochures.
- `malayalamSummary`: text up to 6000 characters; line breaks are kept. Used by the
  bilingual WhatsApp share on the trek page.

`TripSummarySchema` exposes `groupDiscountLabel`; `TripDetailSchema` and
`AdminTripResponse` expose all three.

### Trip packages

Trips accept `packages`, up to 8 price tiers (for example one per pickup city):

| Field | Rules |
| --- | --- |
| `id` | Optional on input; lowercase letters, digits and `-`, up to 40. Generated (`pkg-…`) when missing. Keep existing ids when editing so past bookings still match. Must be unique within the trip |
| `name` | Required, 1–80 characters |
| `pickupLocation` | Optional, up to 150 characters |
| `priceInr` | Required per-seat price, at least 1 |
| `originalPriceInr` | Optional reference price; must be greater than `priceInr` |
| `advanceAmountInr` | Optional per-seat deposit; must be less than `priceInr` |
| `notes` | Optional, up to 300 characters |

`PATCH` replaces the whole list; `null` or `[]` removes all packages. `TripDetailSchema` and
`AdminTripResponse` expose `packages`.

When a trip has packages, `POST /api/public/pricing/quote` and `POST /api/public/bookings`
require `packageId`:

- A missing or unknown `packageId`, or a `packageId` on a trip without packages, returns
  `422 invalid_package`. No seats are held.
- The package's `priceInr` replaces the batch price for the subtotal, the group discount
  and the promo checks (`minSubtotalInr`).
- The package's `advanceAmountInr` sets the deposit. A package without one falls back to
  the batch deposit.
- The quote returns `packageId` and `packageName`.
- The booking stores a snapshot (`packageId`, `packageName`, `packagePickupLocation`) that
  later package edits do not change. Booking and admin booking responses expose it.
- When the package has a `pickupLocation`, it becomes the booking's `pickupPoint`, and any
  `pickupPoint` sent in the request is ignored.
- An idempotent replay must use the same `packageId`, otherwise it returns `409`.

### Gear rate card and add-ons

Trips accept `gearItems`, up to 20 rows shaped
`{ "id"?, "name" (1–80), "rentPriceInr"?, "buyPriceInr"?, "notes"? (≤ 200) }`. Prices are
whole rupees per unit for the trip, at least 1, and each row needs at least one of them.
Ids work like package ids: generated as `gear-…` when missing, unique per trip, and kept on
edit. `PATCH` replaces the list; `null` or `[]` removes it. `TripDetailSchema` and
`AdminTripResponse` expose `gearItems`.

`POST /api/public/pricing/quote` and `POST /api/public/bookings` accept an optional
`gear` list of `{ "itemId", "mode": "RENT" | "BUY", "quantity": 1–20 }`. Each item may appear
once per mode.

- The server prices each line from the current rate card. Clients never send prices.
  An unknown item, or a mode the item has no price for, returns `422 invalid_gear` and no
  seats are held.
- Add-ons are not discounted. Group and promo discounts apply to the trip fare only.
- Payable total = discounted fare + add-ons. The quote returns `gearAddons` (itemized
  lines with `unitPriceInr` and `lineTotalInr`), `addonsTotalInr`, `fareTotalInr` and
  `totalInr` (the payable total).
- Add-ons are always charged with the first online payment. With `ADVANCE`,
  `advanceTotalInr` and the booking's `upfrontAmountInr` are deposit × seats + add-ons,
  and the balance is the rest of the fare. The payment order charges `upfrontAmountInr`.
- Bookings store `gearAddons` and `addonsTotalInr` as a snapshot. The database enforces
  `total = subtotal − discounts + addonsTotalInr`. Booking and admin booking responses
  expose both fields.
- An idempotent replay must request the same gear lines (in any order), otherwise it
  returns `409`.

### Adding gear after booking

Travellers can pay for extra gear once a booking is confirmed. Both endpoints need the
same ownership proof as the booking lookup (`?email=` or `?token=`). Anyone else gets `404`.

`POST /api/public/bookings/{publicReference}/addons/order` takes
`{ "items": [{ "itemId", "mode": "RENT" | "BUY", "quantity": 1–20 }] }` (1–20 lines, each
item at most once per mode) and returns `201` with a Razorpay order. The response has the
same fields as `/api/public/payments/order`, plus `addons` (the priced lines) and
`addonsTotalInr`.

- `409` when `postBookingAddons.enabled` is off, when the booking is not `CONFIRMED`, or
  when the batch starts today or earlier. `422 invalid_gear` when an item or mode is not on
  the trip's rate card.
- The server prices the lines from the current rate card. A retry with the same gear
  reuses the open order. Different gear opens a new order. Opening an order never changes
  the booking.
- Each order is a separate `Payment` with `purpose: "ADDONS"` that stores its priced lines.
  Booking payments have `purpose: "BOOKING"`.

`POST /api/public/bookings/{publicReference}/addons/verify` takes `{ razorpayOrderId,
razorpayPaymentId, razorpaySignature }`.

- An invalid signature returns `401`.
- The gear is added only when Razorpay reports the payment `captured` for the exact order
  and amount.
- The response has `paymentStatus`, `addonsApplied`, the booking's `gearAddons`,
  `addonsTotalInr` and `totalAmountInr`.
- The `payment.captured` webhook adds the gear in the same way. `payment.failed` marks only
  the gear payment `FAILED`; the booking is not touched.

Applying a capture happens once per order, with the booking row locked. Duplicate or
concurrent verify and webhook deliveries never add gear twice. In one transaction:

- the lines are merged into `gearAddons`; a line with the same item, mode and unit price
  has its quantity combined;
- `addonsTotalInr`, `totalAmountInr` and `upfrontAmountInr` all rise by the order total;
- `balanceDueInr` is unchanged.

A capture that arrives after the booking stopped being `CONFIRMED` or `COMPLETED` is
recorded with a `failure_reason` asking for a refund, and the gear is not added. Gear
orders cannot be verified through `/api/public/payments/verify`. Admin refunds still refund
the booking's own payment; refunding a gear payment is not automated yet.

Site settings carry `postBookingAddons`. It is off by default; when it falls back to
defaults it is off too. Fields:

- `enabled`;
- `heading` (up to 60 characters);
- `description` (up to 300 characters);
- `payLabel` (up to 40 characters);
- `successMessage` (up to 160 characters).

Admins edit them in `PUT /api/admin/settings`.

### Packing lists

Trips accept `packingList`, a list of up to 12 groups shaped
`{ "category": string (1–60), "items": string[] (1–40 items, each ≤ 120) }`. Text is
trimmed and blank items are dropped. `TripDetailSchema` and booking responses
(`BookingReservationResponse.packingList`) expose the list, which feeds the traveller's
readiness checklist on `/booking/:bookingId`. Magazine brochures print it as "Packing
Checklist" only when the trip's `brochureSections.packingList` is `true` (default `false`) or
the request sends `showPackingList: true`; classic templates call it "What to Pack".

**Flat lists (backward compatible).** Older lists were plain strings. Plain strings in
stored data or in admin input are gathered into one leading `"Essentials"` group, merged
into an existing group of that name. Responses always use the grouped shape, so the trip
page, booking checklist and brochure all show categories.

### Reference (strikethrough) prices

Trips and batches accept an optional `originalPriceInr`. It is a genuine earlier or
regular price, shown struck through next to the active price (`basePriceInr` for trips,
`priceInr` for batches). Rules:

- On create, `originalPriceInr` must be greater than the active price. Otherwise the API returns `422 validation_error`.
- On `PATCH`, the merged values are checked. Raising the active price to or above the stored reference returns `409 conflict`. Send both fields together, or clear the reference first.
- Send `"originalPriceInr": null` in a `PATCH` to clear it.
- The database enforces the same rule with a check constraint.
- Public schemas (`TripSummarySchema`, `TripDetailSchema`, `BatchAvailabilitySchema`) expose `originalPriceInr` and `originalPriceFormatted`. `TripBatchCardSchema` exposes `originalPriceFormatted` only.
- Public fields are `null` unless the reference exceeds the active price.
- Payment amounts always use the active batch `priceInr`.

Status changes are validated against the booking state machine in
`app/services/booking.py`; an invalid transition returns `409 conflict`. Admin writes are
recorded in the audit log.

## Admin media uploads

| Method | Path | Auth | Success | Response |
| --- | --- | --- | --- | --- |
| POST | `/api/admin/upload-url` | Bearer; role depends on `category` | 200 | `PresignedUploadResponse` |

Request: `{ "category", "filename", "contentType", "fileSize" }`. The server generates the
object key; clients cannot choose it. Allowed content types are JPEG, PNG, WebP, and PDF,
subject to the category.

| Category | Visibility | Roles |
| --- | --- | --- |
| `site_logo`, `hero_banner`, `trip_cover`, `trip_gallery`, `social_moment` | public | `content_manager`, `operations_manager` |
| `customer_document` | private | `operations_manager` |
| `expense_receipt`, `invoice` | private | `finance_manager` |

`publicUrl` is returned only for public categories. The upload URL expires after
`S3_PRESIGNED_EXPIRE_SECONDS` (default 300).

## Trip brochures (PDF)

| Method | Path | Auth | Success | Response |
| --- | --- | --- | --- | --- |
| GET | `/api/public/trips/{slug}/brochure.pdf?template=` | None; rate limited per IP | 200 / 404 / 429 | `application/pdf` |
| POST | `/api/admin/trips/{tripId}/brochure.pdf` | `content_manager`, `operations_manager`; rate limited per admin | 200 / 404 / 422 / 429 | `application/pdf` |
| POST | `/api/admin/trips/{slug}/custom-brochure.pdf` | `content_manager`, `operations_manager`; rate limited per admin | 200 / 404 / 422 / 429 | `application/pdf` |
| POST | `/api/admin/trips/{tripId}/brochure/preview` | `content_manager`, `operations_manager` | 200 / 404 / 422 | `text/html` |

`template` is optional. Without it the trip's saved `brochureTheme` is used. Accepted
values:

- Magazine themes: `emerald_expedition`, `desert_royal`, `alpine_snow`, `coastal_monsoon`,
  `himalayan_sunrise`, `misty_highlands`, `nomad_journal`.
- Classic templates: `editorial_heritage`, `alpine_minimal`, `midnight_expedition`. These
  ignore the cover layout, cover tagline/route overrides and the watermark.

Every template key matches a saved `brochureTheme` value in uppercase, for example
`nomad_journal` ↔ `NOMAD_JOURNAL`.

`custom-brochure.pdf` is the same as the id-based admin PDF, addressed by slug, for
personalised client quotes. It works for draft and hidden trips. Responses are
`Cache-Control: no-store`.

**Saved brochure settings (trip).** `POST`/`PATCH /api/admin/trips` accept and return:

| Field | Rule |
| --- | --- |
| `brochureTheme` | Any of the ten templates in uppercase; `EMERALD_EXPEDITION` is the default. `null` in a `PATCH` keeps the current value |
| `brochureCoverLayout` | `EDITORIAL_COLLAGE` (default: cover photo with a duration and route banner and up to four gallery thumbnails) or `FULL_BLEED` (single photo with the route and a Book Now pill). Both use the Raw Escape poster style: script "Explore" over the destination (`region`, else `title`), phones at the top, email and website at the foot. `null` keeps the current value |
| `routeLabel`, `brochureTagline` | At most 200 characters each; whitespace collapsed; blank clears. The tagline falls back to `shortDescription` |
| `tripHighlights` | Up to 6 `{ icon, label (≤40), value (≤60) }`. `icon` is one of `mountain`, `users`, `calendar`, `bed`, `clock`, `route`, `sun`, `snowflake`, `compass`, `tent`, `camera`, `utensils` |
| `hotelDetails` | Up to 12 `{ city (≤80), nights (0–30), propertyName (≤120), roomBasis (≤80) }` |
| `brochureSections` | `{ highlights, itinerary, hotels, inclusionsExclusions, packingList, pricingAndQr, termsAndCancellation }` booleans. Missing keys take the defaults (all `true` except `packingList`). `null` restores the defaults |

Itinerary days also accept optional `stay` (≤80) and `meals` (any of `Breakfast`, `Lunch`,
`Snacks`, `Dinner`). These print as badges on the brochure's itinerary timeline.

Magazine inner pages follow the same poster style as the cover. Each page has a flight-path
doodle and the logo at the top and a contact bar with the email, page number and website
at the foot. Sections open with a masthead (for example "Travel" in a solid block beside
a script "Itinerary"). Photos come from the trip gallery:

- the itinerary has a framed photo rail and closes with a landscape band (the last gallery
  photo);
- inclusions sit beside up to three tilted polaroids (the first gallery photos);
- the terms page has a tall framed photo (the cover).

Without photos these elements are left out.

**Brochure branding (site settings).** These fields are part of `PUT /api/admin/settings`,
which replaces the whole settings record, so clients must send them back on every save:

| Field | Rule |
| --- | --- |
| `brochureTermsAndConditions` | Up to 30 lines, each ≤400 characters; blanks and repeats dropped |
| `brochureCancellationPolicy` | `{ intro (≤600), items (≤20 lines) }` or `null`. A trip's own `cancellationPolicy` replaces it on that trip's brochure |
| `brochurePhones` | Up to 4 numbers. Falls back to `contactPhone` |
| `brochureEmail` | Falls back to `contactEmail` |
| `brochureWebsite` | `https://` link. Falls back to `PUBLIC_SITE_URL` |
| `brochureWatermarkOpacity` | 0–0.3, default 0.06. The watermark is the logo, or the site title when no logo is set |
| `featuredBrochureTemplate` | Any uppercase theme, default `EMERALD_EXPEDITION`. Marked as the recommended edition in the public and admin template pickers. Also returned by `GET /api/public/settings` |
| `featuredBrochureBadgeLabel` | 1–40 characters, default `Top Pick`; whitespace collapsed. Also public |

**Public brochure.** Only published, non-hidden trips are available; any other slug returns `404`.
The brochure is built from live data:

- Trip content, the reference price, and upcoming published batches with seat availability.
- Site contact details, trust badges, and up to 3 active reviews. Reviews for the same trip come first.
- A QR code linking to `{PUBLIC_SITE_URL}/destinations/{slug}`.

Responses are `Content-Disposition: attachment` and `Cache-Control: public, max-age=300`.

**Admin studio.** The admin endpoints work for draft trips too. Both take the same JSON body
of quote overrides. Every field is optional, and nothing is saved.

| Field | Rule |
| --- | --- |
| `template` | As above; `null` uses the trip's saved theme |
| `coverLayout` | `FULL_BLEED` or `EDITORIAL_COLLAGE`; `null` uses the trip's saved layout |
| `quoteValidUntil` | `YYYY-MM-DD`; printed as "Valid until" on the quotation |
| `coverTagline`, `routeLabel` | At most 200 characters; replace the trip's tagline and route on this render only |
| `showWatermark` | Default `true`; `false` drops the logo watermark |
| `watermarkOpacity` | 0–0.3; overrides `brochureWatermarkOpacity` for this render (0 hides it) |
| `accentColorHex` | `#RRGGBB`; defaults to the template's accent |
| `coverImageUrl` | `https://` only, at most 500 characters; defaults to the trip cover |
| `preparedFor` | At most 120 characters; shown on the cover and in the file name |
| `customPriceInr` | 0–10,000,000 whole rupees; replaces the trip and batch prices |
| `customOriginalPriceInr` | Requires `customPriceInr`, and must be greater than it |
| `customBatchDates` | Up to 12 `{ "startDate", "endDate", "label"? }`; replaces live batches |
| `groupSize` | 1–500; adds a quote table with the group total |
| `customNote` | At most 1500 characters; blank lines start new paragraphs |
| `showHighlights`, `showItinerary`, `showHotels`, `showInclusions`, `showPackingList`, `showPricing`, `showTerms`, `showBookingQr` | Booleans; `null` (default) uses the trip's saved `brochureSections` |
| `showPickupPoints`, `showBatches`, `showReviews`, `showTrustBadges` | Booleans, default `true` |

The preview returns the same document as the PDF, with these differences:

- Fonts are inlined as `data:` URIs.
- The original `https` image URLs are kept, and the server does not fetch them.
- Responses carry a restrictive `Content-Security-Policy` that includes `sandbox`.

Render the preview in a sandboxed `<iframe srcdoc>`.

**Image safety.** The PDF renderer never loads URLs itself. Cover, logo, and gallery
images are fetched first, and only when all of these hold:

- The URL is `https` on port 443.
- Every DNS answer is a public address. The connection is pinned to the checked IP.
- The response is a 200, no redirects are followed, and the type is JPEG, PNG, WebP, GIF, or SVG.
- The image is at most 8 MB and arrives within 5 seconds.

Images that fail any check are left out of the PDF. Relative image paths (`/media/...`)
resolve against `PUBLIC_SITE_URL` only when that URL is `https`.

Limits are set by `BROCHURE_RATE_LIMIT_MAX_ATTEMPTS` (default 10) per
`BROCHURE_RATE_LIMIT_WINDOW_SECONDS` (default 60). `BROCHURE_MAX_CONCURRENT_RENDERS`
(default 2) caps simultaneous renders per process. Identical documents are served from a
32-entry in-memory PDF cache.

## Booking productivity, tasks, notifications & receipts

### Booking actions

| Method | Path | Role | Success | Response | Notes |
| --- | --- | --- | --- | --- | --- |
| POST | `/api/admin/bookings/{bookingId}/transfer` | `operations_manager` | 200 / 404 / 409 | `AdminBookingSummaryResponse` | Body `{ "targetBatchId", "reason" (3–200) }`. Same trip, `CONFIRMED` booking, `OPEN` non-departed target with enough seats. Locks booking then both batches ordered by id. Clears check-in, no-show, and forest permits. Money untouched. Notifies old/new coordinators and triggers waitlist notifications for the old batch |
| PATCH | `/api/admin/bookings/{bookingId}/no-show` | `operations_manager`, `trek_leader` (scoped) | 200 / 404 / 409 | `AdminBookingSummaryResponse` | Body `{ "travelerId", "noShow" }`. Allowed from batch `startDate` onward. Checked-in travellers cannot be marked no-show (`409`); checking in clears `noShowAt` |
| POST | `/api/admin/bookings/{bookingId}/offline-refund` | `finance_manager` (or `can_issue_refunds`) | 200 / 404 / 409 / 422 | `OfflineRefundResponse` | Required `Idempotency-Key` header (8–64 chars). Body `{ "amountInr", "method": "CASH"\|"UPI"\|"BANK_TRANSFER", "reference"?, "reason", "paymentId"?, "keepSeats"?, "cancellationId"? }`. Works for money first paid online or offline: allocates across captured trip payments, offline ones first, then oldest first; `paymentId` limits it to one payment (gear included, which leaves the booking unchanged). It writes `PROCESSED` `Refund` rows, updates booking status (`PARTIALLY_REFUNDED` / `REFUNDED`), and releases seats once on full refund |
| POST | `/api/admin/bookings/bulk` | `operations_manager`, `trek_leader` (scoped) | 200 / 422 | `BookingBulkActionResponse` | Body `{ "action": "check_in"\|"permit_taken"\|"permit_pending", "bookingIds" (1–100 unique) }`. Returns per-id `{ id, ok, error }` |
| GET | `/api/admin/bookings/{bookingId}/notes` | `operations_manager`, `finance_manager`, `trek_leader` (scoped) | 200 / 404 | `BookingNoteResponse[]` | Append-only internal notes newest first |
| POST | `/api/admin/bookings/{bookingId}/notes` | `operations_manager`, `finance_manager`, `trek_leader` (scoped) | 201 / 404 / 422 | `BookingNoteResponse` | Body `{ "body" (1–1000) }`. Audited without note text |
| GET | `/api/admin/bookings/{bookingId}/timeline` | `operations_manager`, `finance_manager`, `trek_leader` (scoped) | 200 / 404 | `BookingTimelineEntry[]` | Merged newest first from status history, captured payments, refunds (amounts hidden for trek leaders), notes, and audit actions (no payloads) |
| GET | `/api/admin/bookings/{bookingId}/payments` | `operations_manager`, `finance_manager`, `trek_leader` (scoped) | 200 / 404 | `BookingPaymentsResponse` | Captured payments, refunds (amounts null for trek leaders) and `offlineRefundablePaise`, the most the offline refund endpoint will accept |
| GET | `/api/admin/bookings/{bookingId}/receipt.pdf` | `operations_manager`, `finance_manager` | 200 / 404 | `application/pdf` | Unnumbered "Payment statement" built only from `CAPTURED` payments and `PROCESSED` refunds. `Cache-Control: private, no-store` |

### Repeat batches

| Method | Path | Role | Success | Response | Notes |
| --- | --- | --- | --- | --- | --- |
| POST | `/api/admin/batches/repeat` | `operations_manager` (or `can_manage_batches`) | 201 / 404 / 409 / 422 | `AdminBatchResponse[]` | Body `{ "sourceBatchId", "startDates" (1–26 unique future dates), "codePrefix" (2–40) }`. Clones trip, price, reference price, advance, seats, badges, and duration with codes `{prefix}-YYYYMMDD`; all-or-nothing (`409` if any code exists) |

### Expense receipts

- `POST /api/admin/finance/entries` and `PATCH /api/admin/finance/entries/{entryId}` accept `receiptObjectKey` matching `^private/expense_receipt/[0-9a-f]{32}\.(jpg|png|webp|pdf)$` (`null` clears). Responses expose `hasReceipt` (boolean), never the key.
- `GET /api/admin/finance/entries/{entryId}/receipt-url` (`operations_manager`, `finance_manager`, or `can_manage_expenses`): returns a short-lived presigned GET URL (`IdPhotoViewUrlResponse`), audited as `finance.receipt_viewed`. `OVERHEAD` and `MARGIN` receipts require the same rights as editing them.
- `POST /api/admin/upload-url` allows `expense_receipt` for anyone with `can_manage_expenses` (defaults: `operations_manager`, `finance_manager`, `super_admin`).

### Staff tasks

| Method | Path | Role | Success | Response | Notes |
| --- | --- | --- | --- | --- | --- |
| GET | `/api/admin/tasks/assignees` | `operations_manager` | 200 | `TaskAssigneeOption[]` | Active staff eligible for assignment |
| GET | `/api/admin/tasks?scope=mine\|all&status=open\|done` | Any active admin (`scope=all`: `operations_manager`) | 200 / 403 | `StaffTaskResponse[]` | `mine` returns tasks assigned to or created by the caller |
| POST | `/api/admin/tasks` | Any active admin | 201 / 403 / 404 / 422 | `StaffTaskResponse` | Assigning someone else requires `operations_manager`. Trek leaders may link only coordinated batches/bookings (`404`). Sends notification on cross-assignment |
| PATCH | `/api/admin/tasks/{taskId}` | Any active admin (scoped) | 200 / 403 / 404 | `StaffTaskResponse` | Assignees may change `status` only; creator and `operations_manager` may edit all fields. `completedAt` tracks `DONE` status |
| DELETE | `/api/admin/tasks/{taskId}` | Creator or `operations_manager` | 204 / 403 / 404 | — | Audited as `task.deleted` |

### Admin notifications

| Method | Path | Role | Success | Response | Notes |
| --- | --- | --- | --- | --- | --- |
| GET | `/api/admin/notifications?limit=` | Any active admin | 200 | `AdminNotificationsListResponse` | Own notifications only; `limit` 1–50 (default 20) |
| POST | `/api/admin/notifications/read` | Any active admin | 200 / 422 | `AdminNotificationsReadResponse` | Body `{ "ids": uuid[] }` or `{ "all": true }`. Marks own notifications read only |

## Customers, sales pipeline & quotations

### Customers

| Method | Path | Role | Success | Response | Notes |
| --- | --- | --- | --- | --- | --- |
| POST | `/api/admin/customers/search` | `operations_manager` | 200 | `CustomerSearchResponse` | Body `{ "query"?, "tag"?, "page", "pageSize" (≤100) }`. Phone numbers are sent in POST body (never URLs). Hides merged profiles. Grouped aggregates (`bookingsCount`, `tripsCompleted`, `lastTripDate`, `outstandingBalanceInr`) |
| GET | `/api/admin/customers/tags` | `operations_manager` | 200 | `string[]` | Distinct tags across non-merged customers |
| GET | `/api/admin/customers/{customerId}` | `operations_manager` | 200 / 404 | `CustomerDetailResponse` | Profile, bookings (no ID photos, emergency contacts, or medical notes), leads, quotations, and payment-based lifetime value (`CAPTURED` payments minus `PROCESSED` refunds) |
| PATCH | `/api/admin/customers/{customerId}` | `operations_manager` | 200 / 404 / 422 | `CustomerDetailResponse` | Editable: `fullName`, `email`, `tags` (≤10, 1–24 chars, unique ignoring case), `notes` (≤2000), `marketingConsent` (stamps timestamp and source `ADMIN`). Phone is immutable |
| GET | `/api/admin/customers/{customerId}/merge-candidates` | `operations_manager` | 200 / 404 | `CustomerMergeCandidate[]` | Non-merged customers sharing email or normalised full name (max 10) |
| POST | `/api/admin/customers/{customerId}/merge` | `operations_manager` | 200 / 404 / 409 | `CustomerMergeResponse` | Body `{ "duplicateId", "reason" }`. Locks both rows ordered by id; moves bookings, leads, and quotation links; unions tags; appends notes; `marketingConsent` is `true` only if both were `true`. Duplicate keeps its phone and sets `mergedIntoId`. `409` for self-merge or already-merged rows |

### Sales pipeline (leads)

- Lead statuses: `NEW`, `CONTACTED`, `QUALIFIED`, `QUOTED`, `CONVERTED`, `CLOSED`.
- `GET /api/admin/leads` supports `assignee=me|none|<uuid>` and `followUp=overdue|today|week` (IST calendar).
- `PATCH /api/admin/leads/{leadId}` accepts `assigneeAdminId` (active staff only; notifies assignee if someone else), `followUpOn`, and `lostReason`. Transitioning into `CLOSED` requires `lostReason`; leaving `CLOSED` clears it.
- `GET /api/admin/attention` adds `followups_due` (`medium`, tab `leads`) for `operations_manager` when open leads have `followUpOn <= today_ist()`.

### Quotations

| Method | Path | Role | Success | Response | Notes |
| --- | --- | --- | --- | --- | --- |
| POST | `/api/admin/quotations` | `operations_manager` | 201 / 404 / 422 | `QuotationResponse` | Non-binding quote (`QT-` + 8 base32 chars). Server computes `totalInr = sum(items) - discountInr` (client total ignored; negative returns `422`). Reserves no seats |
| GET | `/api/admin/quotations?leadId=&status=` | `operations_manager` | 200 | `QuotationResponse[]` | Newest first; computed `expired` flag when `SENT` past `validUntil` |
| GET | `/api/admin/quotations/{quotationId}` | `operations_manager` | 200 / 404 | `QuotationResponse` | Single quotation |
| PATCH | `/api/admin/quotations/{quotationId}` | `operations_manager` | 200 / 404 / 409 / 422 | `QuotationResponse` | Editable only while `DRAFT` (`409` otherwise) |
| POST | `/api/admin/quotations/{quotationId}/status` | `operations_manager` | 200 / 404 / 409 | `QuotationResponse` | `DRAFT -> SENT -> ACCEPTED|DECLINED`. Sending moves linked lead from `NEW`/`CONTACTED`/`QUALIFIED` to `QUOTED`. Expired `SENT` quotes cannot become `ACCEPTED` (`409`) |
| GET | `/api/admin/quotations/{quotationId}/quotation.pdf` | `operations_manager` | 200 / 404 | `application/pdf` | WeasyPrint PDF titled "Quotation" (no GST wording), HTML-escaped, stating that it reserves no seats. `Cache-Control: private, no-store` |

## Vendors, expense approvals, receivables & reconciliation

All monetary amounts in responses use integer paise; request amounts accept decimal INR (up to 2 decimal places). No GST fields are stored.

### Vendors, bills & payments

| Method | Path | Role | Success | Response | Notes |
| --- | --- | --- | --- | --- | --- |
| GET | `/api/admin/vendors/directory?category=` | `operations_manager`, `finance_manager` | 200 | `VendorDirectoryItem[]` | Active vendors for logistics: `id`, `name`, `category`, `contactName`, `phone` only (never `paymentDetails` or totals) |
| GET | `/api/admin/vendors?include_inactive=&category=&search=` | `finance_manager` | 200 | `VendorSummaryResponse[]` | Includes `billedPaise`, `paidPaise`, `outstandingPaise`, `overduePaise` computed in one grouped query (cancelled bills excluded) |
| POST | `/api/admin/vendors` | `finance_manager` | 201 / 422 | `VendorSummaryResponse` | Categories: `TRANSPORT`, `STAY`, `FOOD`, `GUIDE`, `GEAR`, `PERMIT`, `OTHER`. Audited as `vendor.created` (`paymentDetails` value is never audited) |
| GET | `/api/admin/vendors/{vendorId}` | `finance_manager` | 200 / 404 | `VendorDetailResponse` | Includes vendor bills and recorded payments |
| PATCH | `/api/admin/vendors/{vendorId}` | `finance_manager` | 200 / 404 | `VendorSummaryResponse` | Deactivate via `isActive: false` (no delete route). Audited as `vendor.updated` (`paymentDetails` value is never audited) |
| POST | `/api/admin/vendors/{vendorId}/bills` | `finance_manager` | 201 / 404 / 409 / 422 | `VendorBillResponse` | Unique `(vendor_id, bill_number)` when set. When `batchId` is provided, creates one linked `APPROVED` `EXPENSE` in `finance_entries` (`TRANSPORT -> TAXI_JEEP`, `STAY/FOOD -> RESORT_FOOD`, `GUIDE -> LOCAL_GUIDE`, else `OTHER`) in the same transaction |
| PATCH | `/api/admin/vendors/bills/{billId}` | `finance_manager` | 200 / 404 / 409 / 422 | `VendorBillResponse` | Editable only while uncancelled and unpaid (`409` otherwise). Keeps linked `finance_entries` line in sync |
| POST | `/api/admin/vendors/bills/{billId}/cancel` | `finance_manager` | 200 / 404 / 409 | `VendorBillResponse` | Allowed only while unpaid. Removes the linked `finance_entries` line |
| POST | `/api/admin/vendors/bills/{billId}/payments` | `finance_manager` | 201 / 404 / 409 / 422 | `VendorPaymentResponse` | Append-only (`CASH`, `UPI`, `BANK_TRANSFER`). Requires `Idempotency-Key` header (1–64 chars); replay returns the stored payment. Locks bill row; rejects overpayment (`409`). Never creates another expense entry |
| GET | `/api/admin/vendors/{vendorId}/statement?from=&to=` | `finance_manager` | 200 / 404 / 422 | `VendorStatementResponse` | Opening balance, chronological bill/payment rows with running balance, closing balance |
| GET | `/api/admin/vendors/{vendorId}/statement.xlsx?from=&to=` | `finance_manager` | 200 / 404 / 422 | `.xlsx` workbook | Formula-sanitized Excel statement |

Finance entries linked to a vendor bill cannot be edited or deleted through `PATCH/DELETE /api/admin/finance/entries/{entryId}` (`409`).
`GET /api/admin/attention` adds `vendor_bills_due` (tab `finance`, `high` when overdue, `medium` when due within 7 days) for `finance_manager`.

### Expense approvals

- `OperationsConfig` adds `expenseApprovalThresholdInr: int | null` (default `null` = approvals OFF). Only `finance_manager` or `super_admin` may change this field (`403` for `operations_manager`).
- When set, an `EXPENSE` above the threshold created by a non-finance user starts as `PENDING`; finance and super admin entries are auto-approved.
- `PENDING` and `REJECTED` entries are excluded from all profit, summary, and export totals. Batch P&L exposes `pendingExpensesPaise`.
- Editing a `PENDING` or `REJECTED` entry resubmits it as `PENDING`. Editing an `APPROVED` entry above the threshold as a non-finance user returns it to `PENDING`.

| Method | Path | Role | Success | Response | Notes |
| --- | --- | --- | --- | --- | --- |
| GET | `/api/admin/finance/approvals` | `finance_manager` | 200 | `AdminFinanceEntryResponse[]` | Lists all `PENDING` ledger entries (oldest first) |
| POST | `/api/admin/finance/entries/{entryId}/decision` | `finance_manager` | 200 / 404 / 409 / 422 | `AdminFinanceEntryResponse` | Body `{ "decision": "APPROVED" \| "REJECTED", "note"? }`. Rejection requires `note` (`422`). Locks row; only from `PENDING` (`409`); self-approval blocked except `super_admin` (`409`). Notifies creator and audits |

`GET /api/admin/attention` adds `approvals_pending` (`medium`, tab `finance`) for `finance_manager`.

### Receivables aging

| Method | Path | Role | Success | Response | Notes |
| --- | --- | --- | --- | --- | --- |
| GET | `/api/admin/finance/receivables` | `finance_manager`, `operations_manager` | 200 | `ReceivablesResponse` | `CONFIRMED` / `PARTIALLY_REFUNDED` bookings with `balanceDueInr > 0`, bucketed by IST days to departure (`overdue`, `0-3`, `4-7`, `8-30`, `later`) |
| GET | `/api/admin/finance/receivables.xlsx` | `finance_manager`, `operations_manager` | 200 | `.xlsx` workbook | Formula-sanitized Excel aging export |

### Internal payment reconciliation

| Method | Path | Role | Success | Response | Notes |
| --- | --- | --- | --- | --- | --- |
| GET | `/api/admin/finance/reconciliation?from=&to=&state=open\|done\|all` | `finance_manager` | 200 / 422 | `ReconciliationListResponse` | Captured payments with internal consistency flags: `amountMismatch`, `missingProviderId`, `bookingNotConfirmed`, `hasFailureReason` (late/duplicate money). Always returns `providerChecked: false` |
| POST | `/api/admin/finance/reconciliation/mark` | `finance_manager` | 200 / 404 / 409 / 422 | `ReconciliationMarkResponse` | Body `{ "paymentIds" (1..200), "settlementReference"?, "reconciled": bool }`. Locks rows; captured payments only (`409`). Audited |

**Important:** Reconciliation is an **internal comparison only**. The backend does not call Razorpay, and `providerChecked` is always `false`. Finance staff must still compare payouts and refunds against actual Razorpay settlement reports.

## Invoices and receipts

Numbered invoices, payment receipts, and refund receipts with **optional GST** (off by default).
Raw Escape is not GST registered: while GST is disabled, documents are titled **Invoice** (never
"Tax Invoice"), include no GST/CGST/SGST/IGST/GSTIN/SAC rows or "exempt"/"0%" labels, and print
only: `"Supplier not registered under GST. No GST has been charged."`. No booking, payment, or
refund path depends on billing, and issuing documents never modifies bookings, payments, refunds,
or finance ledger entries.

Settings are stored in `site_settings.invoicing_config` (never returned by public or CMS settings
endpoints). Issued documents store an immutable JSON snapshot enforced by SQLAlchemy listeners;
issued PDFs are rendered solely from that snapshot. Numbers follow `{prefix}-{fy_start_year}-{n:04d}`
using the Indian financial year (April–March, IST) with transactional `SELECT ... FOR UPDATE`
counters (booking row locked first, then counter).

`AdminBatchPnlRow` and `AdminMonthlyPnlSummary` include `taxCollectedPaise` (default `0`). For
bookings with a live `ISSUED` `is_gst=true` invoice, the proportional tax share
`round((captured - refunded_in_scope) * invoice_tax / invoice_total)` (never below `0`) is
subtracted from `netProfitPaise`.

| Method | Path | Role | Success | Response | Notes |
| --- | --- | --- | --- | --- | --- |
| GET | `/api/admin/billing/settings` | `super_admin` | 200 | `InvoicingConfig` | Returns defaults when unset |
| PUT | `/api/admin/billing/settings` | `super_admin` | 200 / 404 / 409 / 422 | `InvoicingConfig` | Validates prefixes, GSTIN check digit, state match, SAC (4–8 digits), rate (1–4000 bps). Confirming `EXCLUSIVE` pricing returns `409`. Audited as `billing.settings_updated` (field names only) |
| GET | `/api/admin/billing/meta` | `operations_manager`, `finance_manager` | 200 | `BillingMetaResponse` | Prefixes, `gstEnabled`, `gstActive`, `registrationState`, and GST state/UT list |
| POST | `/api/admin/billing/documents/search` | `operations_manager`, `finance_manager` | 200 | `BillingSearchResponse` | Filters in POST body (`q`, `kind`, `state`, `paymentStatus`, `dateFrom`, `dateTo`, `tripId`, `batchId`, `bookingId`, `page`, `pageSize <= 100`). Returns items (with live `paymentStatus` and `isOutdated`) plus whole-filter summary |
| POST | `/api/admin/billing/documents/export.xlsx` | `finance_manager` | 200 | `.xlsx` workbook | Same filter, formula-sanitized. Tax columns included only when at least one row has `isGst=true` |
| GET | `/api/admin/billing/documents/{docId}` | `operations_manager`, `finance_manager` | 200 / 404 | `BillingDocumentDetailResponse` | Document item, snapshot, captured payments, processed refunds, and billing audit history |
| GET | `/api/admin/billing/documents/{docId}/pdf` | `operations_manager`, `finance_manager`, `trek_leader` (own batch `ISSUED` `PAYMENT_RECEIPT` only, else `404`) | 200 / 404 | `application/pdf` | `Cache-Control: private, no-store`, filename is document number only. Draft PDF is marked `DRAFT - not issued`; void PDF is marked `VOID` with reason |
| POST | `/api/admin/billing/bookings/{bookingId}/invoice/preview` | `operations_manager`, `finance_manager` | 200 / 403 / 404 / 409 / 422 | `application/pdf` | Draft-marked preview PDF; stores nothing |
| POST | `/api/admin/billing/bookings/{bookingId}/invoice` | `operations_manager`, `finance_manager` | 201 / 200 (existing) / 403 / 404 / 409 / 422 | `BillingDocumentItem` | Body `{ asDraft, placeOfSupply, customerGstin, customerLegalName, customerAddress, taxTreatment, taxNote }`. Only `finance_manager`/`super_admin` may send `taxTreatment` (`403`). Handles GST confirmation gate and straddle review |
| POST | `/api/admin/billing/documents/{docId}/issue` | `operations_manager`, `finance_manager` | 200 / 404 / 409 / 422 | `BillingDocumentItem` | Issues a `DRAFT` invoice with a fresh snapshot and sequential number |
| DELETE | `/api/admin/billing/documents/{docId}` | `operations_manager`, `finance_manager` | 204 / 404 / 409 | — | Hard-deletes a `DRAFT` invoice only (audited as `billing.document_draft_deleted`) |
| POST | `/api/admin/billing/documents/{docId}/void` | `finance_manager` | 200 / 404 / 409 / 422 | `BillingDocumentItem` | `ISSUED` only; `reason` 5–300 chars. Clears share link; keeps number consumed |
| POST | `/api/admin/billing/documents/{docId}/correct` | `finance_manager` | 200 / 404 / 409 / 422 | `BillingDocumentItem` | Invoices only: voids old and issues replacement in one transaction (`replacesDocumentId` set, PDF prints `Replaces {oldNumber}`) |
| POST | `/api/admin/billing/payments/{paymentId}/receipt` | `operations_manager`, `finance_manager` | 201 / 200 (existing) / 404 / 409 | `BillingDocumentItem` | `CAPTURED` payments only; titled Advance / Balance / Payment receipt (Gear add-ons for `ADDONS`) |
| POST | `/api/admin/billing/refunds/{refundId}/receipt` | `operations_manager`, `finance_manager` | 201 / 200 (existing) / 404 / 409 | `BillingDocumentItem` | `PROCESSED` refunds only; titled Refund receipt |
| GET | `/api/admin/billing/bookings/{bookingId}/documents` | `operations_manager`, `finance_manager`, `trek_leader` (scoped) | 200 / 404 | `BookingDocumentsResponse` | Documents (newest first), eligible payments/refunds with `liveDocumentId`, `canInvoice` and reason |
| POST | `/api/admin/billing/documents/{docId}/share` | `operations_manager`, `finance_manager` | 200 / 404 / 409 | `DocumentShareResponse` | `ISSUED` only; stores SHA-256 of 256-bit token valid 30 days, returns `{ path: "/document#<token>", expiresAt }` |
| POST | `/api/admin/billing/documents/{docId}/unshare` | `operations_manager`, `finance_manager` | 204 / 404 | — | Revokes any active share link |
| POST | `/api/admin/billing/gst-report` | `finance_manager` | 200 / 409 / 422 | `GstReportResponse` | Body `{ dateFrom, dateTo }`. Aggregates `ISSUED` GST invoices by month and rate. Returns `409` `"GST is not enabled."` when off |
| POST | `/api/documents/open` | Public (rate limited per IP) | 200 / 404 / 429 | `application/pdf` | Body `{ token }`. Returns PDF (`private, no-store`); `404` for unknown, expired, or voided documents |

## Cancellations (Phase 2.5 Batch 2)

| Method | Path | Who | Notes |
|---|---|---|---|
| GET | `/api/admin/cancellation-policies` | ops, finance | All versions; `inForce` marks the one new bookings use today |
| POST, PUT, DELETE | `/api/admin/cancellation-policies[/{id}]` | super admin | Drafts only; published versions are never edited |
| POST | `/api/admin/cancellation-policies/{id}/publish` | super admin | Body `{ "effectiveFrom" }`, today or later |
| POST | `/api/admin/cancellation-policies/{id}/retire` | super admin | Stops it for new bookings |
| POST | `/api/admin/bookings/{id}/cancellations/preview` | ops, finance | Figures only, changes nothing |
| POST | `/api/admin/bookings/{id}/cancellations` | ops | Required `Idempotency-Key`. Cancels the chosen seats |
| GET | `/api/admin/bookings/{id}/cancellations` | ops, finance | With refunded, pending and outstanding amounts |

- No policy is published by default, so the policy is off and staff enter `chargeInr` by hand.
  The migration adds the owner's proposed percentages as a draft.
- Each booking keeps a snapshot of the policy in force when it was made. Older bookings have none.
- `days_before` counts calendar days in India time to the start date.
- The body names `travelerIds` and/or `unnamedSeats`, a `kind` (`CUSTOMER`, `OPERATOR`,
  `WEATHER`, `NO_SHOW`) and any `gear` to credit. Confirming also sends `reason`,
  `expectedTotalInr` and `expectedRefundablePaise` from the preview; a mismatch returns `409`.
- Remaining travellers keep their share of every discount. Figures: cancelled value =
  fare share + chosen gear; new total = old total - cancelled value + charge;
  refundable = paid - refunds (processed and pending) - new total, never below zero.
- Cancelling changes no money. Refunds are sent separately with `cancellationId`, capped at
  what that cancellation still owes.
- Replacing a published policy's charge needs refund permission (`can_issue_refunds`).
- Issued invoices are never changed; `invoiceNeedsCorrection` asks staff to use the existing
  correction.
- Travel credits and moving part of a group are not built yet.

## Location library (Upgrade 4.0 Stage 1)

| Method | Path | Who | Notes |
|---|---|---|---|
| GET | `/api/admin/locations` | ops, content | Filters: `search`, `country`, `state`, `district`, `type` (repeated), `status`, `archived` (`active`/`archived`/`all`), `relatedTo`, `ids` (max 50), `page`, `pageSize` (1–100, default 25) |
| GET | `/api/admin/locations/facets` | ops, content | Distinct sorted `countries`, `states` (filtered by `country`), `districts` (filtered by `country` and `state`); active places only |
| GET | `/api/admin/locations/duplicates` | ops | Query: `name`, `state`, `district` (repeated), `latitude`, `longitude`, `excludeId`; includes archived, returns up to 10 |
| POST | `/api/admin/locations` | ops | 201. `confirmDuplicate: true` saves past duplicate warnings (`409 possible_duplicate`) |
| GET | `/api/admin/locations/{id}` | ops, content | Full place record with `related` (`out`/`in`), `children`, `missing` labels, `mapUrl`, `tripCount` |
| PUT | `/api/admin/locations/{id}` | ops | Full replacement of the place and its own outgoing `related` links; archived places return `409` |
| GET | `/api/admin/locations/{id}/usage` | ops | Trips currently linked to this place (`id`, `title`, `slug`, `isPublished`) |
| POST | `/api/admin/locations/{id}/verify` | super admin | Requires a non-empty `source` and an active place; idempotent and keeps the first verification date |
| POST | `/api/admin/locations/{id}/archive` | ops | Idempotent; allowed while trips link to the place. There is no delete endpoint |
| POST | `/api/admin/locations/{id}/restore` | ops | Idempotent |

- `super_admin` and `operations_manager` see every place. `content_manager` sees only active,
  `VERIFIED`, `isPublic: true` places across list, facets, detail, `related`, `children`, and
  `parentName`; hidden ids return `404`.
- Editing factual fields (`name`, `altNames`, `types`, `parentId`, `country`, `countryCode`,
  `state`, `districts`, `region`, `town`, `latitude`, `longitude`, `elevationM`, or `source`) on
  a `VERIFIED` place resets it to `REVIEW`. Editing only `description`, `sourceReference`,
  `isPublic`, `timezone`, or `related` keeps it `VERIFIED`.
- Admin trips accept and return `locationId` (omitting on `PATCH` keeps it, `null` clears it).
  Linking a place does not alter any other trip field, and `locationId` is never exposed on
  public trip schemas, public endpoints, or content version snapshots.
- Every create, update (changed field names only), verify, archive, and restore writes an
  `AuditLog` row in the same transaction.

## Smart trek form (Upgrade 4.0 Stage 2)

### Weather place on a trek

Admin trips accept and return `weatherLocationId` (nullable FK to `locations`, same omit/`null`,
visibility, and archived rules as `locationId`) and `weatherLocationLabel` (optional public label,
max 120 chars). Linking a place never alters `latitude` or `longitude` on the server.

### Extended itinerary days and trek choices

Itinerary days accept optional fields while remaining backward-compatible with older days:
`start`, `end`, `highestPoint` (`{ locationId?, name, elevationM? }`), `waypoints` (max 10),
`durationHours` (0–48 finite), `terrain` (max 8, items 1–60), `transport` (max 6, items 1–60),
and `notes` (max 500). `meals` accepts free choices (max 8, items 1–40), keeping `Breakfast`,
`Lunch`, `Snacks`, and `Dinner` first in canonical order. `altitudeFt` stays the highest point
reached that day and is never derived server-side. Newly linked day-place `locationId` values are
validated in one bulk query (`404` `"A linked place was not found."` if missing or not visible).
Public trip detail and content-version previews strip every `locationId`.

Trips also accept and return `dietOptions` and `bestSeasons` (max 8, items 1–60, deduped), exposed
on admin, public detail, and content-version snapshots.

### Editable form options

| Method | Path | Who | Notes |
| --- | --- | --- | --- |
| GET | `/api/admin/form-options` | ops, content | Returns `{ groups: { STAY, MEAL, DIET, TERRAIN, TRANSPORT, SEASON, DIFFICULTY } }` ordered, inactive included |
| POST | `/api/admin/form-options/{group}` | ops, content | Body `{ label }`. Adds (201), reactivates inactive match (200), or returns active match unchanged (200); concurrent adds return existing row |
| PUT | `/api/admin/form-options/{group}` | ops, content | Body `{ items: [{ id?, label, isActive }] }` (max 60). Full replace & reorder; omitted rows deleted (treks store text copies). Duplicate labels or foreign IDs return `422` |

### Trek templates

| Method | Path | Who | Notes |
| --- | --- | --- | --- |
| GET | `/api/admin/trek-templates?archived=active\|archived\|all` | ops, content | Summaries with `sections`, `dayCount`, `isArchived`, `updatedAt` |
| GET | `/api/admin/trek-templates/{id}` | ops, content | Full template detail |
| POST | `/api/admin/trek-templates` | ops, content | Creates a template (201). `extra="forbid"` rejects prices, dates, staff, coords, and day altitude/distance/duration/places |
| POST | `/api/admin/trek-templates/from-trip/{tripId}` | ops, content | Body `{ name, description?, sections[] }`. Copies only chosen sections, stripping altitudes, distances, durations, and places; `422` if none has content |
| PUT | `/api/admin/trek-templates/{id}` | ops, content | Full replace; archived templates return `409` |
| POST | `/api/admin/trek-templates/{id}/archive` | ops, content | Idempotent |
| POST | `/api/admin/trek-templates/{id}/restore` | ops, content | Idempotent |

Every write to form options (`form_options.updated`) and trek templates writes an `AuditLog` row.
There is no template apply endpoint.
