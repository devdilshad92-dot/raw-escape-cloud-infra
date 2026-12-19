# Trek Details & Itinerary 2.0: master plan

Upgrade of the existing page (`/destinations/:slug`, `frontend/src/pages/TrekDetailPage.tsx`),
not a replacement. Mobile first, existing palette and typography, no new packages or paid services.
Work stops for review after each batch.

## Owner decision: weather and elevation are required (2026-12-19)

- A trek cannot be published without a weather location, at least one itinerary day, and an
  altitude for every day. `0 ft` is valid. This applies to drafts too: a new trek cannot be saved without them.
- The elevation section is always shown; the old per-trip toggle no longer hides it.
- Treks published before this rule stay online and stay editable, but saving their itinerary or
  location needs the missing figures. The admin lists what each one lacks.
- Altitudes and coordinates are never guessed or filled in by code.
- The site-wide weather switch in Site CMS stays, for use if the forecast service has problems.

## Gap analysis

Key: **Done** already built · **Show** data stored but not shown · **UI** frontend only ·
**API** backend extension · **DB** migration · **Dep** depends on another feature · **OK?** needs approval.

| Feature | Status | Notes |
|---|---|---|
| Itinerary stay, meals, altitude, distance | Show | Public API already returns all four; only the brochure and chart used them |
| Expand or collapse all days | UI | |
| Quick facts | UI | Built from duration, itinerary totals, batches and pickups |
| Languages, minimum age, beginner suitability, nearest town, network | DB | Batch 2 |
| Permit requirement | API | `requires_permit` is stored but not returned publicly |
| Sticky section navigation, section links | UI | Only `#itinerary` worked |
| Gallery: fullscreen, swipe, arrow keys, counter, thumbnails, captions | Done | Batch 1 adds a desktop grid, zoom and lazy loading |
| Gallery video, categories | DB | |
| Customer photos | Dep | Review photos and their approval |
| Package selector | Done | Batch 1 adds savings |
| Departure cards, seats, sold out, closed, waitlist | Done | Batch 1 adds month filter and clearer states |
| Pickup city filter, cutoff countdown | API | Cutoff rule is enforced but its time is not public |
| Booking card and phone booking sheet | UI | Uses the existing server price quote |
| Group discount, cost splitter, gear estimate | Done | |
| Share on WhatsApp (EN / Malayalam), copy link | Done | Batch 1 adds the phone's own share menu |
| Highlights, suitability | DB | Brochure `trip_highlights` are text facts, not image cards |
| Day photos, timed activities, per-day transport | DB | Can live in the itinerary JSON, so no table is needed |
| Route diagram, terrain | DB | Route drawn from admin text; no invented coordinates |
| Elevation chart, altitude scale | Done | Now always shown; metres/feet switch in Batch 2 |
| Live forecast | Done | |
| Best season calendar, seasonal advice | DB | |
| Readiness quiz | Done | Difficulty explanation needs DB |
| Accommodation and food details | DB | `hotel_details` feeds the brochure only and may hold supplier names |
| Inclusions, exclusions, gear rates | Done | Categories and package differences need DB |
| Pickup points, reporting time, how to reach | Done | Map links need API: coordinates are stored |
| Packing list | Done | Tick list is UI, Batch 3 |
| Safety, documents, restrictions | DB | |
| Trek leader profiles | DB, OK? | Needs each leader's consent; separate from staff accounts |
| Trek reviews, average rating | API | Reviews and moderation exist |
| Trek stories | API | Submissions exist |
| Wishlist, recently viewed | UI | Trek ids only, in browser storage |
| Compare | UI | Tray exists on Destinations |
| Similar treks, alternative dates | API | Rule based |
| Private group enquiry | UI | Reuses leads |
| Refund table, refund estimator | Dep, OK? | Policy is free text; needs agreed percentages |
| Section order and visibility, preview | DB | |
| Versions and restore | Done | |
| Conversion events | API | Extends existing analytics, no personal data |
| Breadcrumbs, offer data | UI | `TouristTrip` data exists |

**Phase 2.5** (cancellation, emergency information, B2B) is mentioned in the brief but is not in
this repository. Those items wait for it or for a decision to build them here.

**Adjusted from the brief**

- Calendar view of departures waits: most treks have one open date today.
- Rating markup is added only with genuine published reviews.

## Batches

### Batch 1: existing data and UX

- [x] Weather and elevation required to publish (backend)
- [x] Admin: required fields, missing-details list, drafts load their itinerary
- [x] Itinerary: altitude, distance, stay, meals, expand all
- [x] Quick facts
- [x] Section navigation and section links
- [x] Gallery grid, zoom, lazy loading
- [x] Departure and package cards
- [x] Booking card, booking sheet, one shared selection
- [x] Native share

Built 2026-12-19, waiting for owner review. Notes:

- One hook, `useTrekBookingSelection`, holds the date, package, travellers and gear for every
  control. Totals come only from the server quote; if it fails the page says the total is
  confirmed at checkout.
- From 1024px the booking card replaces the bottom bar. Below that, the bar opens a booking sheet.
- Seats are checked again when a visitor returns to the tab after a minute, and a changed date or
  package is explained.
- Not measured yet: LCP, CLS, INP and a full accessibility audit (Batch 5). Not tested on a real phone.

### Batch 2: storytelling content

- [ ] Highlights, suitability, extra facts, day photos, activities, route, terrain, seasons,
  difficulty, accommodation, meals and diet, pickup timeline, safety, permits

### Batch 3: trust and conversion

- [ ] Reviews and rating, stories, leader profiles, wishlist, compare, recently viewed, similar
  treks, guides, packing progress, gear handoff, group enquiry, alternative dates

### Batch 4: CMS and business integration

- [ ] Section order and visibility, preview, completeness, policy, conversion events, SEO, speed

### Batch 5: full QA

- [ ] Widths 360 to 1920px, every departure state, accessibility, slow network, measured speed
