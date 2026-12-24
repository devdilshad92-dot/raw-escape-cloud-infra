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
| GET | `/api/system/telemetry` | Bearer: `can_view_devops` flag | 200 / 403 | `AdminTelemetryResponse` | Platform-admin only: requires the per-account `can_view_devops` flag, not a role (even a Super Admin is refused without it). Never returns secrets, hosts, or connection strings |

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
| POST | `/api/public/bookings` | None; optional `Idempotency-Key` header | 201 (200 on replay) | `BookingReservationResponse` | Holds seats for `RESERVATION_HOLD_MINUTES` (default 15). A new key for the same batch, email and phone while a hold is active returns 409. Retry with the original key. Checkout keeps only the reference and expiry in session storage and asks for the booking email to resume. Rate limited. |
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
| GET | `/api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=&hub.challenge=` | `WHATSAPP_WEBHOOK_VERIFY_TOKEN` | 200 / 403 / 404 | plain text | Meta's subscription check: echoes `hub.challenge` when the token matches. 404 until both `WHATSAPP_APP_SECRET` and the verify token are set |
| POST | `/api/webhooks/whatsapp` | `X-Hub-Signature-256` header | 200 / 400 / 401 / 404 / 413 | `{ status, applied, duplicates, ignored, optedOut }` | 404 until `WHATSAPP_APP_SECRET` is set. HMAC-SHA256 of the raw body with the app secret; bodies over 1 MB are refused. Status updates (`sent`, `delivered`, `read`, `failed`) for messages we sent move `message_log.delivery_status` forward only; each status is recorded once in `webhook_events` (provider `whatsapp`). A text reply of STOP, UNSUBSCRIBE, STOP ALL or OPT OUT withdraws the customer's marketing consent (`OPT_OUT`). Message text is never stored |
| GET | `/api/admin/payments/webhooks` | Bearer: `finance_manager` | 200 / 422 | `WebhookHistoryResponse` | Query `status`, `type`, `days` (1–365), `page`, `pageSize` (max 100). Returns `lastReceivedAt` and `items` (`provider`, `eventType`, `status`, `receivedAt`, `eventIdSuffix` = last 8 chars). No payloads or customer data. Note: only accepted unique deliveries (`PROCESSED` or `IGNORED`) are stored; bad signatures, malformed bodies and duplicates are not recorded |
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
| POST | `/api/admin/auth/login` | None | 200 | `AdminTokenResponse` | Sets HttpOnly refresh cookie and opens a stored session (`admin_sessions`). Rate limited per address + email and per address. Password reset or suspension ends every session of that person |
| POST | `/api/admin/auth/refresh` | Refresh cookie (or body `refreshToken`) | 200 | `AdminTokenResponse` | |
| POST | `/api/admin/auth/logout` | None | 204 | — | Ends this sign-in on the server (its refresh and access tokens stop working) and clears the cookie |
| GET | `/api/admin/auth/me` | Bearer: any active admin | 200 | `AdminProfileSchema` | |
| GET | `/api/admin/auth/sessions` | Bearer: any active admin | 200 | `AdminSessionListResponse` | Lists own live, unexpired sign-in sessions, newest `lastUsedAt` first. Returns short `deviceLabel` (never raw user-agent or IP) and `current` flag from the access token's `sid` |
| DELETE | `/api/admin/auth/sessions/{sessionId}` | Bearer: any active admin | 204 / 404 / 409 | — | Ends one other live session owned by the caller (404 if missing, expired, revoked, or another admin's). Returns 409 for the current session ("Sign out instead."). Audited as `admin.session_revoked` |
| POST | `/api/admin/auth/sessions/revoke-others` | Bearer: any active admin | 200 / 409 | `AdminRevokeOthersResponse` | Ends all other live sessions owned by the caller and returns `{ "revokedCount" }`. Audited as `admin.sessions_revoked_others` |
| POST | `/api/admin/auth/password` | Bearer: any active admin | 204 / 401 / 409 / 422 / 429 | — | Body `{ currentPassword, newPassword }` (new: 12–128 characters, must differ). Changes the caller's own password and ends every other session (all sessions if the token has no session id). Rate limited per account; audited as `admin.password_changed` without either password |
| POST | `/api/admin/auth/login/two-factor` | None (challenge JWT) | 200 / 401 / 429 | `AdminTokenResponse` | Second step when `/login` returns `{ "twoFactorRequired": true, "challengeToken" }`. Accepts a 6-digit TOTP code or single-use recovery code. Challenge JWT (`type: "two_factor"`, 5 min) also binds a short fingerprint of `password_hash`. Rate limited per admin (5 per 5 min) and per IP. Audited without the code |
| GET | `/api/admin/auth/two-factor` | Bearer: any active admin | 200 | `AdminTwoFactorStatusResponse` | `{ enabled, pendingSetup, confirmedAt, recoveryCodesRemaining }` |
| POST | `/api/admin/auth/two-factor/setup` | Bearer: any active admin | 200 / 401 / 409 / 429 | `AdminTwoFactorSetupResponse` | Body `{ password }`. Starts or restarts an unfinished TOTP setup (returns `otpauthUri` and Base32 `secret`). Only a random 32-byte nonce is stored; the secret is derived with `TWO_FACTOR_KEY` (or a key derived from `JWT_SECRET_KEY`). Audited |
| POST | `/api/admin/auth/two-factor/confirm` | Bearer: any active admin | 200 / 401 / 409 / 429 | `AdminTwoFactorRecoveryCodesResponse` | Body `{ code }`. Confirms setup, returns 10 single-use recovery codes once, and ends all other sessions. Audited |
| POST | `/api/admin/auth/two-factor/disable` | Bearer: any active admin | 204 / 401 / 409 / 429 | — | Body `{ password, code }` (TOTP or recovery code). Turns off two-factor and ends all other sessions. Audited |
| POST | `/api/admin/auth/two-factor/recovery-codes` | Bearer: any active admin | 200 / 401 / 409 / 429 | `AdminTwoFactorRecoveryCodesResponse` | Body `{ password, code }` (live TOTP code). Replaces all 10 recovery codes. Audited |

## Admin CMS

| Method | Path | Role | Success | Response |
| --- | --- | --- | --- | --- |
| GET | `/api/admin/settings` | `content_manager` | 200 | `AdminSettingsResponse` |
| PUT | `/api/admin/settings` | `content_manager` | 200 | `AdminSettingsResponse` |
| GET | `/api/admin/online-booking` | `operations_manager`, `finance_manager`, `trek_leader` | 200 | `OnlineBookingStatusResponse` |
| PUT | `/api/admin/online-booking` | `operations_manager` | 200 | `OnlineBookingStatusResponse` |
| PATCH | `/api/admin/online-booking/pauses` | `operations_manager` (points and credit: `super_admin`) | 200 | `OnlineBookingStatusResponse` |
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
| DELETE | `/api/admin/trips/{tripId}` | `super_admin` only | 204, or 409 when the trip has bookings or quotations | — |
| GET | `/api/admin/batches?trip_id=` | `operations_manager`, `finance_manager`, `trek_leader` | 200 | `AdminBatchResponse[]` |
| POST | `/api/admin/batches` | `operations_manager` | 201 | `AdminBatchResponse` |
| PATCH | `/api/admin/batches/{batchId}` | `operations_manager` | 200 | `AdminBatchResponse` |
| POST | `/api/admin/bookings/{bookingId}/balance-payment` | `operations_manager`, `finance_manager`, `trek_leader` (own batches, else 404) | 200 | `AdminBookingSummaryResponse` |

Batches also support **blocked seats** (`blockedSeats`, `blockedSeatsNote`, staff-only, max 160 chars) and an optional **online booking cutoff** (`bookingClosesAt`, timezone-aware datetime, no later than the end of `startDate` in IST):

- `booked_seats + reserved_seats + blocked_seats <= total_seats`. Blocking more than free seats returns `409`/`422` (`"Only N seats are free to block."`). Repeating a batch copies neither blocked seats nor cutoff.
- Public batch schemas never expose `blockedSeats` or `blockedSeatsNote`. Public `seatsLeft` excludes blocked seats, and public `seatsFilled` equals `totalSeats - seatsLeft`.
- Once `bookingClosesAt` passes, public hold creation, payment re-hold after `PAYMENT_FAILED`, and waitlist sign-ups return `409` (`"Online booking for this departure has closed. Message us on WhatsApp to check for seats."`). Existing holds can still be paid until expiry, balance payments and quotes keep working, and staff can still book at the desk or transfer. Public batch responses expose `bookingClosed: bool`. Closed batches are skipped by the waitlist notifier.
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

#### Pausing payments and offers

`PATCH /api/admin/online-booking/pauses` takes any of `onlinePaymentsPaused`, `promoCodesPaused`,
`squadReferralsPaused`, `groupDiscountsPaused`, `loyaltyPaused` and `travelCreditPaused`. Only the fields sent change, each
change is audited (`settings.pauses_updated`), and the feature's own settings are left alone, so
resuming restores them. The same flags are returned by `GET /api/admin/online-booking`.

- **Online payments:** new Razorpay orders (booking, balance, gear) and new website reservations
  return `409`. Signature verification, webhooks, refunds and desk bookings keep working, so a
  payment already under way is still recorded.
- **Promo and squad codes:** quotes return no discount with `promoError`; reservations refuse the
  code. Bookings already made keep their price.
- **Group discounts:** website and desk bookings are priced without them, and public trips leave
  out the group fields. Each trip's own setting is kept; bookings already made keep their price.
- **Loyalty points:** cannot be spent; completed trips still earn them.
- **Travel credit:** cannot be given or used. Expiry dates do not move.
- `GET /api/public/settings` adds `onlinePaymentsEnabled` and `promoCodesEnabled`;
  `enableSquadReferrals` is `false` while squad codes are paused.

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

### Loyalty, message templates and campaigns

`super_admin` can call every endpoint below.

| Method | Path | Role | Success | Response | Notes |
| --- | --- | --- | --- | --- | --- |
| GET / PUT | `/api/admin/loyalty/settings` | `super_admin` only | 200 / 403 / 422 | `LoyaltyConfig` | Off by default. `maxRedeemPercent` must be at least 1 when the programme is on and `inrPerPoint` is above 0 |
| POST | `/api/admin/loyalty/customers/{customerId}/adjust` | `super_admin` only | 200 / 404 / 409 | `LoyaltyAdjustResponse` | Body `{ "points": int (not 0), "note": string }`; 409 if the balance would go below zero |
| GET | `/api/admin/message-templates?kind=&activeOnly=&language=` | `operations_manager`, `trek_leader` | 200 | `MessageTemplateResponse[]` | `language` is `en` or `ml` and filters the list |
| POST | `/api/admin/message-templates` | `operations_manager` | 201 / 422 | `MessageTemplateResponse` | `CAMPAIGN` templates must use `{{link}}` and may also use `{{name}}`. Other kinds use `{{name}}`, `{{trip}}`, `{{date}}`, `{{reference}}`, `{{balance}}`. `language` is `en` (default) or `ml`; PATCH may change it but never to null |
| PATCH / DELETE | `/api/admin/message-templates/{templateId}` | `operations_manager` | 200 / 204 / 404 / 409 | `MessageTemplateResponse` | 409 when changing the kind of, or deleting, a template that an unfinished campaign uses |
| POST | `/api/admin/messages/log` | `operations_manager`, `trek_leader` (bookings on own departures only) | 201 / 403 / 404 / 409 / 422 | `MessageLogResponse` | Records that staff opened WhatsApp. The text is never stored. Needs `bookingId`, `leadId` or `customerId`. Campaign messages also need an `ACTIVE` campaign and current marketing consent, else 409. Optional `purpose` (`ABANDONED_CHECKOUT`, `REVIEW_REQUEST`, `BALANCE_REMINDER`, `ROSTER_REMINDER`, `DEPARTURE_UPDATE` with `bookingId`; `INACTIVE_CUSTOMER` with `customerId` only; `QUOTE_EXPIRING`) is stored on the row and checked: 409 `no_whatsapp_consent` when the booking had no WhatsApp opt-in or the customer opted out (for the three booking reminders only a WhatsApp STOP reply counts, not the campaign opt-out link), 409 `no_marketing_consent` for a quiet customer without consent, 409 `follow_up_not_due` when the booking is no longer unpaid, did not travel, has nothing left to pay, has every traveller complete, or has already departed; trek leaders get 403 |
| POST | `/api/admin/campaigns/preview` | `operations_manager` | 200 | `CampaignPreviewResponse` | Counts customers in a segment |
| GET / POST | `/api/admin/campaigns` | `operations_manager` | 200 / 201 / 422 | `CampaignResponse` | `templateId` is required and must be an active `CAMPAIGN` template |
| PATCH | `/api/admin/campaigns/{campaignId}` | `operations_manager` | 200 / 404 / 422 | `CampaignResponse` | Name, segment, template or status (`DRAFT`, `ACTIVE`, `DONE`) |
| GET | `/api/admin/campaigns/{campaignId}/recipients?page=&pageSize=` | `operations_manager` | 200 / 404 | `CampaignRecipientsResponse` | Only customers with marketing consent who are not merged duplicates. Each row has a signed opt-out link |
| POST | `/api/public/marketing/opt-out` | Public, rate limited | 200 / 401 / 429 | `MarketingOptOutResponse` | Body `{ "token": string }`. The page `/unsubscribe#<token>` keeps the token in the URL fragment so it never reaches server logs. Safe to repeat. A merged duplicate's link updates the surviving profile |

**How points work**

- Points are earned once, when a booking becomes `COMPLETED`, on money received less refunds. Gear is excluded. A later refund takes back its share.
- Points are used at the desk through `redeemPoints` on `POST /api/admin/bookings/offline`. The server locks the customer row and checks the balance, the minimum and the cap. Trek leaders get 403.
- Used points come back once if the booking is cancelled or fully refunded.
- With `expiryMonths` set, unused points expire that long after they were earned, oldest first. The balance shown already excludes them; the `EXPIRE` entry is written at the next redemption or adjustment, so no scheduled job is needed.
- `POST /api/admin/customers/lookup` returns `loyalty` (points and limits) only while the programme is on and that phone number has points.

Campaigns are sent by hand, one customer at a time. Automatic sending needs an approved Meta template and a messaging budget.

### Team & Roles (`super_admin` only)

| Method | Path | Success | Response | Notes |
| --- | --- | --- | --- | --- |
| GET | `/api/admin/team/roles` | 200 | `AdminRoleOption[]` | `slug`, `name`, `description` for the five roles |
| GET | `/api/admin/team` | 200 | `AdminStaffResponse[]` | `id`, `fullName`, `email`, `role`, `roleName`, `isActive`, `createdAt`, `lastLoginAt`; never the password hash |
| POST | `/api/admin/team` | 201 / 409 / 422 | `AdminStaffResponse` | Body `{ fullName, email, role, password }`; email normalised to lower case, 409 if taken; password at least 12 characters, stored hashed |
| PATCH | `/api/admin/team/{staffId}` | 200 / 404 / 409 / 422 | `AdminStaffResponse` | Any of `fullName`, `role`, `isActive`, `password` (reset). 409 when the change would demote or suspend the last active super admin |
| POST | `/api/admin/team/{staffId}/reset-two-factor` | 200 / 404 / 409 | `AdminStaffResponse` | Clears another staff member's two-factor enrolment and recovery codes, ends their open sessions, notifies them, and writes `team.two_factor_reset` to the audit log. Super admins cannot reset themselves here (`409`) |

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

Each itinerary day can include a public `routePin` with numeric `latitude`
(−90 to 90) and `longitude` (−180 to 180). Omit the pin to leave that day off
the landmark map. Pins are deliberately entered for publication. The map
never looks up private library coordinates. Lines indicate stop order only.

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
| POST | `/api/admin/bookings/offline` | Bearer: `operations_manager`, `trek_leader` | 201 / 403 / 409 / 422 | `AdminBookingSummaryResponse` | Uses `SELECT ... FOR UPDATE` on batch; rejects overbook unless `allowOverbook: true` (requires `can_manage_batches` / ops; raises `totalSeats` and audits `batch.capacity_raised`); accepts optional `seatHoldId` to convert an active seat hold |
| POST | `/api/admin/bookings/{bookingId}/record-payment` | Bearer: `operations_manager`, `finance_manager` | 200 / 404 / 409 | `AdminBookingSummaryResponse` | Partial or full offline balance collection (`CASH`, `UPI_DIRECT`, `BANK_TRANSFER`, `UPI`); 404 for out-of-scope `trek_leader` |
| PATCH | `/api/admin/bookings/{bookingId}/check-in` | Bearer: `operations_manager`, `trek_leader` (own batches, else 404) | 200 / 404 / 409 | `AdminBookingSummaryResponse` | Body `{ "checkedIn": true \| false, "travelerId"?: uuid }`. With `travelerId` only that traveller changes and the booking is checked in once every seat has a checked-in traveller; without it booking and all travellers update together |
| PATCH | `/api/admin/bookings/{bookingId}/forest-permit` | Bearer: `operations_manager`, `trek_leader` (own batches, else 404) | 200 / 404 | `AdminBookingSummaryResponse` | Body `{ "forestPermitTaken": true \| false, "travelerId"?: uuid }`. With `travelerId` only that traveller changes and the booking flag becomes true when every traveller has a permit; without it the booking and all travellers change together. Audited as `booking.forest_permit_updated` |
| POST | `/api/admin/bookings/search`, `/bookings/export.xlsx`, `/bookings/export.pdf` | Same as the GET versions | 200 | Same as the GET versions | Body: `tripId`, `batchId`, `status`, `source`, `search`. Use these when there is typed text, so names and phones never reach access logs |
| GET | `/api/admin/bookings/export.xlsx` | Bearer: `operations_manager`, `finance_manager` | 200 | `.xlsx` workbook | Filters: `batchId`, `status` (supports `DROPPED`), `source` (`ALL`\|`WEBSITE`\|`OFFLINE`), `search`; max 1,000 rows; formula-sanitized. Columns include Source (how the booking was made) and Enquiry Channel, First Contact (IST) and Organization (from the linked enquiry and organization; empty when none) |
| GET | `/api/admin/bookings/export.pdf` | Bearer: `operations_manager`, `finance_manager`, `trek_leader` (requires `batchId` for own batch; else 422 / 404) | 200 / 404 / 422 | `application/pdf` | Print-ready A4 Trip Leader Field Manifest with emergency contacts, gear, and balance alerts |

- Offline bookings (`bookingSource != "WEBSITE"`) are excluded from automatic reservation hold expiry and receive a random `passAccessToken` so `?token=...` pass links work without exposing unauthenticated PII.
- `GET /api/system/telemetry` also returns `collectedRevenueInr` (sum of `CAPTURED` payments), `pendingBalanceDueInr` (sum of `balanceDueInr` on `CONFIRMED`/`COMPLETED` bookings), and `pdfRendererStatus` (`ok`, `fonts_missing`, `libraries_missing` or `render_failed`, from a one-line test render cached for 10 minutes per process; exception text is never returned). Access is limited to accounts with the `can_view_devops` flag (the hidden platform admin); Operations Managers and ordinary Super Admins are refused with 403, and their Overview tab falls back to locally computed figures. Public `/api/system/status` is unchanged.
- `/api/public/settings` and `PUT /api/admin/settings` expose `whatsappTemplates` (`bookingConfirmed`, `balanceReminder`, `pickupDetails`, `certificateReady`).

### Split payments (per-traveller balance collections)

While a split is active, whole-balance collection endpoints (`balance-payment`, `record-payment`, public balance order) and seat cancellation/move previews and confirmations return `409` with code `split_active`. Responses set `Cache-Control: no-store` and never include traveller phone or email.

| Method | Path | Auth | Success | Response | Notes |
| --- | --- | --- | --- | --- | --- |
| GET | `/api/admin/bookings/{bookingId}/split` | Bearer: `operations_manager`, `finance_manager` | 200 / 404 | `SplitSummaryResponse` | Returns active round shares, per-share allocations, totals, and `closedRounds` |
| POST | `/api/admin/bookings/{bookingId}/split` | Bearer: `operations_manager`, `finance_manager` | 201 / 404 / 409 | `SplitSummaryResponse` | Divides current `balanceDueInr` across `seatCount` (first `r` seats get `+1`); requires confirmed booking, `balanceDueInr > 0`, `seatCount >= 2`, and no active split |
| POST | `/api/admin/bookings/{bookingId}/split/collections` | Bearer: `operations_manager`, `finance_manager` | 201 (200 replay) / 404 / 409 / 422 | `SplitSummaryResponse` | Requires `Idempotency-Key` header (8–64 chars). Body takes `method`, `payerLabel`, optional `reference`/`note`, and either `allocations` or `spreadAmountInr`. Creates one captured `BALANCE` `Payment` with allocation rows |
| POST | `/api/admin/bookings/{bookingId}/split/end` | Bearer: `operations_manager`, `finance_manager` | 200 / 404 / 409 | `SplitSummaryResponse` | Marks all `ACTIVE` shares `CLOSED` (clearing any `pay_token_hash`) while keeping payment and allocation history |
| POST | `/api/admin/bookings/{bookingId}/split/shares/{shareId}/link` | Bearer: `operations_manager`, `finance_manager` | 200 / 404 / 409 | `ShareLinkOut` | Issues (or replaces) a private online payment link (`/pay#t=...`) for one active owing share; audits `split.link_created` |
| POST | `/api/admin/bookings/{bookingId}/split/links` | Bearer: `operations_manager`, `finance_manager` | 200 / 404 / 409 | `ShareLinksResponse` | Issues (or replaces) private online payment links for every active owing share (up to 500) in one transaction |
| POST | `/api/public/share-payments/resolve` | Public (rate limited; token in JSON body) | 200 / 404 | `SharePaymentPublic` | Returns only that share's trip, dates, label, amount, paid, due, expiry, and pending flag (no booking ref, lead contact, or roster) |
| POST | `/api/public/share-payments/order` | Public (rate limited; token in JSON body) | 200 / 404 / 409 | `PaymentOrderResponse` | Creates or reuses a Razorpay order for the share's exact remaining due (`409` if due is 0 or an `AUTHORIZED` payment exists) |
| POST | `/api/public/share-payments/verify` | Public (token in JSON body) | 200 / 401 / 404 / 409 | `SharePaymentPublic` | Verifies Razorpay signature + gateway capture status, then idempotently allocates the payment and returns the refreshed share view |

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

- `POST /api/admin/leads/dm` accepts `fullName`, `phone`, `sourceChannel` (INSTAGRAM,
  WHATSAPP or META_AD) and optional `groupSize`, `preferredMonth`, `interestedTripSlug`.
  It returns the saved or merged lead (200). The desk records the source page as
  `admin-dm`. Repeat enquiries on the same phone within 24 hours keep the first
  source and fill missing fields. This action does not send a reply or push to Sheets.
- `GET /api/admin/leads?score=HOT|WARM|LOW&status=NEW|CONTACTED|CONVERTED|CLOSED&search=`
- `PATCH /api/admin/leads/{id}` with `{ "status"?, "agentNotes"? }`
- `POST /api/admin/leads/search` and `POST /api/admin/leads/export.xlsx` take the filters in the body (`score`, `status`, `search`, `assignee`, `followUp`, `sourceChannel`); use these for typed text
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

### Travel handbook

| Method | Path | Auth | Success | Response | Notes |
| --- | --- | --- | --- | --- | --- |
| GET | `/api/public/bookings/{reference}/handbook.pdf` | Booking holder (`X-Booking-Token` or `X-Booking-Email` header) | 200 / 404 / 409 / 429 | `application/pdf` | `409` unless the booking is `CONFIRMED` or `PARTIALLY_REFUNDED`. Shares the brochure render rate limit. `Cache-Control: private, no-store` |
| GET | `/api/admin/bookings/{bookingId}/handbook.pdf` | `operations_manager` | 200 / 404 / 409 | `application/pdf` | Same document for staff |

Made fresh from the current trip on every download. It prints dates, pickup, travellers, safety
notes, emergency contacts, travel directions, packing list, day plan and stays. It never prints
prices, ID details, medical notes, cancelled travellers or supplier names. Stays follow the same
disclosure mode as brochures.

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
| POST | `/api/admin/trips/{tripId}/brochure/check` | `content_manager`, `operations_manager` | 200 / 404 / 422 | `BrochureCheckResponse` |

`template` is optional. Without it the trip's saved `brochureTheme` is used. Accepted
values:

- Magazine themes: `emerald_expedition`, `desert_royal`, `alpine_snow`, `coastal_monsoon`,
  `himalayan_sunrise`, `misty_highlands`, `nomad_journal`.
- Classic templates: `editorial_heritage`, `alpine_minimal`, `midnight_expedition`. These
  ignore the cover layout, cover tagline/route overrides and the watermark.
- Raw Escape Signature: `signature_editorial`. Uses both cover layouts (`FULL_BLEED` is the
  cinematic cover, `EDITORIAL_COLLAGE` the editorial one) and the `brochureCopy` headings.
  It has no watermark. The public picker lists it only when it is the featured template.

Every template key matches a saved `brochureTheme` value in uppercase, for example
`nomad_journal` ↔ `NOMAD_JOURNAL`.

`custom-brochure.pdf` is the same as the id-based admin PDF, addressed by slug, for
personalised client quotes. It works for draft and hidden trips. Responses are
`Cache-Control: no-store`.

**Saved brochure settings (trip).** `POST`/`PATCH /api/admin/trips` accept and return:

| Field | Rule |
| --- | --- |
| `brochureTheme` | Any of the eleven templates in uppercase; `EMERALD_EXPEDITION` is the default. `null` in a `PATCH` keeps the current value |
| `brochureCoverLayout` | `EDITORIAL_COLLAGE` (default: cover photo with a duration and route banner and up to four gallery thumbnails) or `FULL_BLEED` (single photo with the route and a Book Now pill). Both use the Raw Escape poster style: script "Explore" over the destination (`region`, else `title`), phones at the top, email and website at the foot. `null` keeps the current value |
| `routeLabel`, `brochureTagline` | At most 200 characters each; whitespace collapsed; blank clears. The tagline falls back to `shortDescription` |
| `tripHighlights` | Up to 6 `{ icon, label (≤40), value (≤60) }`. `icon` is one of `mountain`, `users`, `calendar`, `bed`, `clock`, `route`, `sun`, `snowflake`, `compass`, `tent`, `camera`, `utensils` |
| `hotelDetails` | Up to 12 stays: `city` (≤80, required), `nights` (0–30), `propertyName` (≤120, internal), `roomBasis` (≤80), `disclosure`, `displayName` (≤120), `propertyCategory` (≤60), `mealPlan` (≤60), `amenities` (up to 8, each ≤40), `description` (≤300), `imageUrl`, `checkIn` and `checkOut` (≤20). See *Hotel disclosure* |
| `brochureSections` | `{ highlights, itinerary, hotels, inclusionsExclusions, packingList, pricingAndQr, termsAndCancellation }` booleans. Missing keys take the defaults (all `true` except `packingList`). `null` restores the defaults |

**Hotel disclosure.** Each stay has its own mode, enforced when the document is built, so it
applies to previews, PDFs and quotes in every theme. `propertyName` is never printed:

- `CATEGORY_ONLY` (default): category, room basis, meals and amenities. No name, photo or description.
- `INDICATIVE`: adds `displayName`, marked with `brochureCopy.similarPropertyNote`.
- `CONFIRMED`: adds `displayName`, check-in and check-out.

A named mode without a `displayName` prints as category only, and the check endpoint reports
`hotel_display_name_missing`.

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

**Managing client brochures.** Open Trips & Batches → Brochure Studio or use
Website & System → Site CMS → Integrations → Open Brochure Studio. Customer
settings, Editions and Branding control public downloads. Set the default for
a specific trip under Trips & Itineraries → Edit → PDF Brochure.

In Create & customize, open a trip and use Design to save a reusable style.
For a client copy, fill in Client and dates and choose Save as new draft.
Studio exports are excluded from public download analytics. Reopening
Analytics refreshes the counts while keeping the selected filters.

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
| `brochureCopy` | Signature headings and closing lines: `collectionLabel` (≤60), nine `…Heading` fields (≤80), `closingText` (≤240), `similarPropertyNote` (≤200). A blank heading returns to the standard wording |
| `handbookCopy` | Travel handbook wording: `title` (≤60), `intro` (≤600), four `…Heading` fields (≤80), `safetyNotes` (up to 12, each ≤300) and `emergencyContacts` (up to 6 `{ label, phone }`). Blank headings return to the standard wording. Safety notes and contacts have no defaults; that section is left out until they are added |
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
| `exportProfile` | `whatsapp` (110 dpi, q72, optimized), `standard` (default: 170 dpi, q85, optimized), or `print` (300 dpi, q95, unoptimized). Public downloads always use `standard`. The PDF cache key includes the profile |
| `quoteValidUntil` | `YYYY-MM-DD`; printed as "Valid until" on the quotation |
| `coverTagline`, `routeLabel` | At most 200 characters; replace the trip's tagline and route on this render only |
| `showWatermark` | Default `true`; `false` drops the logo watermark |
| `watermarkOpacity` | 0–0.3; overrides `brochureWatermarkOpacity` for this render (0 hides it) |
| `accentColorHex` | `#RRGGBB`; defaults to the template's accent |
| `coverImageUrl` | `https://` only, at most 500 characters; defaults to the trip cover |
| `coverFocalPoint` | `{ x, y }`, each 0–1 from the top left; which part of the cover photo crops must keep, for this render only. Defaults to the point saved on the media asset, then the centre |
| `itineraryDensity` | Signature only: `auto` (default: spacious up to 8 days, compact for longer trips), `editorial` or `compact` |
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

**Booking links follow the trip's visibility**, using the same rules as the public catalog:

| Trip | Brochure shows |
| --- | --- |
| Open for booking | "Book now" buttons, trip link and QR |
| Public, not open for booking | The same link and QR, worded "View trip" and "Scan to view the trip" |
| Draft, scheduled or hidden | No trip link or QR. "Enquire on WhatsApp" replaces the last button when `whatsappUrl` is set |

Staff can always export drafts.

**Preflight check.** `POST /api/admin/trips/{tripId}/brochure/check` accepts the same JSON body as preview, returns `Cache-Control: no-store`, fetches no images, and renders no PDF. It returns `{ issues: [{ code, severity, message, section }], canExport, images: [{ placement, url, width, height, effectiveDpi, rating }] }`, where `severity` is `blocking`, `warning`, or `suggestion`, and `canExport` is `false` only when a blocking issue exists. The only blocking issue is `quote_expired`. The studio then disables Download; the PDF endpoint itself does not refuse, so staff can still preview. Cover resolution checks use widths recorded in `media_assets` (unknown images are skipped).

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

### Brochure download analytics

| Method | Path | Role | Success | Response |
| --- | --- | --- | --- | --- |
| GET | `/api/public/trips/{slug}/brochure.pdf?template=&source=` | None; rate limited per IP | 200 / 404 / 422 / 429 | `application/pdf` |
| GET | `/api/admin/brochure-analytics?date_from=&date_to=&trip_id=&edition=` | `operations_manager`, `finance_manager` (`super_admin` implied) | 200 / 401 / 403 / 422 | `BrochureAnalyticsResponse` |

- `source` is optional (`featured`, `alternative`, `expanded`, `selector`, `direct`; default `direct`). Unknown values return `422`.
- `date_from` / `date_to` default to the last 30 days in IST (`Asia/Kolkata`); maximum window is 366 days and `date_from <= date_to`. `trip_id` and `edition` (uppercase `BrochureTheme` or `TRIP_DESIGN`) are optional filters applied to current and previous-window totals.
- Response fields: `dateFrom`, `dateTo`, `total`, `previousTotal`, `byEdition` (`{ edition, label, downloads, share }`), `byTrip` (top 10 `{ tripId, title, slug, downloads }`), `bySource` (`{ source, downloads }`), `daily` (zero-filled `{ day, downloads }`), and `measurement`.
- **Measurement rules:** counts successful public PDF responses on the server after the PDF is ready (including render-cache hits). Failures, 404s, hidden editions, disabled sections, admin previews, and Studio exports are not counted. Browser-cache repeats within 5 minutes do not reach the server. No personal data is stored; counts represent downloads, not unique people.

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
- `PATCH /api/admin/leads/{leadId}` accepts `assigneeAdminId` (active staff only; notifies assignee if someone else), `followUpOn`, `nextAction` (up to 200 characters; blank clears it), and `lostReason`. Transitioning into `CLOSED` requires `lostReason`; leaving `CLOSED` clears it.
- `GET /api/admin/attention` adds `followups_due` (`medium`, tab `leads`) for `operations_manager` when open leads have `followUpOn <= today_ist()`.

### Quotations

| Method | Path | Role | Success | Response | Notes |
| --- | --- | --- | --- | --- | --- |
| POST | `/api/admin/quotations` | `operations_manager` | 201 / 404 / 422 | `QuotationResponse` | Non-binding quote (`QT-` + 8 base32 chars). Server computes `totalInr = sum(items) - discountInr` (client total ignored; negative returns `422`). Reserves no seats |
| GET | `/api/admin/quotations?leadId=&status=` | `operations_manager` | 200 | `QuotationResponse[]` | Newest first; computed `expired` flag when `SENT` past `validUntil` |
| GET | `/api/admin/quotations/{quotationId}` | `operations_manager` | 200 / 404 | `QuotationResponse` | Single quotation |
| PATCH | `/api/admin/quotations/{quotationId}` | `operations_manager` | 200 / 404 / 409 / 422 | `QuotationResponse` | Editable only while `DRAFT` (`409` otherwise). Use revise to change a sent one |
| POST | `/api/admin/quotations/{quotationId}/status` | `operations_manager` | 200 / 404 / 409 | `QuotationResponse` | `DRAFT -> SENT -> ACCEPTED|DECLINED`. Sending moves linked lead from `NEW`/`CONTACTED`/`QUALIFIED` to `QUOTED`. Expired `SENT` quotes cannot become `ACCEPTED` (`409`). Sending prints the PDF and keeps that exact file in private storage; `503` (`storage_unconfigured`) in staging and production without `S3_PRIVATE_BUCKET`. Accepting a quotation with options needs `optionKey` |
| GET | `/api/admin/quotations/{quotationId}/quotation.pdf?revision=` | `operations_manager` | 200 / 404 | `application/pdf` | A draft is printed now and marked as a draft. A sent one returns the kept file. A quotation sent before copies were kept is printed again and marked as a reprint. States that it reserves no seats. `Cache-Control: private, no-store` |
| POST | `/api/admin/quotations/{quotationId}/revise` | `operations_manager` | 200 / 404 / 409 | `QuotationResponse` | Reopens a sent or declined quotation as a draft of the next `revision`. Issued copies stay |
| POST | `/api/admin/quotations/{quotationId}/share` | `operations_manager` | 200 / 404 / 409 | `QuotationShareResponse` | New private customer link, valid 60 days. The token is returned once; only its hash is stored. Any earlier link stops working |
| POST | `/api/admin/quotations/{quotationId}/unshare` | `operations_manager` | 204 / 404 | — | Turns the link off |
| GET | `/api/admin/quotations/{quotationId}/events` | `operations_manager` | 200 / 404 | `QuotationEventResponse[]` | Opens, downloads, change requests and acceptance from the link |
| GET | `/api/admin/quotations/analytics?days=90` | `operations_manager` | 200 / 422 | `QuotationAnalyticsResponse` | Quotations first sent in the last `days` (1–730) and how many were opened, downloaded, questioned, accepted or declined. Counts quotations, not visits. Accepted value is not money received |

`design` is `SIMPLE` (the plain quotation, default) or any brochure template. The design never changes
a total. `options` holds up to four alternative packages, each with its own `items` and `discountInr`; without
options, `items` is the quotation. `paymentSchedule` is a list of up to six `{ label, percent, dueDate }` that
adds up to 100.

**Customer link.** Public, and the token travels in the request body, never in a URL the server sees.

| Method | Path | Success | Response | Notes |
| --- | --- | --- | --- | --- |
| POST | `/api/quotations/open` | 200 / 404 / 429 | `QuotationLinkResponse` | Shows the issued revision. No internal notes, staff names, customer phone or supplier details |
| POST | `/api/quotations/pdf` | 200 / 404 / 429 | `application/pdf` | The kept file |
| POST | `/api/quotations/request-changes` | 200 / 404 / 409 / 422 / 429 | `QuotationLinkResponse` | Notifies staff; does not change the quotation |
| POST | `/api/quotations/accept` | 200 / 404 / 409 / 422 / 429 | `QuotationLinkResponse` | Needs `revision`, `name`, `agreed: true`, and `optionKey` when there are options. `409` when expired, revised or already answered. Reserves no seats and takes no payment |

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
| POST | `/api/admin/vendors/bills/{billId}/payments` | `finance_manager` | 201 / 404 / 409 / 422 | `VendorPaymentResponse` | Append-only (`CASH`, `UPI`, `BANK_TRANSFER`). Requires `Idempotency-Key` header (1–64 chars); replay returns the stored payment (or `409` if that payment was voided). Locks bill row; rejects overpayment (`409`). Never creates another expense entry |
| POST | `/api/admin/vendors/payments/{paymentId}/void` | `finance_manager` | 200 / 404 / 409 / 422 | `VendorPaymentResponse` | Body `{ "reason" (3–300 chars) }`. Soft-voids an append-only payment; locks bill row first; `409` if already voided. Excluded from every sum (bill paid/due, vendor totals, overdue, attention, statements, exports) |
| GET | `/api/admin/vendors/{vendorId}/statement?from=&to=` | `finance_manager` | 200 / 404 / 422 | `VendorStatementResponse` | Opening balance, chronological bill/payment rows with running balance, closing balance |
| GET | `/api/admin/vendors/{vendorId}/statement.xlsx?from=&to=` | `finance_manager` | 200 / 404 / 422 | `.xlsx` workbook | Formula-sanitized Excel statement |

Finance entries linked to a vendor bill cannot be edited or deleted through `PATCH/DELETE /api/admin/finance/entries/{entryId}` (`409`).
`GET /api/admin/attention` adds `vendor_bills_due` (tab `finance`, `high` when overdue, `medium` when due within 7 days) for `finance_manager`.

### Expense approvals

- `OperationsConfig` adds `expenseApprovalThresholdInr: int | null` (default `null` = approvals OFF). Only `super_admin` may change it, because the settings route itself is limited to operations and super admin (`403` when operations sends a different value). Leaving the field out keeps the stored value.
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
| GET | `/api/admin/finance/receivables` | `finance_manager`, `operations_manager` | 200 | `ReceivablesResponse` | `CONFIRMED` / `COMPLETED` / `PARTIALLY_REFUNDED` bookings with `balanceDueInr > 0`, bucketed by IST days to departure (`overdue`, `0-3`, `4-7`, `8-30`, `later`) |
| GET | `/api/admin/finance/receivables.xlsx` | `finance_manager`, `operations_manager` | 200 | `.xlsx` workbook | Formula-sanitized Excel aging export |

### Internal payment reconciliation

| Method | Path | Role | Success | Response | Notes |
| --- | --- | --- | --- | --- | --- |
| GET | `/api/admin/finance/reconciliation?from=&to=&state=open\|done\|all` | `finance_manager` | 200 / 422 | `ReconciliationListResponse` | Captured payments with internal consistency flags: `amountMismatch`, `missingProviderId`, `bookingNotConfirmed`, `hasFailureReason` (late/duplicate money). Always returns `providerChecked: false` |
| POST | `/api/admin/finance/reconciliation/mark` | `finance_manager` | 200 / 404 / 409 / 422 | `ReconciliationMarkResponse` | Body `{ "paymentIds" (1..200), "settlementReference"?, "reconciled": bool }`. Locks rows; captured payments only (`409`). Audited |

**Important:** Reconciliation is an **internal comparison only**. The backend does not call Razorpay, and `providerChecked` is always `false`. Finance staff must still compare payouts and refunds against actual Razorpay settlement reports.

## CMS depth, SEO, media library, brochure presets & customer portal

### Content version history

Every `PUT /api/admin/settings` (when settings exist) and `PATCH /api/admin/trips/{tripId}` saves a snapshot of the **previous** state in `content_versions`, keeping the latest 30 per `(resourceType, resourceId)`. Secrets (`socialWebhookSecret`, `googleSheetsWebhookUrl`) are never stored in settings snapshots. Trip snapshots and restores exclude pricing fields (`basePriceInr`, `originalPriceInr`, `groupDiscountMinSeats`, `groupDiscountPercent`, `advanceAmountInr`, `groupDiscountLabel`, `packages`, `gearItems`), batches, the online-booking switch, the slug and everything that controls visibility (`isPublished`, `availabilityStatus`, `publishAt`, `unpublishAt`). A settings restore keeps the current referral discount, add-on prices and Google Sheets settings. Saving without a change adds no version.

| Method | Path | Role | Success | Response | Notes |
| --- | --- | --- | --- | --- | --- |
| GET | `/api/admin/versions?resourceType=SETTINGS\|TRIP&resourceId=&limit=` | `content_manager` | 200 | `ContentVersionSummaryResponse[]` | Newest first, with `createdByName` |
| GET | `/api/admin/versions/{versionId}` | `content_manager` | 200 / 404 | `ContentVersionDetailResponse` | Includes full `snapshot` and `changedFields`: what a restore would change right now. |
| POST | `/api/admin/versions/{versionId}/restore` | `content_manager` | 200 / 404 / 409 / 422 | `{ resourceType, resourceId, restoredVersionId }` | Runs through normal update schema and service (validation, audit log, and new version of current state apply) |

### Scheduled publishing & trip SEO

Trips add `publishAt`, `unpublishAt` (optional timestamps that must include a time zone; `unpublishAt > publishAt`), `seoTitle` (≤70), `seoDescription` (≤170), `seoImageUrl` (https or site path), and `seoNoindex` (default `false`).

- A trip is publicly visible only when `isPublished = true`, `(publishAt IS NULL OR publishAt <= now)`, and `(unpublishAt IS NULL OR unpublishAt > now)`. Enforced via `publicly_listed()`, `open_for_booking()`, and `is_trip_published_now()` across catalog, detail, batches, sitemap, brochures, weather, Q&A, booking creation, quotes, waitlist, and lead trip checks.
- `PATCH /api/admin/trips/{tripId}` now accepts `slug`. Changing a trip's slug automatically creates a permanent redirect from `/destinations/{oldSlug}` to `/destinations/{newSlug}` and collapses chains. Leads and `trip_cards` blocks that used the old slug are updated.
- `GET /sitemap.xml` excludes trips and pages with `seoNoindex = true` and includes published non-noindex `LANDING` (`/p/{slug}`) and `ARTICLE` (`/journal/{slug}`) pages, plus `/journal` when it has articles.

### Content pages (landing pages & blog articles)

Block types: `heading`, `paragraph`, `list`, `image`, `quote`, `trip_cards`, `cta`. Plain text only (HTML tags are rejected with `422`); links and image URLs must be `https://` or a site-internal `/path` (`javascript:`, `data:`, `vbscript:`, and `//host` are refused).

| Method | Path | Role | Success | Response | Notes |
| --- | --- | --- | --- | --- | --- |
| GET | `/api/admin/pages?kind=&status=` | `content_manager` | 200 | `AdminContentPageResponse[]` | Filter by `LANDING`/`ARTICLE` and `DRAFT`/`PUBLISHED` |
| POST | `/api/admin/pages` | `content_manager` | 201 / 409 / 422 | `AdminContentPageResponse` | Slug unique per kind |
| GET | `/api/admin/pages/{pageId}` | `content_manager` | 200 / 404 | `AdminContentPageResponse` | Single page |
| PATCH | `/api/admin/pages/{pageId}` | `content_manager` | 200 / 404 / 409 / 422 | `AdminContentPageResponse` | Explicit `null` rejected for NOT NULL fields. Renaming a published page creates a redirect |
| DELETE | `/api/admin/pages/{pageId}` | `content_manager` | 204 / 404 | — | Audited |
| GET | `/api/public/articles` | None | 200 | `PublicContentPageSummary[]` | Published articles inside their `publishAt` window |
| GET | `/api/public/pages/{kind}/{slug}` | None | 200 / 404 | `PublicContentPageDetail` | `404` for drafts or future `publishAt` |

### Redirects

Site-internal paths only; no external targets, no `/admin` or `/api` prefixes, no self-loops, chains, or multi-step loops (checked in both directions on save). The website asks for a redirect only when a page is not found, so a real page always wins.

| Method | Path | Role | Success | Response | Notes |
| --- | --- | --- | --- | --- | --- |
| GET | `/api/admin/redirects` | `content_manager` | 200 | `RedirectResponse[]` | Ordered by `fromPath` |
| POST | `/api/admin/redirects` | `content_manager` | 201 / 409 / 422 | `RedirectResponse` | `permanent` defaults to `true` |
| PATCH | `/api/admin/redirects/{redirectId}` | `content_manager` | 200 / 404 / 409 / 422 | `RedirectResponse` | Checks chains and loops |
| DELETE | `/api/admin/redirects/{redirectId}` | `content_manager` | 204 / 404 | — | Audited |
| GET | `/api/public/redirects/resolve?path=` | None | 200 / 404 | `{ fromPath, toPath, permanent }` | Normalizes trailing slash |

### Media library

Every public image upload through `POST /api/admin/uploads/carousel-image` and `POST /api/admin/upload-url` (public image MIME types only; never private prefixes) creates a `media_assets` row. With presigned uploads the row is written when the URL is issued, so an abandoned upload leaves an entry that can be deleted.

| Method | Path | Role | Success | Response | Notes |
| --- | --- | --- | --- | --- | --- |
| GET | `/api/admin/media?tag=&search=&contentType=&limit=&offset=` | `content_manager`, `operations_manager` | 200 | `MediaAssetResponse[]` | Newest first |
| GET | `/api/admin/media/{assetId}` | `content_manager`, `operations_manager` | 200 / 404 | `MediaAssetResponse` | Single asset |
| PATCH | `/api/admin/media/{assetId}` | `content_manager`, `operations_manager` | 200 / 404 / 422 | `MediaAssetResponse` | Edit `altText`, `tags` and the focal point. `focalX` and `focalY` (0–1) are sent together; `null` for both returns to the centre |
| GET | `/api/admin/media/{assetId}/usage` | `content_manager`, `operations_manager` | 200 / 404 | `MediaUsageResponse` | Finds the image in every text and JSON field of settings, trips, social gallery, content pages and brochure presets |
| DELETE | `/api/admin/media/{assetId}` | `content_manager`, `operations_manager` | 204 / 404 / 409 / 502 | — | `409` with usage list when still referenced; deletes storage object first and keeps the DB row if storage delete fails |

### Brochure presets

| Method | Path | Role | Success | Response | Notes |
| --- | --- | --- | --- | --- | --- |
| GET | `/api/admin/brochure-presets` | `content_manager`, `operations_manager` | 200 | `BrochurePresetResponse[]` | Ordered by name |
| POST | `/api/admin/brochure-presets` | `content_manager`, `operations_manager` | 201 / 409 / 422 | `BrochurePresetResponse` | `config` validated by `AdminBrochureRequest`. One customer's details (name, custom price, dates, group size, note, validity) are removed |
| PATCH | `/api/admin/brochure-presets/{presetId}` | `content_manager`, `operations_manager` | 200 / 404 / 409 / 422 | `BrochurePresetResponse` | Rename or update config |
| DELETE | `/api/admin/brochure-presets/{presetId}` | `content_manager`, `operations_manager` | 204 / 404 | — | Audited |

### Brochure drafts

Unfinished studio work, saved per trip and shared between staff. At most 30 per trip.

| Method | Path | Role | Success | Response | Notes |
| --- | --- | --- | --- | --- | --- |
| GET | `/api/admin/trips/{tripId}/brochure-drafts` | `content_manager`, `operations_manager` | 200 / 404 | `BrochureDraftResponse[]` | Newest first |
| POST | `/api/admin/trips/{tripId}/brochure-drafts` | `content_manager`, `operations_manager` | 201 / 404 / 409 / 422 | `BrochureDraftResponse` | `name` and `config` (an `AdminBrochureRequest`) |
| PUT | `/api/admin/trips/{tripId}/brochure-drafts/{draftId}` | `content_manager`, `operations_manager` | 200 / 404 / 409 / 422 | `BrochureDraftResponse` | Send the `version` you loaded; `409` when someone else saved first |
| DELETE | `/api/admin/trips/{tripId}/brochure-drafts/{draftId}` | `content_manager`, `operations_manager` | 204 / 404 | — | |
| GET | `/api/admin/trips/{tripId}/brochure-links` | `content_manager`, `operations_manager` | 200 / 404 | `BrochureLinkResponse[]` | Newest 50 with state, visits and downloads. Never returns the link itself |
| POST | `/api/admin/trips/{tripId}/brochure-links` | `content_manager`, `operations_manager` | 201 / 403 / 404 / 409 / 422 / 503 | `BrochureLinkCreatedResponse` | `config`, `validDays` (1–90, default 14), optional `leadId` (not for `content_manager`). Freezes the PDF in private storage. `path` is returned once |
| DELETE | `/api/admin/trips/{tripId}/brochure-links/{linkId}` | `content_manager`, `operations_manager` | 204 / 404 | — | The link stops at once |
| POST | `/api/brochure-links/open` | Public, rate limited | 200 / 404 / 429 | `PublicBrochureLinkResponse` | `{token}` in the body. Reloads within 30 minutes count as one visit |
| POST | `/api/brochure-links/pdf` | Public, rate limited | 200 / 404 / 429 / 503 | `application/pdf` | Unknown, expired and stopped links give the same 404 |

The PDFs of expired and stopped links are deleted by the reservation worker; the counts stay.
`AdminBrochureRequest` also takes `audience` (`retail`, `college`, `corporate`, `private`),
`clientLogoUrl`, and `priceTiers` (up to 6 of `minPeople`, `priceInr`, smallest group first; not
together with `customPriceInr`). With `groupSize`, the matching tier sets the printed total.

After migration `af321bdec672`, draft responses include `history` with at
most five previous configurations, newest first. Each has `version`, `savedAt`
and `config`. Previewing a revision is local. Restoring it uses the normal
PUT with the current version and the selected configuration. This restores
design, client and quote fields against today's CMS content. These snapshots
can contain customer data and are removed when the draft is deleted.

QR codes in brochures are already rendered using `segno` (`booking_qr_data_uri` in `app/services/brochure/renderer.py`).

### Customer portal & change requests

| Method | Path | Role | Success | Response | Notes |
| --- | --- | --- | --- | --- | --- |
| POST | `/api/public/portal/sessions` | None | 200 / 401 / 429 | `{ token, expiresInSeconds, publicReference }` | Verifies `{ publicReference, email }`; rate-limited per IP (10/15m) and per reference (5/15m); returns identical `401` message for every failure. Token TTL 30 min, purpose-bound |
| GET | `/api/public/portal/trips` | Portal Bearer token | 200 / 401 | `PortalTripSummary[]` | Bookings where lead email **and** normalised phone match the verified booking, with per-booking `shareToken` and all its `changeRequests`, newest first, with the staff reply. Unpaid expired holds are left out |
| POST | `/api/public/portal/bookings/{publicReference}/change-requests` | Portal Bearer token | 201 / 401 / 404 / 409 / 422 | `ChangeRequestResponse` | Kind: `DATE_CHANGE\|CANCELLATION\|DETAILS\|OTHER`, message 1–1000 chars. `CONFIRMED` or `PARTIALLY_REFUNDED` bookings before the departure day only; max one `OPEN` per kind. Notifies ops |
| GET | `/api/public/portal/bookings/{publicReference}/change-requests` | Portal Bearer token | 200 / 401 / 404 | `ChangeRequestResponse[]` | Customer sees status and `staffNote` as the team's reply |
| GET | `/api/admin/change-requests?status=&kind=&bookingId=` | `operations_manager` | 200 | `AdminChangeRequestResponse[]` | Open first, then newest; at most 200 |
| PATCH | `/api/admin/change-requests/{requestId}` | `operations_manager` | 200 / 404 / 422 | `AdminChangeRequestResponse` | Updates `status` (`APPROVED\|DECLINED\|DONE`) and `staffNote` (the customer sees it). Does not alter the booking itself; staff handle transfer/refund separately. Audited |

`GET /api/admin/attention` adds `change_requests` (`high`, tab `bookings`) for `operations_manager` when any change requests are `OPEN`.

## Booking rules fixed in the 2026-12 audit

- **Proof of ownership:** every `/api/public/bookings/{ref}/...`, payment and certificate call accepts `X-Booking-Token` or `X-Booking-Email`. The `token` and `email` query parameters still work for older links.
- **Unpaid holds:** one customer (email or phone) can keep at most `MAX_OPEN_HOLDS_PER_CUSTOMER` (3) unpaid reservations open; the next one returns 409.
- **Confirming by hand:** moves the held seats to booked and shows the unpaid amount as balance due. An online payment that lands later pays that balance.
- **Partly refunded bookings** still travel: they can be paid, edited, checked in, moved, completed or cancelled.
- **Refund after cancelling:** allowed. The booking stays `CANCELLED` and its seats are not released a second time.
- **Deleting a trip** switches off promo codes that were limited to that trip alone.

## Analytics, saved reports & internal automations

### Analytics & saved reports

All date buckets and range boundaries use India Standard Time (`Asia/Kolkata`). Money totals come strictly from `CAPTURED` payments (`capturedAt`) and `PROCESSED` refunds (`processedAt`). Empty groups return zeros; percentages are `null` when the base is `0`. Average booking value is the booked total divided by the number of bookings made in the period, not the cash received. Top trips also list trips whose only movement was a payment or refund when money is visible.

| Method | Path | Role | Success | Response | Notes |
| --- | --- | --- | --- | --- | --- |
| GET | `/api/admin/analytics?from=&to=&compare=previous\|none` | `operations_manager`, `finance_manager` | 200 / 422 | `AnalyticsResponse` | Max 366 days; groups by `day` (≤62 days) or `month` (>62 days). Money fields are returned only when `moneyVisible` is `true` (`super_admin`, `finance_manager`, or `can_manage_expenses` override). `attribution` follows enquiries created in the range, by first-contact channel: opened brochure (private links only), quoted, opened, accepted, booked and net captured money. Each enquiry counts once per step. A booking is credited to its own enquiry, or its quotation's, when made within `windowDays` (90). Bookings with no enquiry are reported as `unknown…`. `brochureDownloads` is an anonymous total and is never joined to customers |
| GET | `/api/admin/analytics/export.xlsx?from=&to=&compare=previous\|none` | `operations_manager`, `finance_manager` | 200 / 422 | `.xlsx` workbook | Formula-sanitized multi-sheet export (`Summary`, `Series`, `Sources`, `Leads`, `Enquiry to revenue`, `Occupancy`, `Top Trips`). Omits money columns when `moneyVisible` is `false` |
| GET | `/api/admin/analytics/saved-reports` | `operations_manager`, `finance_manager` | 200 | `SavedReportResponse[]` | Private to the calling admin |
| POST | `/api/admin/analytics/saved-reports` | `operations_manager`, `finance_manager` | 201 / 409 / 422 | `SavedReportResponse` | Validated `config` JSON; max 20 per admin (`409` on overflow) |
| DELETE | `/api/admin/analytics/saved-reports/{reportId}` | `operations_manager`, `finance_manager` | 204 / 404 | — | Owner only |

### Internal automations

Rules support only six triggers (`LEAD_STALE`, `FOLLOWUP_OVERDUE`, `DEPARTURE_IN_DAYS`, `BALANCE_DUE_IN_DAYS`, `BOOKING_CONFIRMED`, `WAITLIST_SEATS_FREE`) and three safe internal actions (`CREATE_TASK`, `NOTIFY_STAFF`, `ADD_CUSTOMER_TAG`), enforced by both Pydantic enums and database `CHECK` constraints. Refunds, role changes, pricing/finance edits, and customer messages are impossible by design.

| Method | Path | Role | Success | Response | Notes |
| --- | --- | --- | --- | --- | --- |
| GET | `/api/admin/automations/meta` | `operations_manager` | 200 | `AutomationMetaResponse` | Trigger/action metadata, `lastRunAt` (last time the worker checked any rule, even with nothing to do), and `recommendedInterval` |
| GET | `/api/admin/automations/rules` | `operations_manager` | 200 | `AutomationRuleResponse[]` | Lists rules (read-only for ops) |
| POST | `/api/admin/automations/rules` | `super_admin` | 201 / 404 / 422 | `AutomationRuleResponse` | `isActive` defaults to `false`. Forbidden actions return `422`. Audited |
| PATCH | `/api/admin/automations/rules/{ruleId}` | `super_admin` | 200 / 404 / 422 | `AutomationRuleResponse` | Activating sets `activatedAt` so `BOOKING_CONFIRMED` never backfills older bookings; changing the trigger of an active rule resets it too. A suspended assignee does not block pausing. Audited |
| DELETE | `/api/admin/automations/rules/{ruleId}` | `super_admin` | 204 / 404 | — | Cascades to `automation_runs`. Audited |
| POST | `/api/admin/automations/rules/{ruleId}/dry-run` | `operations_manager` | 200 / 404 | `AutomationDryRunResponse` | Previews what the next pass would act on (handled subjects are left out), max 200, with zero DB writes |
| GET | `/api/admin/automations/runs?rule_id=&status=&limit=` | `operations_manager` | 200 | `AutomationRunResponse[]` | Run history (`DONE`, `FAILED`, `SKIPPED`), newest first, max 200 |

**Scheduling the worker:** Automations do **not** run inside HTTP requests. Schedule the standalone idempotent worker every **5 to 10 minutes**:

```bash
python -m app.workers.automations
```

Each pass claims subjects by inserting `automation_runs` with a unique `dedupe_key` (`rule_id` + subject + occurrence), isolates action failures in savepoints, retries `FAILED` runs up to 3 attempts with exponential backoff, caps execution at 200 actions per pass, and is safe when two worker processes run concurrently.

- A retry is `SKIPPED` when the lead was closed, the booking cancelled or paid, or the departure closed meanwhile.
- A stale lead counts again only after it was updated and went quiet once more. Waitlist rules act at most once per departure per day.
- Notifications never contain customer names. They open the lead, booking or departure only for staff who may see it; trek leaders are told only about departures they lead.
- Tasks for a suspended person are created unassigned. Tags follow the customer rules (24 characters, 10 per customer) and need a lead or booking trigger.

## WhatsApp Desk drafts, payment link & payment proof

### Server-side WhatsApp Desk drafts

Drafts are stored in PostgreSQL (`desk_drafts`), never in browser storage, hold no seats, and expire 7 days after the last save. Drafts are strictly owner-only for every role, including `super_admin` (`404` otherwise). Each admin may keep up to 20 active drafts (`409` on overflow). Expired drafts are purged whenever the owner lists/creates and by `app.workers.reservation_expiry`. Audit logs record only IDs, never draft payloads.

| Method | Path | Role | Success | Response | Notes |
| --- | --- | --- | --- | --- | --- |
| GET | `/api/admin/desk/drafts` | `operations_manager`, `trek_leader` | 200 | `DeskDraftResponse[]` | Purges caller's expired drafts first; returns newest-updated first |
| POST | `/api/admin/desk/drafts` | `operations_manager`, `trek_leader` | 201 / 404 / 409 / 422 | `DeskDraftResponse` | Validates `batchId` exists if provided; locks owner row to enforce max 20 |
| PUT | `/api/admin/desk/drafts/{draftId}` | `operations_manager`, `trek_leader` | 200 / 404 / 422 | `DeskDraftResponse` | Owner only; resets `expiresAt` to +7 days |
| DELETE | `/api/admin/desk/drafts/{draftId}` | `operations_manager`, `trek_leader` | 204 / 404 | — | Owner only |

### Balance payment link sharing

`GET /api/admin/online-booking` and `PUT /api/admin/online-booking` now include `razorpayConfigured` (boolean; keys themselves are never returned). The UI disables/explains payment link sharing when `razorpayConfigured` is `false`.

| Method | Path | Role | Success | Response | Notes |
| --- | --- | --- | --- | --- | --- |
| POST | `/api/admin/bookings/{bookingId}/payment-link-shared` | `operations_manager`, `finance_manager`, `trek_leader` | 200 / 404 / 409 | `PaymentLinkSharedResponse` | Requires `CONFIRMED`/`PARTIALLY_REFUNDED`, `balanceDueInr > 0`, and Razorpay configured (`409` otherwise). Trek leaders scoped to coordinated batches (`404`). Logs `booking.payment_link_shared` audit/timeline entry without phone or name; never marks paid |

### Private offline payment proof

Staff can attach one JPEG, PNG, WebP, or PDF (max 5 MB) to any captured `offline_*` payment using the private S3 upload pipeline (`POST /api/admin/upload-url` with `category: "payment_proof"`). Allowed roles: `super_admin`, `operations_manager`, `finance_manager`, `trek_leader` (trek leaders scoped to coordinated batches).

| Method | Path | Role | Success | Response | Notes |
| --- | --- | --- | --- | --- | --- |
| PUT | `/api/admin/bookings/{bookingId}/payments/{paymentId}/proof` | `operations_manager`, `finance_manager`, `trek_leader` | 200 / 404 / 409 / 413 / 422 | `PaymentProofResponse` | Verifies object key pattern and runs S3 HEAD check (existence, MIME, ≤5 MB). Offline payments only (`409` for Razorpay). Replacing is allowed and audited (`payment.proof_replaced`); old object left for lifecycle cleanup |
| GET | `/api/admin/bookings/{bookingId}/payments/{paymentId}/proof-url` | `operations_manager`, `finance_manager`, `trek_leader` | 200 / 404 / 503 | `IdPhotoViewUrlResponse` | Short-lived presigned GET URL; audited as `payment.proof_viewed`. Never public or returned in customer responses |

`GET /api/admin/bookings/{bookingId}/payments` adds `isOffline` and `hasProof` to each payment line (never `proofObjectKey`). `AdminBookingSummaryResponse` adds `latestOfflinePaymentId` and `latestOfflinePaymentHasProof` for immediate post-booking proof attachment.

## Staff availability, reimbursements & notification preferences

### Staff availability (time off)

Table `staff_time_off` stores unavailable date ranges (`endDate >= startDate`, max 60 days, not more than 365 days ahead, optional `note` max 160 chars). Overlapping entries for the same staff member return `409`. All mutations write an `AuditLog` entry without note text.

| Method | Path | Role | Success | Response | Notes |
| --- | --- | --- | --- | --- | --- |
| GET | `/api/admin/availability/mine?from=&to=` | Any authenticated admin | 200 | `StaffTimeOffResponse[]` | Own time off entries only |
| POST | `/api/admin/availability/mine` | Any authenticated admin | 201 / 409 / 422 | `StaffTimeOffResponse` | Add own time off |
| PATCH | `/api/admin/availability/mine/{entryId}` | Any authenticated admin | 200 / 404 / 409 / 422 | `StaffTimeOffResponse` | Edit own time off |
| DELETE | `/api/admin/availability/mine/{entryId}` | Any authenticated admin | 204 / 404 | — | Delete own time off |
| GET | `/api/admin/availability?from=&to=` | `operations_manager`, `super_admin` | 200 / 422 | `AvailabilityBoardResponse` | Max 62-day window (defaults to 14 days from today IST); returns each active staff member's time off and coordinated departures |
| POST | `/api/admin/availability` | `operations_manager`, `super_admin` | 201 / 404 / 409 / 422 | `StaffTimeOffResponse` | Add time off for any active staff member |
| DELETE | `/api/admin/availability/{entryId}` | `operations_manager`, `super_admin` | 204 / 404 | — | Delete any time off entry |
| GET | `/api/admin/batches/{batchId}/coordinator/check?coordinatorId=` | `operations_manager`, `super_admin` (`can_manage_batches`) | 200 / 404 | `CoordinatorWarning[]` | Pre-check overlap (`overlap_batch`) and time-off (`time_off`) warnings before saving |

`PUT /api/admin/batches/{batchId}/coordinator` warns and never blocks, returning both `warnings: string[]` and typed `warningItems: CoordinatorWarning[]`.

`GET /api/admin/attention` includes `coordinator_on_leave` (`severity: "high"`, `tab: "departures"`) for non-cancelled departures in the next 7 days whose coordinator has overlapping time off.

### Expense reimbursements

`FinanceEntry` (`EXPENSE` or `OVERHEAD` only; `MARGIN` rejected with `422`) supports optional `paidByAdminId`, `reimbursedAt`, `reimbursedByAdminId`, `reimbursementMethod` (`CASH`, `UPI`, `BANK_TRANSFER`), and `reimbursementReference` (max 120 chars).

- Finance managers and super admins may pick any active staff member as `paidByAdminId`; other staff who can log expenses may only set themselves, and may not change or clear someone else's `paidByAdminId` (`403` otherwise). Sending the unchanged value is always allowed.
- Reimbursed entries cannot be edited, deleted, or rejected (`409`).
- Rejected entries are never counted as owed.
- Reimbursing does not alter expense totals or P&L net profit (the expense is already counted when approved).

| Method | Path | Role | Success | Response | Notes |
| --- | --- | --- | --- | --- | --- |
| GET | `/api/admin/reimbursements/staff` | `operations_manager`, `finance_manager`, `super_admin` (`can_manage_expenses`) | 200 | `ReimbursementStaffOption[]` | Finance/super see all active staff; others see only themselves |
| GET | `/api/admin/reimbursements?state=open\|paid\|all` | Any authenticated admin | 200 | `ReimbursementsListResponse` | Finance/super see all + per-person totals; others see only their own |
| POST | `/api/admin/reimbursements/pay` | `finance_manager`, `super_admin` | 200 / 404 / 409 / 422 | `ReimbursementPayResponse` | Locks rows in `id` order; all-or-nothing; `APPROVED` and unpaid only; one person per call; finance cannot pay their own (`409`); super admin may. Audited (`reimbursement.paid`) and sends locked `reimbursement.paid` notification |

### Notification preferences

Table `admin_notification_prefs` stores per-admin muted kinds (`muted_kinds` JSON list). Unknown kinds are ignored. Locked kinds (`task.assigned`, `reimbursement.paid`, `security`) can never be muted. `notify()` accepts a prefetched `muted_by_admin` map so loops execute zero extra queries per recipient.

| Method | Path | Role | Success | Response | Notes |
| --- | --- | --- | --- | --- | --- |
| GET | `/api/admin/notifications/preferences` | Any authenticated admin | 200 | `NotificationPreferencesResponse` | Returns only kinds the caller's role can receive, with `locked` and `enabled` flags |
| PUT | `/api/admin/notifications/preferences` | Any authenticated admin | 200 | `NotificationPreferencesResponse` | Body `{ mutedKinds: string[] }`. Ignores unknown kinds and never mutes locked kinds. Audited |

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
`round((captured - refunded) * invoice_tax / invoice_total)` is subtracted from `netProfitPaise`.
A month that only refunds an earlier month's payment shows a negative tax share.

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

## Travel credit, moving seats and gear handover

| Method | Path | Who | Notes |
|---|---|---|---|
| GET, PUT | `/api/admin/travel-credit-settings` | ops, finance; PUT super admin | `{ enabled, validMonths }`. Off by default |
| GET | `/api/admin/travel-credits` | ops, finance | Credits with the total still owed |
| POST | `/api/admin/travel-credits/{id}/cancel` | refund permission | Body `{ reason }` |
| GET, POST | `/api/admin/bookings/{id}/travel-credits` | ops, finance; POST refund permission | POST gives credit for a cancellation. Required `Idempotency-Key` |
| POST | `/api/admin/bookings/{id}/travel-credits/redeem` | ops, finance | `{ creditId, amountInr }`. Required `Idempotency-Key` |
| POST | `/api/admin/bookings/{id}/travel-credits/restore` | ops, finance | `{ creditId }`. Takes the credit off the booking |
| POST | `/api/admin/bookings/{id}/moves/preview` | ops | Figures only |
| POST | `/api/admin/bookings/{id}/moves` | ops | Required `Idempotency-Key`. Moves seats to another departure, also of another trek |
| POST | `/api/admin/bookings/{id}/cancellations/{cancellationId}/return-moved-money` | refund permission | Sends moved money back to the booking where it was paid |
| GET, PUT | `/api/admin/bookings/{id}/gear` | ops, trek leader (own departures) | Handover status per gear line |

- When part of a group moves, paid money moves in proportion to the price of those seats. Gear and
  an earlier cancellation charge stay paid on the first booking.
- Confirming sends the previewed figures back. If they changed meanwhile, the answer is 409.

## Live seats on the trek page

- `GET /api/public/trips/{slug}` returns `availabilityVersion`.
- `GET /api/public/trips/{slug}/availability?since={version}` answers `{ "version" }` as soon as public seats, prices, dates or the trek itself change, or after about 10 seconds with the same version. When the version differs, load the trek again.
- Each server process runs one small query a second for all waiting pages, and none when nobody waits. Above 500 waiting pages per process the answer is 503 `live_updates_busy`; the page then checks every 20 seconds. A proxy in front of the API must allow requests of at least 15 seconds.

## Refund rules for customers

- `GET /api/public/trips/{slug}/refund-rules`: the policy in force, or `null`.
- `POST /api/public/bookings` takes `acceptedPolicyId`. While a policy is in force and the id is
  missing or old, the answer is 409 with code `refund_policy_not_accepted`.

## Insights

| Method | Path | Who |
|---|---|---|
| GET, PUT | `/api/admin/insights-settings` | super admin |
| GET | `/api/admin/insights/projections` | ops, finance (expense permission) |
| GET, PUT | `/api/admin/batches/{batchId}/cost-estimates` | ops, finance (expense permission) |
| GET | `/api/admin/insights/today` | ops, finance (`money` is null for ops) |
| GET | `/api/admin/insights/demand` | ops, finance |
| GET | `/api/admin/insights/waitlist-matches`, `/lead-priorities`, `/follow-ups` | ops |

`today` counts by the Indian calendar day. Money is captured payments and processed refunds in paise. Seats cover departures in the next 30 days, without cancelled departures or blocked seats. `groups` covers enquiries from an organization or for 21 or more people, and sent quotes that have not expired.

Each follow-up also carries `bookingId`, `customerId` (the surviving profile), `leadId`, `canWhatsapp`, `consentNote`, `templateVars` (`name`, `trip`, `date`, `reference`) and `lastMessagedAt` (the newest message logged with that purpose). Abandoned checkouts without consent stay in the list with `canWhatsapp: false` so staff can call. Kinds also include `BALANCE_REMINDER` (an overdue or next instalment within `balanceReminderDays`, or the balance when the departure is that close; `templateVars.balance`), `ROSTER_REMINDER` (travellers without name and ID within `rosterReminderDays` of departure) and `DEPARTURE_UPDATE` (within `departureUpdateDays`). The three new `InsightsConfig` fields default to 7, 14 and 2 days; at most 300 bookings per list.
| GET | `/api/admin/finance/review`, `/api/admin/finance/cash-flow` | finance |
| GET | `/api/admin/batches/{batchId}/leader-suggestions` | ops |
| GET | `/api/admin/data-quality` | ops, content |

Super admins may use all of them. Everything is calculated when asked and only suggests: none of
these routes changes a price, seat count, refund or message. Formulas are in
[the admin intelligence plan](../admin_intelligence_4_master_plan.md).

## Safety and operations (Upgrade 4.1)

### Waivers

Off until a super admin publishes a text. Published versions are never edited. A new version replaces the old one, and earlier signatures still count. A changed name, a change between adult and minor, or a move to another departure needs a new signature. Signed copies are kept.

| Endpoint | Who | Purpose |
| --- | --- | --- |
| `GET /admin/waivers` | Ops, super admin | Versions, with signature counts |
| `POST /admin/waivers`, `PUT` or `DELETE /admin/waivers/{id}` | Super admin | Drafts only |
| `POST /admin/waivers/{id}/publish`, `/retire` | Super admin | Switch a version on or off |
| `GET /admin/bookings/{id}/waivers` | Ops, the departure's leader | The text and who has signed |
| `POST /admin/bookings/{id}/travelers/{travelerId}/waiver` | Ops, the departure's leader | Sign on the staff member's device, until the trek ends |
| `GET /admin/bookings/{id}/travelers/{travelerId}/waiver.pdf` | Ops, the departure's leader | Signed copy |
| `GET /public/bookings/{ref}/waivers` | Booking holder | The text and who has signed |
| `POST /public/bookings/{ref}/travelers/{travelerId}/waiver` | Booking holder | Sign, up to the start date |
| `GET /public/bookings/{ref}/travelers/{travelerId}/waiver.pdf` | Booking holder | Signed copy |

Sign body: `waiverId`, `agreed: true`, `signerName`, `signatureKind` (`DRAWN` or `TYPED`), `strokes` (flat `[x, y, ...]` lines on a 1000 x 400 canvas), and when needed `dateOfBirth`, `guardianRelationship` and `guardianPhone`. Adults sign with the name on the booking. Error codes: `date_of_birth_required`, `guardian_required`, `signer_mismatch`. While a waiver is published, readiness has a mandatory `waivers_signed` check.

### Emergency contacts

Every contact now has a `relationship`. `POST /public/bookings` with named travellers needs the lead's contact name, phone and relationship. The others add theirs on the booking pass. Readiness counts travellers, not bookings, so a departure is not ready until each one has a contact. The safety profile no longer copies the lead's contact to everyone.

### ID photo deletion

`python -m app.workers.id_photo_retention`, once a day. See `docs/deployment/app-requirements.md`.

### Gear in cancellations

Cancelling a whole booking gives back all uncollected gear at full price, whatever the fare's refund percentage. Gear counts as uncollected when it is marked `NOT_ISSUED`, or when nobody recorded it and the trek has not started. Handed-over gear stays charged. A no-show follows the policy. For part of a group, staff choose the gear. The preview adds `cancelledGear`, `gearValueInr` and `gearChargeInr`. Nothing is paid out until staff make the refund.

### Invoice signature and stamp

Super admin only: `POST /admin/billing/images/{SIGNATURE|STAMP}` (multipart `file`, up to 2 MB) and `GET /admin/billing/images/{id}`. Images are stored in the database, never in public media. Save the id in `PUT /admin/billing/settings` as `signatureImageId` or `stampImageId`, with optional `signatoryName` and `signatoryTitle`. Only documents issued after that carry them, and drafts never do.

### Seat holds (group reservations)

All routes live under `/api/admin/seat-holds` with an admin bearer token and camelCase JSON. Each response returns a `SeatHold` object (`id`, `batchId`, `batchCode`, `tripTitle`, `startDate`, `label`, `seats`, `status`: `ACTIVE` \| `RELEASED` \| `EXPIRED` \| `CONVERTED`, `expiresAt`, `minutesLeft`, `leadId`, `quotationId`, `note`, `createdByAdminId`, `closedAt`, `convertedBookingId`, `createdAt`, `updatedAt`).

| Method | Path | Success | Body / Query | Response |
| --- | --- | --- | --- | --- |
| GET | `/api/admin/seat-holds` | 200 | Query: optional `batchId`, `status` | `SeatHold[]` |
| POST | `/api/admin/seat-holds` | 201 | `{ batchId, label, seats, expiresAt, leadId?, quotationId?, note? }` | `SeatHold` |
| POST | `/api/admin/seat-holds/{id}/extend` | 200 | `{ expiresAt }` (ISO timestamp) | `SeatHold` |
| POST | `/api/admin/seat-holds/{id}/release` | 200 | `{ reason }` (3–200 chars) | `SeatHold` |

Listing is for `super_admin`, `operations_manager` and `finance_manager` (trek leaders get 403). Create, extend and release need batch management (`operations_manager` or the `MANAGE_BATCHES` override). Holds add to the batch's `blockedSeats`, so public seat counts drop at once. A hold must end in the future, at most 30 days ahead and no later than 00:00 IST on the start date. A hold past its `expiresAt` cannot be extended or converted, even before the expiry worker marks it `EXPIRED`. Moving a departure's start earlier than an active hold's end is refused with 409.

Offline booking (`POST /api/admin/bookings/offline`) accepts an optional `seatHoldId` to convert an active hold into the booking. This needs batch management and access to the batch. The held seats return to the pool inside the same locked transaction, the hold becomes `CONVERTED`, and an idempotent replay leaves it untouched.

### Roster revision (stale save protection)

`AdminBookingSummary` and the public booking response carry `rosterRevision`. It goes up on every change to a booking's travellers: roster saves, safety profile, emergency contacts, invitation completions, forest-permit toggles, waiver birth dates, seat cancellations, moves and swaps. Editors send back the value they loaded as `expectedRosterRevision` on:

- `PATCH /api/admin/bookings/{bookingId}/roster`
- `PUT /api/public/bookings/{reference}/roster`
- `PUT /api/public/bookings/{reference}/safety-profile`

A different value returns **409** with code `roster_stale`; reload the booking and try again. These three routes keep working without the field for older clients. The swap route below requires it.

### Traveller substitution

| Method | Path | Auth | Success | Notes |
| --- | --- | --- | --- | --- |
| POST | `/api/admin/bookings/{bookingId}/travelers/{travelerId}/substitute` | Bearer: `operations_manager` (and super admin), batch access | 200 `AdminBookingSummaryResponse` / 403 / 404 / 409 / 422 | Body `{ fullName, phone?, dob?, gender?, reason (3–200), expectedRosterRevision }`. The old traveller is retired (no refund) and keeps their waiver, ID photo and links; the new person starts with nothing signed. Old invitation and pay links are revoked; an active split share moves to the new person. 409 when stale, within `SUBSTITUTION_CUTOFF_HOURS` (default 24) of 00:00 IST on the start date, after check-in or no-show, when a certificate exists, or while a share payment is authorizing or a share checkout opened in the last 30 minutes. `no-store` |
| GET | `/api/admin/bookings/{bookingId}/substitutions` | same | 200 `[{ id, oldTravelerId, newTravelerId, oldName, newName, reason, adminName, createdAt }]` | Newest first; names only, no ID numbers or phones; the hidden platform admin is never named |

### Organizations (colleges and companies)

Read routes: `operations_manager`, `finance_manager` (and super admin). Write routes: `operations_manager` (and super admin). Trek leaders and content managers get 403. All responses are `no-store`.

| Method | Path | Success | Notes |
| --- | --- | --- | --- |
| GET | `/api/admin/organizations?q=&kind=` | 200 `[OrganizationSummary]` | `{ id, name, kind (COLLEGE/COMPANY), city, leadCount, quotationCount, bookingCount, createdAt }`; up to 100, by name |
| GET | `/api/admin/organizations/suggest?name=&kind=&city=` | 200 `[OrganizationSummary]` | Likely duplicates: same normalised name and type; a different city is not a duplicate |
| POST | `/api/admin/organizations` | 201 `OrganizationSummary` / 409 `organization_duplicate` | Body `{ name, kind, city?, notes?, confirmNew? }`. Send `confirmNew: true` after staff confirm it is a different client |
| GET | `/api/admin/organizations/{id}` | 200 `OrganizationDetail` / 404 | Adds `notes`, `bookings[]`, `seatsBooked` (CONFIRMED and PARTIALLY_REFUNDED only), `capturedPaise`, `refundedPaise` (PROCESSED refunds, reported apart) |
| PATCH | `/api/admin/organizations/{id}` | 200 `OrganizationDetail` / 409 `organization_duplicate` | Body `{ name?, city?, notes?, confirmNew? }`; a rename into an existing name needs `confirmNew` |
| PUT | `/api/admin/leads/{id}/organization` | 204 / 404 | Body `{ organizationId \| null }` |
| PUT | `/api/admin/quotations/{id}/organization` | 204 / 404 / 409 | 409 when the quote's active booking belongs to another organization |
| PATCH | `/api/admin/bookings/{id}/coordinator` | 200 `AdminBookingSummaryResponse` / 404 / 409 / 422 | Body `{ organizationId?, coordinatorName?, coordinatorPhone?, coordinatorEmail? }`; the coordinator is never added as a traveller; 409 when the booking's quotation belongs to another organization. The audit log records field names, never contact values |

| GET | `/api/admin/organizations/{id}/timeline` | 200 `[OrganizationTimelineEvent]` / 404 | Newest first, up to 200: `{ at, kind (NOTE/ENQUIRY/QUOTATION/QUOTATION_ACCEPTED/BOOKING/PAYMENT), title, detail, channel, adminName, leadId, quotationId, bookingId }`. Enquiries show channel and headcount only, never names or phones. Payments are captured ones. The hidden platform admin is never named |
| POST | `/api/admin/organizations/{id}/notes` | 201 `OrganizationTimelineEvent` / 404 / 409 / 422 | Write guard. Body `{ channel (WHATSAPP/INSTAGRAM/CALL/EMAIL/MEETING/OTHER), summary (2–1000), leadId?, bookingId? }`; 409 when the lead or booking belongs to another organization. The audit log records the channel only |

`POST /api/admin/bookings/offline` also accepts `organizationId`, `coordinatorName`, `coordinatorPhone` and `coordinatorEmail`. The organization is the explicit choice, else the accepted quotation's, else the enquiry's; an explicit choice that contradicts the quotation is 409, and a trek leader sending `organizationId` gets 403. A replay of the same `Idempotency-Key` with a different organization or coordinator is 409. Booking responses include `organizationId` and the coordinator fields; quotation and lead responses include `organizationId`.

### Payment schedule (instalments)

Auth: `operations_manager`, `finance_manager` (and super admin). Trek leaders and content managers get 403. Responses are `no-store`. Amounts are whole rupees.

| Method | Path | Success | Notes |
| --- | --- | --- | --- |
| GET | `/api/admin/bookings/{bookingId}/payment-schedule` | 200 `PaymentScheduleResponse` / 404 | `{ bookingId, revision, state (NONE/OK/NEEDS_REVIEW/NOT_ELIGIBLE), reviewReasons[], totalInr, coveredInr, balanceDueInr, scheduledInr, mismatchInr, milestones[], quotationSuggestion[] }`. Each milestone: `{ id, sequence, label, dueOn, amountInr, coveredInr, remainingInr, paymentStatus (UNPAID/PARTIAL/PAID), isOverdue, dueToday, afterDeparture }`. Coverage is `totalInr - balanceDueInr`, applied earliest first. While the state is not OK, `coveredInr`, `remainingInr` and `paymentStatus` are null. `quotationSuggestion` splits the accepted quotation's percentages over the booking total when there is no schedule yet |
| PUT | `/api/admin/bookings/{bookingId}/payment-schedule` | 200 `PaymentScheduleResponse` / 404 / 409 / 422 | Body `{ milestones: [{ label, dueOn, amountInr }] (required, 0–6, due-date order), expectedRevision, reason (3–200) }`. An empty list removes the schedule. 422 `schedule_total_mismatch` when the amounts do not add up to the booking total. 409 `payment_schedule_stale` when the revision is old (a transfer to another departure also bumps it); 409 when the booking is not CONFIRMED, PARTIALLY_REFUNDED or COMPLETED. An identical resend changes nothing. Audited with reason, before/after and departure |

`GET /api/admin/finance/receivables` rows also carry `nextDueOn`, `nextDuePaise` (all instalments due on that date) and `overduePaise`; they are empty when the schedule needs a review. The XLSX export adds the same three columns.

