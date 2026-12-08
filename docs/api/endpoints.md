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

Only active, published content is returned. `/landing` embeds the social gallery as
`socialGallery`: section copy from site settings plus the active photos from
`/social-gallery`, ordered by `displayOrder`.

`/landing` also includes `reviews`: the active reviews, ordered by `sortOrder` and then
newest first. Each public review has these fields only: `id`, `authorName`, `tripTitle`,
`rating`, `comment` and `isVerified`.

`sections` always lists every known section (`hero`, `upcoming_batches`,
`social_gallery`, `reviews`). If a saved layout predates a section, that section is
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
  "whatsappOptIn": true
}
```

Common errors: `404` batch not found, `409` batch ended / not accepting bookings /
not enough seats / idempotency key reused with a different payload, `429` rate limited.

## Payments (Razorpay)

| Method | Path | Auth | Success | Response | Notes |
| --- | --- | --- | --- | --- | --- |
| POST | `/api/public/payments/order` | `token` or `email` query | 201 | `PaymentOrderResponse` | Body `{ "bookingReference" }`. Creates a Razorpay order for the amount computed on the server |
| POST | `/api/public/payments/verify` | `token` or `email` query | 200 | `PaymentVerifyResponse` | Body `{ "bookingReference", "razorpayOrderId", "razorpayPaymentId", "razorpaySignature" }`. Verifies the checkout signature |
| POST | `/api/webhooks/razorpay` | `X-Razorpay-Signature` header | 200 | `WebhookProcessResponse` | Raw-body HMAC verification; idempotent by event ID |
| POST | `/api/admin/bookings/{bookingId}/refund` | Bearer: `finance_manager` | 202 | `RefundResponse` | Body `{ "amountPaise"?, "reason" }`; omitting `amountPaise` requests a full refund |

The browser checkout callback is never proof of payment. A booking becomes `CONFIRMED`
only after a verified signature or a verified webhook.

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
| GET | `/api/admin/social-gallery` | `content_manager` | 200 | `AdminSocialGalleryItemResponse[]` |
| POST | `/api/admin/social-gallery` | `content_manager` | 201 | `AdminSocialGalleryItemResponse` |
| PATCH | `/api/admin/social-gallery/{itemId}` | `content_manager` | 200 | `AdminSocialGalleryItemResponse` |
| DELETE | `/api/admin/social-gallery/{itemId}` | `content_manager` | 204 | — |
| GET | `/api/admin/reviews` | `content_manager` | 200 | `AdminReviewResponse[]` |
| POST | `/api/admin/reviews` | `content_manager` | 201 | `AdminReviewResponse` |
| PATCH | `/api/admin/reviews/{reviewId}` | `content_manager` | 200 | `AdminReviewResponse` |
| DELETE | `/api/admin/reviews/{reviewId}` | `content_manager` | 204 | — |
| GET | `/api/admin/categories` | `content_manager`, `operations_manager` | 200 | `AdminCategoryResponse[]` |
| POST | `/api/admin/categories` | `content_manager` | 201 | `AdminCategoryResponse` |
| PATCH | `/api/admin/categories/{categoryId}` | `content_manager` | 200 | `AdminCategoryResponse` |
| DELETE | `/api/admin/categories/{categoryId}` | `content_manager` | 204 | — |
| GET | `/api/admin/trips` | `content_manager`, `operations_manager` | 200 | `AdminTripResponse[]` |
| POST | `/api/admin/trips` | `content_manager`, `operations_manager` | 201 | `AdminTripResponse` |
| PATCH | `/api/admin/trips/{tripId}` | `content_manager`, `operations_manager` | 200 | `AdminTripResponse` |
| DELETE | `/api/admin/trips/{tripId}` | `content_manager`, `operations_manager` | 204 | — |
| GET | `/api/admin/batches?trip_id=` | `operations_manager`, `finance_manager` | 200 | `AdminBatchResponse[]` |
| POST | `/api/admin/batches` | `operations_manager` | 201 | `AdminBatchResponse` |
| PATCH | `/api/admin/batches/{batchId}` | `operations_manager` | 200 | `AdminBatchResponse` |
| GET | `/api/admin/bookings?status=&search=` | `operations_manager`, `finance_manager` | 200 | `AdminBookingSummaryResponse[]` |
| PATCH | `/api/admin/bookings/{bookingId}/status` | `operations_manager` | 200 | `AdminBookingSummaryResponse` |
| GET | `/api/admin/audit-logs?limit=` | `super_admin` only | 200 | `AuditLogResponse[]` |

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
| POST | `/api/admin/trips/{tripId}/brochure/preview` | `content_manager`, `operations_manager` | 200 / 404 / 422 | `text/html` |

`template` is one of `editorial_heritage` (default), `alpine_minimal`, or
`midnight_expedition`.

**Public brochure.** Only published trips are available; any other slug returns `404`.
The brochure is built from live data:

- Trip content, the reference price, and upcoming published batches with seat availability.
- Site contact details, trust badges, and up to 3 active reviews. Reviews for the same trip come first.
- A QR code linking to `{PUBLIC_SITE_URL}/destinations/{slug}`.

Responses are `Content-Disposition: attachment` and `Cache-Control: public, max-age=300`.

**Admin studio.** The admin endpoints work for draft trips too. Both take the same JSON body
of quote overrides. Every field is optional, and nothing is saved.

| Field | Rule |
| --- | --- |
| `template` | As above |
| `accentColorHex` | `#RRGGBB`; defaults to the template's accent |
| `coverImageUrl` | `https://` only, at most 500 characters; defaults to the trip cover |
| `preparedFor` | At most 120 characters; shown on the cover and in the file name |
| `customPriceInr` | 0–10,000,000 whole rupees; replaces the trip and batch prices |
| `customOriginalPriceInr` | Requires `customPriceInr`, and must be greater than it |
| `customBatchDates` | Up to 12 `{ "startDate", "endDate", "label"? }`; replaces live batches |
| `groupSize` | 1–500; adds a quote table with the group total |
| `customNote` | At most 1500 characters; blank lines start new paragraphs |
| `showItinerary`, `showInclusions`, `showPickupPoints`, `showBatches`, `showReviews`, `showTrustBadges`, `showBookingQr` | Booleans, default `true` |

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
