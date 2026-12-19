# Admin intelligence 4.0

Stage 0 analysis, 2026-12-19. Proposal only; nothing here is built yet unless marked "Exists".
No AI service is used. See the [master plan](raw_escape_smart_upgrade_plan.md) for order and decisions.

## Status codes

**Have** already implemented · **Part** partially implemented · **Show** data exists, not presented ·
**UI** frontend only · **Extend** existing backend extension · **Calc** new calculation ·
**DB** migration required · **History** missing historical information · **Policy** owner approval required

## What exists

| Area | Today |
|---|---|
| Readiness | `evaluate_readiness`: leader, minimum seats, balances, traveller details with ID, emergency contacts, permits, checklist. Percent plus blocked |
| Attention | Live, role-filtered items with severity, count and link |
| Batch profit | Captured payments minus processed refunds, approved expenses, pending expenses, GST share |
| Analytics | Bookings, seats, collections, sources, leads, occupancy, top trips, saved reports, Excel |
| Automation | 6 triggers, 3 safe actions, dry run, history, retries, one run per subject |
| Leads | HOT, WARM or LOW set when the lead arrives; follow-up date, assignee |
| Waitlist | Join, notify when seats open, short priority window |
| Staff | Time off, calendar, advisory clash warnings |
| Transport and rooms | Vehicles and rooms with capacity, traveller assignment |
| Command palette | Cmd/Ctrl+K search of bookings, departures, leads, trips and staff, plus pages |

## One insight shape (I1: Extend)

`AttentionItem` gains: stable ID, kind, why it appears, suggested action, figures behind it, time
calculated, data completeness. Confidence is left out: there is no sound way to calculate it yet.

ID is `kind:entity`, for example `below_break_even:<departure>`, so the same problem keeps one ID and
is not announced twice. Roles are applied while collecting, not after, so counts stay correct.

## Feature status

| Batch | Feature | Status |
|---|---|---|
| I2 | Percent, blockers, not ready when a mandatory item is open | Have |
| I2 | Cancelled travellers excluded | Have |
| I2 | Vehicle, driver, stay and room checks | Show, Extend |
| I2 | Required equipment, safety requirements | DB, Policy |
| I2 | Why and where to fix each item | Extend, UI |
| I3 | Actual results | Have |
| I3 | Break-even, projected profit, scenarios | DB (cost estimates), Calc |
| I4 | Leader, blockers, balances, documents, permits, minimum seats, refunds, approvals, vendor bills | Have |
| I4 | Vehicle and room shortfall, expiring quotations, staff clashes, trek details, reconciliation | Extend |
| I4 | Below break-even | Extend, after I3 |
| I4 | Fast or slow selling | Calc, History |
| I5 | Seats in 24 hours and 7 days, occupancy, seats left, days to cut-off | Calc |
| I5 | Comparable occupancy, sell-out estimate | History |
| I6 | Repeat a departure from a prefilled form | Have |
| I6 | Suggested dates and demand | Calc, History |
| I7 | Notify when seats open | Have |
| I7 | Match by group size with reason and prepared message | Calc, UI |
| I7 | Fairness rule | Policy |
| I8 | HOT, WARM, LOW | Have |
| I8 | 0 to 100 priority with reasons | Calc, Policy |
| I8 | Quotation opened or viewed | DB; only the quotation status exists today |
| I9 | Match by phone | Part (booking desk and customer merge) |
| I9 | Match by email or name while typing, inactive customers, expired checkouts, review requests | Extend, UI |
| I10 | Mismatches, overdue bills, reimbursements, old pending refunds, possible duplicates, missing receipts | Calc |
| I10 | Unusual costs | Calc, History |
| I11 | 7, 30 and 60 day forecast | Calc |
| I11 | Opening and closing cash | Not recorded anywhere; show net movement only |
| I12 | Time off and clash warnings | Have |
| I12 | Free leaders, workload, capacity, unassigned travellers | Extend |
| I12 | Leader's trek experience | Show: past departures they ran |
| I13 | Search, roles, keyboard, links | Have |
| I13 | Typed commands | UI, Extend |
| I14 | Weather and altitude gaps | Have |
| I14 | Other content checks | Extend |
| I15 | Role home screens | Part |
| I16 | Engine, dry run, history, retries | Have |
| I16 | New triggers and cooldown | DB, Extend |
| I17 | Alert windows | Part (`operations_config`) |
| I17 | Full settings | DB |

## Formulas

All money in integer paise. Only confirmed and completed bookings count as travelling.

### Departure money

```
received          = captured payments - processed refunds
owed to customers = pending refunds
still to collect  = balance due on travelling bookings
projected income  = received - owed to customers + still to collect + approved margins

actual cost       = approved expenses
committed cost    = pending expenses + vendor bills with no linked expense
estimated cost    = estimates still open for their category
projected cost    = actual + committed + estimated
projected profit  = projected income - projected cost
```

- A bill linked to an expense counts once, as the expense.
- Paying a reimbursement or a vendor is not a new cost.
- Payments already received are not counted again as money to collect.
- Retained cancellation charges are inside `received`.
- Redeemed travel credit is shown on its own line and is never cash received.
- With no estimate and no actual cost for a category, the result is marked "Incomplete forecast".

