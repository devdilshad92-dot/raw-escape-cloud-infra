# Raw Escape smart upgrade 4.0: master plan

Started 2026-12-19. The owner approved all app stages the same day; DevOps work stays out.

Detail lives in three companion plans:

- [Location library and trek form](smart_location_library_plan.md) (L1 to L12)
- [Cancellations and travel credit](cancellation_and_travel_credit_plan.md) (C1 to C7)
- [Admin intelligence](admin_intelligence_4_master_plan.md) (I1 to I17)

## Progress checklist

Update this list as work lands. One stage at a time, with a review stop after each.

- [x] Stage 0: review, architecture, documents
- [x] Stage 1: location library (L1 to L3), built 2026-12-19, waiting for owner review
- [x] Stage 2: smart trek creation (L4 to L11). Built locally 2026-12-19, awaiting owner review. Internet place search (L5) is not built: it needs an approved outside service
- [x] Stage 3: [research the eight existing treks](trek_place_research.md) (L12). Approved and saved 2026-12-20; Goa, Wayanad and Netravathi day 1 still need altitudes
- [x] Stage 4: booking and financial analysis (C1)
- [x] Stage 5: cancellations and travel credit (C2 to C7), no policy active and credit switched off
  - [x] Repeat-safe refunds, offline refunds for any captured payment
  - [x] Policy versions, partial cancellation, preview and confirm (no active policy)
  - [x] Screens, gear handover, travel credit, moving seats, refund rules on the trek page and at checkout
- [x] Stage 6: readiness, break-even, attention, data quality (I1 to I4, I14)
- [x] Stage 7: demand, waitlist, leads, follow-ups (I5 to I9)
- [x] Stage 8: finance review, cash flow, staff and resources (I10 to I12)
- [x] Stage 9: command palette, summaries, automation, settings (I13, I15 to I17)
- [x] Stage 10: full quality check

Not built, because each needs a decision or a service first: internet place search, required
equipment lists per trek, tracking when a customer opens a quotation, customer matching by email or
name while typing, opening and closing cash, automatic messages, and offline check-in.

The cancellation backend was approved and started before this plan arrived. It was finished rather
than left half-built. No policy is active, so it changes nothing for customers.

## Where the project stands

| Item | State |
|---|---|
| Branches | `feat/fastapi-backend` is merged into `feat/frontend-ui`. Nothing pushed |
| Database version | One head: `d2f4a6b8c0e3` |
| Local database | Still at `d5f7b9c1e3a5`; needs `alembic upgrade head` before running the current backend |
| Backend tests | 797 passed, 18 skipped. Two PostgreSQL race tests for refunds and cancellations passed separately |
| Frontend tests | 760 passed, build passed, lint has 0 errors and 3 warnings |
| Migration check | Both new migrations ran on a copy of the local data. Bookings, payments, totals, travellers and trek content were unchanged |

### Offline check-in: partly built

Check-ins made without signal wait in memory and are sent when signal returns. They are lost if the
page is closed or reloaded, because nothing is stored on the phone. Full offline storage waits for
the owner's decision on keeping traveller data on devices.

## Trek Details Batch 1 review

Checked in Chrome on a copy of the local data, at 360, 390, 768 and 1440px.

| Item | Result |
|---|---|
| Quick facts, section bar, active section, section links | Working |
| Gallery and full-screen viewer | Opens. Swipe gestures were not tested on a real phone |
| Itinerary: altitude, distance, expand and collapse | Working. Stay and meals show when filled in |
| Package, date and traveller selection | One shared selection; price came from the server |
| Desktop booking card, phone booking sheet | Phone sheet opened with the right price. The card was not clicked through on desktop |
| Book Now to checkout | Carries the departure and package |
| Share, WhatsApp | Buttons present; the WhatsApp link carries trek, date and package. Native share not tested on a phone |
| Sideways scrolling | None on three treks or in the trek form |

### Required trek details

| Check | Result |
|---|---|
| Latitude, longitude, altitude for every day | Required on new treks, drafts included. Messages name the missing days |
| Zero | 0 latitude, 0 longitude and 0 ft all save |
| Older incomplete treks | Can be edited and saved as a draft; cannot stay or go back online until complete |
| Add and remove days | Working; days renumber |
| Light and dark | Error message and form readable in both |

### Problems found

