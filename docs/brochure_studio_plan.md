# Raw Escape Studio: plan

Approved 2026-12-20. Work stops for review after each batch. Nothing here needs a paid service.

| Batch | Contents | Status |
|---|---|---|
| 1 | Real PDF preview, pre-send checks, export sizes, safe booking links, PDF engine health | Done, merged locally |
| 2 | Raw Escape Signature theme, photo focal points, hotel disclosure | Built, awaiting review |
| 3A | Freeze sent quotations: snapshot plus the issued PDF in private storage | Planned |
| 3B | Render quotations through the brochure designs | Planned |
| 3C | Package options, payment schedule, revisions, WhatsApp sharing | Planned |
| 4 | Private customer link: view, request changes, accept | Planned |
| 5 | Full-screen studio, section ordering, saved drafts | Planned |
| 6 | Travel handbook after booking, proposal analytics | Planned |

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
