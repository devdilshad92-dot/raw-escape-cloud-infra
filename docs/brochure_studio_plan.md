# Raw Escape Studio: plan

Approved 2026-12-20. Work stops for review after each batch. Nothing here needs a paid service.

| Batch | Contents | Status |
|---|---|---|
| 1 | Real PDF preview, pre-send checks, export sizes, safe booking links, PDF engine health | Done, merged locally |
| 2 | Raw Escape Signature theme, photo focal points, hotel disclosure | Built, awaiting review |
| 3A | Freeze sent quotations: snapshot plus the issued PDF in private storage | Built, awaiting review |
| 3B | Render quotations through the brochure designs | Built, awaiting review |
| 3C | Package options, payment schedule, revisions, WhatsApp sharing | Built, awaiting review |
| 4 | Private customer link: view, request changes, accept | Built, awaiting review |
| 5 | Full-screen studio, section ordering, saved drafts | Built, awaiting review |
| 6 | Travel handbook after booking, proposal analytics | Built, awaiting review |

## Decisions

- **Quotations** stay the only source of truth for price and status. A theme never changes a total.
- **Sent quotations without a snapshot** are labelled as such. Their original content is never "reconstructed".
- **Hotels** have a disclosure mode per property: `CATEGORY_ONLY` (default), `INDICATIVE` ("or similar", wording
  configurable) or `CONFIRMED`. The public name is a separate field; a missing one never falls back to the supplier
  name. The backend enforces this for previews, PDFs and customer links.
- **Raw Escape Signature** (`SIGNATURE_EDITORIAL`) is an extra theme. The ten existing themes and all defaults stay.
- **Not planned:** AI writing, a job queue (renders take a few seconds), a free-form editor.

## Found in batch 1, fixed in batch 2 (except the upload size)

- Magazine pages can be nearly empty: the itinerary photo and the packing list each take a page of their own.
- A long day title can run underneath the itinerary photos.
- The cover tagline is hard to read over a busy photo.
- Uploads are capped at 1920 px wide, which limits how sharp a printed full-page cover can be.

## After batch 2

- Existing brochures now print stays by category only. Staff choose a disclosure mode and a public name per stay to
  show more.
- Photos are limited to 1920 px wide on upload, so a landscape photo on a full-page cover rates "limited".
- Each stay has one approved photo.

## Batches 3 to 6: branches and migrations

Each branch stacks on the one before it, so merging `feat/travel-handbook` brings in all of them.

| Branch | Batches | Migrations |
|---|---|---|
| `feat/brochure-signature` | 2 | `d1f3a5b7c9e2` |
| `feat/quotation-proposals` | 3A, 3B, 3C (backend) | `d7e9b1c3f5a8` |
| `feat/quotation-customer-link` | 4, and the screens for 3 | `e8f0c2d4a6b9` |
| `feat/brochure-studio-fullscreen` | 5 | `f9a1b3c5d7e0` |
| `feat/travel-handbook` | 6 | `ab12cd34ef56` |

- Accepting a quotation online records the answer and notifies staff. It reserves no seats and takes no payment.
- Section ordering works in the Signature design only.
- The handbook has no safety notes or emergency numbers until someone adds them in the brochure settings.
- Proposal numbers start with the first quotation sent after this change; older ones have no kept copy to count.

## Brochure Studio hub (2026-12-21)

Batch 1 of the hub follow-up. Trips → Brochure Studio is now the one place for brochure management:

- **Create & customize**: the per-trip Studio (design, presets, HTML and PDF preview). Super admin, content and operations managers.
- **Customer settings**, **Editions**, **Branding**: shown only to roles with `canManageSettings` (super admin, content manager); `PUT /api/admin/settings` stays guarded by the CMS guard.
- Saving re-reads `GET /api/admin/settings` and overwrites only brochure fields, so other site settings edited meanwhile are kept.
- Site CMS → Integrations shows a "Brochure settings have moved" card instead of the old fieldset.

Settings (site_settings, migrations `d4e5f6a7b8c9`, `e5f6a7b8c9d0`):

| Field | Meaning |
|---|---|
| `brochure_section_enabled` | Hides the trip page section and makes the public PDF route return 404. |
| `brochure_picker_templates` | Ordered editions customers may download; `null` = default set. Editions outside it return 404 on the public route; admin routes are unaffected. |
| `featured_brochure_template` | Top Pick; must be in an explicit list while the section is enabled. |
| `brochure_section_copy` | eyebrow, heading, description (`{trip}`), download label, first option label, alternatives label, view-all label, notice. Blank = default. |
| `brochure_presentation` | `display_mode` (`ALL` default, `RECOMMENDED_PLUS_ALTERNATIVES`, `SINGLE`), `alternatives_count` 1–6, `show_edition_descriptions`. Presentation only; the list decides what is downloadable. |

Edition previews in the Editions tab use the admin HTML preview, so no PDF is rendered while browsing editions.
