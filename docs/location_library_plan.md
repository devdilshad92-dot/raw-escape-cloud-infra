# Location library and smart trek form

Batch A (2026-12-19): analysis and proposal only. No code, schema or trek data has changed.

## Needs attention first: forecast licence

The live weather card uses Open-Meteo's free service. Its terms say: "You may only use the free API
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

**`locations`**: name, alternative names, type, country, state, district, parent, latitude,
longitude, elevation (m), description, source, source reference, status (REVIEW/VERIFIED), verified
by and at, internal flag, active flag. Google Maps links are built from the coordinates, not stored.
Possible duplicates (same name and district, or very close by) are flagged before saving.

**`trips`**: `location_id`, `weather_location_id`, `weather_location_label`.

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

Permissions: super admin, operations and content managers edit; only super admin and operations
verify. Internal places never appear in public APIs.

## Build order

- **B:** library, search box, dropdowns, duplicate check. No outside service needed.
- **C:** form filling, itinerary pickers, feet/metres, maximum check, weather label.
- **D:** terrain, transport, season, diet and stay options; templates.
- **E:** research for the eight treks, presented with sources for confirmation, then browser checks at
  360, 390 and 1440px.

**Overlap:** D covers the same terrain, stay, food and season fields as Trek Details Batch 2. Build
them once, there or here. Saved emergency contacts belong with Phase 2.5 Batch 3.

## Decisions needed from the owner

1. Forecast provider (table above).
2. Import the GeoNames India file, or start with an empty library. Recommendation: start empty, then
   test the file against our treks before importing.