1. **Save can do nothing at all.** On a new trek with no cover image, Save from any other tab shows
   no message. The required field is in a hidden tab, so the browser blocks the form silently.
2. **Errors appear off screen.** On a 390px phone the missing-details message was about 4,000px
   above the Save button. The form does not scroll to it or move the cursor to the field.
3. **Days cannot be reordered.** This was never built.
4. **Phone day editor is hard to scan.** Fields stack without a visible day heading once filled in.
5. Opening a new trek logs an empty image address warning. Harmless.

Recommended: fix 1 and 2 before Stage 1. They affect the form in use today. 3 and 4 fit Stage 2.

### The banner test that failed now and then

**Cause:** the test waits up to 12 seconds for the admin dashboard, and that wait included compiling
the whole dashboard for the first time. On a busy computer, compiling alone took longer. The page
was still on its loading spinner. The homepage itself is not affected.

**Evidence:** 12 copies at once gave 8 failures, all the same. After compiling the dashboard before
the test starts, 12 of 12 passed under the same load. The waiting limit was not raised.

## What the data can support

The local database has 18 bookings, all made between 8 and 11 December 2026, 5 leads, 13 payments,
no refunds and no waitlist entries. Three of 10 departures have started. This is development data;
the live business history is in Instagram, WhatsApp and phone calls.

| Group | Features |
|---|---|
| Useful from day one | Readiness, attention, data quality, break-even (once costs are entered), vehicle and room checks, waitlist matching, lead priority, command palette, follow-up lists |
| Need weeks of real use | Booking speed, low-demand alerts, cash-flow forecast, expense comparisons |
| Need months or a full season | Sell-out estimates, seasonal trends, repeat-departure suggestions from past demand |

The last group should come after launch. Until then those screens say "Not enough historical data
for a reliable estimate".

## Shared architecture

```
trips, bookings, payments, refunds, finance, vendors     existing records
        |
shared calculation services                              one formula each
  readiness   batch money   demand   data quality   resources
        |
insights: one shape, filtered by role on the server
        |
attention list   overview   command palette   automations
```

- Existing engines are extended: `services/departures.py` (readiness), `attention.py`,
  `automations.py`, `analytics.py`, `finance.py`, `utils/trailDetails.ts` and its backend twin.
- Calculated live. Nothing derived is stored, so alerts clear themselves.
- No new packages, infrastructure or background system.

### How the workstreams depend on each other

| Built first | Needed by |
|---|---|
| Locations | Weather choice, altitude suggestions, pickup lists, data quality |
| Partial cancellation (done) | Demand, readiness and break-even must count remaining travellers only |
| Travel credit | Rescheduling price differences, liability, cash flow |
| Departure cost estimates | Break-even, projected profit, below-break-even alerts and commands |
| Insights settings | Any threshold shown to staff. Built with Stage 6, not Stage 9 |

**Change to the proposed order:** insights settings (I17) move from Stage 9 to Stage 6, because
alerts need their thresholds from the start.

**Possible conflict:** Trek Details Batch 2 and L8 both add terrain, food, stay and season. They are
built once, in Stage 2.

## Database changes

Each is its own migration, on top of the current head, and adds without deleting.

| # | Stage | Change |
|---|---|---|
| 1 | 1 | `locations`, `location_links` |
| 2 | 2 | `trips.location_id`, `weather_location_id`, `weather_location_label` |
| 3 | 2 | `form_options` (editable dropdown choices), `trek_templates` |
| 4 | 5 | Gear fulfilment status |
| 5 | 5 | `travel_credits`, `travel_credit_entries` |
| 6 | 5 | `booking_transfers` |
| 7 | 6 | `batch_cost_estimates`, `site_settings.insights_config` |
| 8 | 9 | New automation trigger names in the existing rule |

Every migration is checked on a throwaway PostgreSQL copy: up, compare records, down, up again.
None contains place data, trek corrections or an active policy.

**Keeping data safe:** old free text stays readable beside new structured fields. Shared places are
copied into treks, so editing a place never changes a published trek. Issued invoices never change.

## Permissions

Enforced on the server, with the existing per-person overrides.

