# Phase 2.5 Batch 2: cancellations, refunds, credits and rescheduling

Updated 2026-12-19. Order, permissions and open decisions are in the
[master plan](raw_escape_smart_upgrade_plan.md).

## Status

**Have** implemented · **Part** partially · **UI** frontend only · **Extend** existing backend ·
**DB** migration required · **Policy** owner approval needed

| Batch | Feature | Status |
|---|---|---|
| C1 | Analysis | Have (this document) |
| C2 | Versioned policies with day tiers, operator, weather and no-show rules, trip override | Have (backend). Draft only: Policy |
| C2 | Policy saved with each new booking | Have, once a policy is published |
| C2 | Policy screen, terms on trek page and checkout, acceptance record | UI, DB, Policy |
| C3 | Cancel some or all travellers, preview, confirm, history | Have (backend) |
| C3 | Seats, roster, check-in, permits, pass | Have |
| C3 | Screens and customer message draft | UI |
| C4 | Repeat-safe refunds, saved first, retry, offline refunds | Have |
| C4 | Choose the refund amount from a cancellation | Have (backend) |
| C4 | Gear issued, returned or delivered | DB; unknown gear is checked by a person |
| C5 | Travel credit | DB, Policy |
| C6 | Same-trip whole-booking move | Have |
| C6 | Part-group moves, other trips, price difference | DB, Extend |
| C7 | Refund receipts, frozen invoices | Have |
| C7 | Credit liability and cancellation charges in reports | Extend |

Not tested: refunds against the real Razorpay service.

## What existed before this batch

| Area | Today | Where |
|---|---|---|
| Cancel a confirmed booking | Staff only, whole booking. Frees seats, returns redeemed points. No money step | `admin_cms.py` |
| Customer cancel | Unpaid holds only. Paid customers send a change request | `booking.py`, `customer_portal.py` |
| Online refund | One payment at a time, up to what is left on it; completed by webhook | `payment.py` |
| Offline refund | Spread over cash/UPI/bank payments, with an `Idempotency-Key` | `booking_actions.py` |
| Gear refund | Only gear bought after booking has its own payment. Checkout gear is inside the booking payment | `payment.py`, `addons.py` |
| Transfer | Whole booking, same trip, open future batch. No price difference | `booking_actions.py` |
| Invoices | Frozen snapshot. Correction voids the old one and rebuilds from the booking's current figures | `billing.py` |
| Profit (P&L) | Captured payments minus processed refunds, under the booking's *current* batch | `finance.py` |
| Cancellation policy | Free text per trip, plus brochure text. No rules, versions or booking snapshot | `trip.py`, `settings.py` |
| Gear fulfilment (issued, returned) | Not recorded | - |

Seats are a number (`seat_count`); travellers are rows that may not all be filled in. Cancelling
part of a group must therefore also handle seats with no name yet.

## Refund problems, now fixed

Found by reading the code; not reproduced against the old version. Tests cover the fixed behaviour.

1. **Online refunds have no repeat protection.** Two submits of the same partial refund can both
   go through, up to the amount left on the payment. Offline refunds are protected.
2. **Razorpay is called before anything is saved.** If the server stops in between, only the later
   webhook records the refund, without the staff member or reason.
3. **A pending refund affects a group that is still travelling.** The booking becomes
   `REFUND_PENDING`, so it leaves the travellers-only export, and balance collection and transfer
   are blocked until the webhook arrives.
4. **Refunding everything collected releases every seat.** For a deposit-only group this would also
   remove travellers who are still coming.

## Proposed money rules

All amounts are calculated on the server in integer paise.

```
fare value of a seat  = (subtotal - all discounts) / seats, remainder paise on the last seat
cancelled value       = fare value of the cancelled seats + eligible gear
charge                = cancelled value x (100 - policy refund %)
new booking total     = old total - cancelled value + charge
net held              = captured payments - refunds (processed and pending) - credit issued
refundable now        = max(0, net held - new booking total)
balance due           = max(0, new booking total - net held)
```

Check against the brief: 17,500 booked, 5,000 paid, two of five seats cancelled, 1,400 charge.
New total 11,900, balance 6,900, refund 0. This matches. (An 80% refund is not one of the proposed
tiers, so that example only illustrates the arithmetic.)

- The original price and discounts are kept: dropping from five seats to three does not reprice
  the remaining travellers.
- Refunds go back to the original payment, newest first. Refund or credit, never both for the
  same rupee.
- Gear with unknown fulfilment is listed for manual review and left out of the automatic figure.
- The server suggests the amount. A person with refund permission confirms it.

## Proposed data model (one migration per group)

| Table or column | Holds |
|---|---|
| `cancellation_policies` | Versions: rules (JSON), operator, weather and no-show rules, optional trip, status DRAFT/PUBLISHED/RETIRED, effective date, approver |
| `bookings.cancellation_policy_snapshot`, `policy_accepted_at` | The policy each booking was made under. Null on old bookings |
| `bookings.cancellation_charges_inr` | Joins the existing "total matches breakdown" check |
| `booking_cancellations` | One row per event: seats, figures before and after, charge, chosen resolution, who, idempotency key |
| `travelers.cancelled_at`, `cancellation_id` | Keeps the traveller record and removes them from roster, check-in, permits and pass |
| `refunds.cancellation_id`, `idempotency_key` | Links money to its reason and stops repeats |
| `travel_credits`, `travel_credit_entries` | Voucher and an append-only history: issue, redeem, restore, expire, cancel |
| `booking_transfers` | Source, target, seats, price difference |

No second ledger: payments, refunds and finance entries stay the source for cash. Credit is a
liability report. Redeeming lowers what the customer owes and is never counted as cash received.

**P&L effect to agree:** moving a booking moves all its payments to the new departure, and credit
used on another trip leaves the cash with the first one. Reports would show credit issued and
redeemed on their own lines so that neither trip looks wrong.

## Permissions

| Action | Super admin | Finance | Operations | Trek leader |
|---|---|---|---|---|
| Publish a policy | Yes | No | No | No |
| Preview a cancellation | Yes | Yes | Yes | No |
| Cancel travellers, reschedule | Yes | No | Yes | No |
| Confirm refund or credit | Yes | Yes | Request only | No |

The existing per-person "issue refunds" override keeps working.

## Build order

1. Tests and fixes for the four problems above.
2. Policy versions (draft only), booking snapshot, calculator and preview.
3. Partial cancellation with seats, roster, pass, invoice and loyalty.
4. Travel credits, including PostgreSQL tests for two redemptions at once.
5. Rescheduling on top of the existing transfer.
6. Screens, phone first at 390px.

Tests cover every case in the brief, with simultaneous cancel, refund, redeem and transfer on
real PostgreSQL. Stops for review: after step 5 (backend), step 6 (screens) and the final report.

## Decisions needed from the owner

| # | Question | Recommendation |
|---|---|---|
| 1 | Refund percentages (proposed 100/75/50/25/0) | Build as an inactive draft; activate after approval |
| 2 | How to count days | Calendar days in India time before the start date; the day before and the day itself are the "under 48 hours" tier |
| 3 | Group discount when the group shrinks | Keep it for the remaining travellers |
| 4 | Deposit | Not separately non-refundable; the policy percentage decides |
| 5 | Old bookings without a saved policy | Staff enter the refund by hand with a reason |
| 6 | Operator or weather cancellation | Full refund of everything collected, or credit if the customer chooses |
| 7 | Credit validity and transfer | 12 months, same customer only |
| 8 | Moving to a dearer or cheaper trip | Collect the difference, or give it as credit |