`batch_cost_estimates`: departure, category, type (fixed, per traveller, or per vehicle with seats per
vehicle), amount, note. An actual cost replaces the estimate in its category once staff mark that
category complete.

### Break-even

```
contribution per traveller = net price per traveller - variable cost per traveller
break-even seats           = round up (fixed cost / contribution per traveller)
```

Used only with one price and no per-vehicle cost. Otherwise the server tries every seat count from
0 to capacity:

```
income(n) = projected income + (n - current travellers) x lowest price on sale
cost(n)   = fixed + n x variable + vehicles needed for n x vehicle cost
break-even = smallest n where income(n) >= cost(n)
```

Below the current count, the average price actually charged is removed per seat. Results to handle:
already above, not reachable at this capacity, loses money on every traveller, costs missing.

### Demand

```
new seats   = original seats of bookings confirmed in the period
lost seats  = seats cancelled in the period (whole bookings and part cancellations)
net seats   = new - lost
occupancy   = travelling seats / (total seats - held-back seats)
```

Original seats are remaining seats plus those in `booking_cancellations`. Moves between departures are
left out of demand; they are in the audit log. Expired holds never count.

Sell-out estimate: shown only with at least 5 finished departures of the same trip and enough
bookings in the current period. Always a range, with the evidence.

### Lead priority (proposed, needs approval)

| Factor | Points |
|---|---|
| Lead is new or its follow-up is due or late | 0 to 25 |
| Departure in the wanted month is near and has seats | 0 to 20 |
| Group size | 0 to 15 |
| Stage (qualified, quoted) | 0 to 20 |
| Trek and month chosen | 0 to 10 |
| Returning customer | 0 to 10 |

High from 70, medium from 40. Each lead lists its points. Old labels stay. Nobody is hidden or
rejected because of a score. No medical, identity or personal traits are used.

### Waitlist match

Same departure, group fits free seats, still open, not booked or invited. First in line comes first;
an exact fit is labelled but does not jump the queue unless the owner allows it. Groups are never
split. Seats are checked again when staff act. Staff send the message.

### Cash flow

- **In:** balances due. No due date is stored, so they are placed on the departure date and labelled so.
- **Out:** vendor bills with a due date, approved unpaid reimbursements, pending refunds.
- **Without a date:** bills with no due date and monthly overheads appear in a separate list.
- Net movement only.

### Needs review (never "fraud")

| Check | Proposed start value |
|---|---|
| Refund pending | More than 7 days |
| Same vendor and amount | Within 7 days |
| Same category, amount and departure expense | Within 3 days |
| Expense with no receipt | Above ₹2,000 |
| Cost above usual for that trip | 30% above, with at least 5 past departures |

## Commands (I13)

A fixed list of patterns read by code. Parts: action, trip name, date words (today, this weekend, next
Friday, last month, in India time), booking reference. Two matching trips ask which one. Unknown
text falls back to normal search. Reading commands open an existing filtered screen; anything that
changes data opens its usual form. Phone numbers and names never enter the address bar.

Commands for travel credit, templates, places and break-even appear once those exist.

## Data quality (I14)

Uses the rules that already guard publishing, with three levels: required, recommended, optional.

Required: weather place, daily altitude, days, cover image, price. Recommended: highest altitude
agreeing with the days, pickup points, permit details, SEO, gallery. Found in local data: five treks
lack a weather place and all altitudes, Triund and Wayanad lack some altitudes, and Wayanad's
3,810 m matches Kedarkantha's and looks copied.

## Settings (I17)

One JSON column, `site_settings.insights_config`, with its own endpoint like `operations_config`, so
the full site save cannot overwrite it. Validated on the server, changes audited, super admin only.

## API

| Endpoint | Use |
|---|---|
| `GET /admin/attention` | Extended, same address |
| `GET /admin/departures/{id}` | Adds resource checks and reasons |
| `GET, PUT /admin/batches/{id}/cost-estimates` | Planned costs |
| `GET /admin/batches/{id}/projection` | Break-even and projected profit |
| `GET /admin/insights/demand` | Booking speed and occupancy |
| `GET /admin/waitlist/matches` | Suggested groups |
| `GET /admin/leads?sort=priority` | Extended |
| `GET /admin/finance/review`, `/admin/finance/cash-flow` | Finance checks and forecast |
| `GET /admin/staff/suggestions?batch=` | Free leaders with reasons |
| `GET /admin/data-quality` | Content gaps |
| `GET, PUT /admin/insights-settings` | Thresholds |

## Speed

Departures are loaded in bulk by the existing `load_departure_bulk_data`. Projections use grouped
totals. The attention list keeps a fixed number of queries whatever the data size, covered by a
test. No cached results are shared between people; permissions are read on every request.

## Guardrails

Nothing here refunds, approves, pays, assigns staff, raises capacity, changes prices, publishes, or
messages customers. Automations keep their allowlist: create a task, notify staff, tag a customer,
and later prepare a draft or reminder.