| Action | Super admin | Operations | Finance | Content | Trek leader |
|---|---|---|---|---|---|
| View approved places | Yes | Yes | No | Public ones | No |
| Add or edit places | Yes | Yes | No | No | No |
| Verify places | Yes | No | No | No | No |
| Templates | Manage | Use | No | Use | No |
| Cancellation policy | Publish | View | View | View published | No |
| Preview a cancellation | Yes | Yes | Yes | No | No |
| Cancel travellers, move bookings | Yes | Yes | No | No | No |
| Confirm refunds and credit | Yes | Ask | Yes | No | No |
| Profit, break-even, cash flow | Yes | With expense access | Yes | No | No |
| Readiness and resource alerts | Yes | Yes | No | No | Own departures |
| Lead and waitlist suggestions | Yes | Yes | No | No | No |
| Content quality | Yes | Yes | No | Yes | No |
| Insights settings | Yes | No | No | No | No |

Counts and explanations follow the same rules, so a number never reveals something hidden.

## Outside services

| Need | Position |
|---|---|
| Weather | Switched to MET Norway (free, CC BY 4.0). Needs `WEATHER_CONTACT`. Tested against the live service on 2026-12-20 for all eight treks |
| Place search and elevation | Not needed for Stage 1. GeoNames India file tested and imported with `scripts/import_places.py` (credit GeoNames, CC BY 4.0, wherever its places are shown). It lacks Kodikuthimala, Netravati peak, Sar Pass and Sankri |
| Razorpay refunds | Built to its documented rules. Not tested against the real service |
| WhatsApp, email | Manual links only. Automatic sending needs onboarding and approval |

## Testing

- Backend: Ruff, targeted tests, full suite, plus real PostgreSQL race tests for seats, refunds and credit.
- Frontend: targeted tests, full suite, lint, build.
- Browser: 360, 390, 430, 768, 1024, 1440 and 1920px, light and dark, each staff role, on a database copy.
- Speed: measured on seeded data with at least 1,000 bookings. Number of queries must not grow with rows.

## Later roadmap, unchanged

- **Upgrade 4.1 (built 2026-12-20):** required emergency contacts with relationship, versioned waivers
  with signatures, guardian consent and signed PDFs, ID photos deleted 30 days after the trek,
  automatic gear refunds before collection, signature and stamp on invoices. Waiting on the owner:
  the waiver's legal wording. Not built: an offline emergency manifest, which needs a decision on how
  long that data may stay on a leader's phone.
- **Phase 2.5 Batch 4:** corporate, college and private group enquiries, B2B leads, quotations,
  post-trek reviews, certificates, loyalty rewards.
- **Phase 2.5 Batch 5:** full browser, accessibility, mobile and workflow check.
- **Trek Details 2.0:** highlights, storytelling, terrain and route, stay, food, safety, reviews,
  leader profiles, wishlist, recommendations, comparison, layout control, speed.
- **Phase 3 (owner's own work):** Docker, AWS, Terraform, GitHub Actions, monitoring, backups.
- **Phase 4:** production settings, real payment and upload checks, restore test, staging, launch.

### AI features: ideas only

Nothing here is built. Each needs approval of provider, cost, privacy, data handling, retention,
permissions and human review.

Trek, FAQ, SEO, brochure, WhatsApp and quotation drafts; receipt reading; expense categories; review,
incident and feedback summaries; plain-language reports; advanced demand forecasts.

Never sent to an AI service: private customer information, identity documents, medical records,
financial documents or private receipts. That rules out receipt reading and incident summaries
unless the rule changes or they run on our own server.

## Decisions needed

| # | Decision | Recommendation | Blocks |
|---|---|---|---|
| 1 | Fix the two trek form problems first | Yes | Nothing; affects staff today |
| 2 | Weather source | MET Norway after confirming commercial use, or switch the card off | Launch |
| 3 | Start the place library empty or import GeoNames | Decided: imported useful places only, all marked needs review | Done |
| 4 | Who verifies places | Super admin only | Stage 1 |
| 5 | Refund percentages, operator and weather rules | Decided: 100/75/50/25/0, operator and weather 100. Saved as a draft; owner publishes it | Stage 5 going live |
| 6 | Remaining travellers keep the group discount | Yes (already built this way) | Stage 5 |
| 7 | Credit validity | Decided: 12 months, same customer. Still switched off | Travel credit |
| 8 | Thresholds and lead scoring weights | Proposed values in the intelligence plan | Stage 6 and 7 |
| 9 | Offline check-in storage | Decide how long traveller data may stay on a phone | Full offline check-in |
| 10 | Order | Stage 1, 2, 3, then finish cancellations; leave history-based forecasts until after launch | Stage 1 |
