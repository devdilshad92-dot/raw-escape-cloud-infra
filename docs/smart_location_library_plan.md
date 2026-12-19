# Location library and smart trek form

Stage 0 wrote this proposal. Stage 1 (library) and Stage 2 (smart trek form) were built on 2026-12-19;
no existing trek data was changed. "What exists today" describes the state before Stage 1.
Order, permissions and open decisions are in the [master plan](raw_escape_smart_upgrade_plan.md).

## Forecast licence (settled 2026-12-19: MET Norway)

The card now uses MET Norway, with a credit line and rain amount in mm. It needs `WEATHER_CONTACT`.
The comparison below is the original reasoning.

The weather card used Open-Meteo's free service. Its terms say: "You may only use the free API
services for non-commercial purposes." Raw Escape sells trips, so the card should not go live on the
free service. This covers its place search and elevation lookups too.

| Option | Cost | Notes |
|---|---|---|
| Open-Meteo paid plan | Not shown on the pages read | Same data; includes place search and elevation. Needs an API key setting |
| MET Norway | Free | Licensed CC BY 4.0 / NLOD, worldwide, about 9 days, no uptime guarantee. Must send a business contact with each request. Rain probability does not appear to be offered outside the Nordics, only rain amount |
| Switch the card off | None | Existing Site CMS switch; coordinates are still collected |

Recommendation: MET Norway, with rain amount instead of rain chance. Its pages do not mention
commercial use by name, so the licence wording should be confirmed first.

For place search, GeoNames offers a downloadable India file (CC BY 4.0, "commercial usage is
allowed") with coordinates, elevation, time zone, and peak and pass types. Importing it into our own
database needs no account and no live lookups. Peak coverage and accuracy for our treks is untested.

Sources: open-meteo.com/en/terms, /pricing, /licence; api.met.no/doc/TermsOfService, /License;
geonames.org/export. Read 2026-12-19.

## What exists today

| Area | Today |
|---|---|
| Trip location | Free text `location_summary` and `region`; one latitude/longitude pair used only for weather |
| `altitude_ft` (per day) | Highest point reached **that day**, in feet. 0 is valid. Not the overnight height |
| `max_altitude_m` (trip) | Highest point of the trip, in metres. Typed separately and never compared with the days |
| Pickup points | JSON on each trip, with coordinates. No shared list |
| Stay | Free text per day (80 characters). Vendors have a STAY category but hold private contact and payment details |
| Meals | Breakfast, Lunch, Snacks, Dinner |
| Terrain, transport, season, diet | Not stored |
| Templates | None for treks (only messages and brochures) |
| Emergency contacts by place | None |
| Search box with keyboard support | Built in the admin command palette; pattern can be reused |

The meaning of `altitude_ft` already matches "highest point visited", so it does not change.

## Proposed data model

**`locations`**: name, alternative names, types (one or more), main parent, country and country code,
state, districts (one or more), region, town, latitude, longitude, elevation (m), time zone,
description, source, source reference, status (REVIEW/VERIFIED), verified by and at, public or
internal, active or archived. Google Maps links are built from the coordinates, not stored. Likely
duplicates (same name and district, or very close by) are flagged, never merged.

**`location_links`**: place, related place, relation (base camp, summit, start, end, pickup, stay,
nearby). Loops in the parent chain are refused. Changes go to the existing audit log.

**`trips`**: `location_id`, `weather_location_id`, `weather_location_label`.

**`form_options`**: group (stay, meal, diet, terrain, transport, season and so on), label, order, active.
Staff edit these choices. Old free text that matches no option stays as it is.

**Itinerary days** (existing JSON, no table): optional start, highest point, end and waypoints, each a
copy of `{locationId, name, elevationM}`. Because it is a copy, editing a shared location never
changes a published trek. The library instead lists treks that differ, for review.

**`trek_templates`**: name and suggested values. Applying one fills empty fields after a preview.

Country, state, district and destination dropdowns come from the saved locations, so nothing is
hardcoded. They start empty until places are added or imported.

## Behaviour

- Suggestions fill empty fields only. Differences are shown for review; 0 counts as a value.
- Choosing a highest point suggests that day's altitude. An end or overnight place never does.
- The trip's maximum is suggested from the highest confirmed day, with a warning when they disagree.
  This would have caught Wayanad's 3,810 m.
- The weather card names the forecast place and says higher ground may differ.
- Typing everything by hand always works. Required weather location and altitudes stay required.
- Difficulty, permits and emergency contacts are never worked out from geography.

Permissions: super admin and operations edit places; only super admin verifies. Content managers use
approved public places. Internal places never appear in public APIs.

## Feature status

**Have** implemented · **Part** partially · **UI** frontend only · **Extend** existing backend ·
**DB** migration required · **Provider** approval needed · **Policy** owner approval needed

| Batch | Feature | Status |
|---|---|---|
| L1 | Place records, links, verification | Have |
| L2 | List, filters, drawer, usage by trek | Have |
| L2 | Favourites and recent places | Have (IDs kept in the browser, no personal data) |
| L3 | Search box and dependent dropdowns | Have (`LocationPicker`, used in the trek form) |
| L4 | Suggest and fill empty fields | Extend, UI |
| L4 | Verified emergency contacts | DB, with Phase 2.5 Batch 3 |
| L5 | Online place search and elevation | Provider |
| L6 | Title, altitude, distance, stay, meals | Have |
| L6 | Start, end, highest point, waypoints, duration, terrain, transport, notes | Extend (JSON, no migration) |
| L6 | Feet and metres | UI; the typed value and unit are kept, so switching never drifts |
| L6 | Reorder days | UI |
| L7 | Coordinates and public forecast | Have |
| L7 | Named forecast place, preview, "higher ground may differ" | DB, UI |
| L8 | Editable choices | DB |
| L9 | Templates | DB |
| L10 | Tabs, live preview, missing-details list | Have |
| L10 | Completion percent, jump to field, unsaved warning, duplicate a trek | UI, Extend |
| L11 | Number, range, pair, zero and publish checks | Have |
| L11 | Highest point against daily altitude, day order, duration, region and meal warnings | Extend (advice, never blocking) |
| L12 | Research eight treks | Research, then owner approval |

## API

| Endpoint | Use |
|---|---|
| `GET, POST /admin/locations`, `GET, PUT /admin/locations/{id}` | Search, add, read, edit |
| `POST /admin/locations/{id}/verify`, `/archive`, `/restore` | Status |
| `GET /admin/locations/{id}/usage` | Treks that use it, and where they differ |
| `GET /admin/locations/{id}/suggestions` | Values for the trek form |
| `GET, PUT /admin/form-options/{group}` | Dropdown choices |
| `GET, POST, PUT /admin/trek-templates` | Templates |
| `POST /admin/trips/{id}/duplicate` | New draft from chosen sections |

A used place can be archived but not deleted.

## Screens

Trips workspace gains one tab, Locations, and Templates sits inside Trips & Itineraries. The trek form
keeps its tabs. Adding a place opens a drawer over the form, so unsaved work is kept.

**Overlap:** L8 covers the same terrain, stay, food and season fields as Trek Details Batch 2. Build
them once, there or here. Saved emergency contacts belong with Phase 2.5 Batch 3.

## Decisions needed from the owner

1. Forecast provider (table above).
2. Import the GeoNames India file, or start with an empty library. Recommendation: start empty, then
   test the file against our treks before importing.
