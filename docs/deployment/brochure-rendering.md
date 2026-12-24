# Brochure PDF rendering: runtime requirements

The brochure generator (`backend/app/services/brochure/`) uses
[WeasyPrint](https://weasyprint.org/) 70+. WeasyPrint is a Python package that needs
native text-layout libraries at runtime. `pip install` does not provide them.

## System packages for the backend image

Debian/Ubuntu (`python:3.12-slim`) package names:

```text
libpango-1.0-0 libpangoft2-1.0-0 libharfbuzz0b libharfbuzz-subset0 libfontconfig1
```

- `libharfbuzz-subset0` subsets the embedded fonts. WeasyPrint 70 warns when it is missing and says future versions will require it.
- No system fonts are needed. The brochure bundles its own fonts and never falls back to system fonts. `pdffonts` on a generated PDF lists only the bundled families: Fraunces, Plus Jakarta Sans, Anton, Antonio, and Sacramento (magazine themes), or Cormorant Garamond, Instrument Sans, and Mulish (classic templates).
- The libraries add roughly 35 MB to the image.

If the libraries are missing, the API process still starts because WeasyPrint is imported
lazily. Brochure endpoints then fail with `500` until the libraries are installed.

## Bundled assets

`app/services/brochure/assets/fonts/` contains nine SIL Open Font License 1.1 fonts. Each
has its licence text beside it. Fraunces, Plus Jakarta Sans, Anton, Antonio, and
Sacramento are the unmodified Google Fonts files (about 850 KB together). Noto Sans Malayalam
(regular and bold, about 225 KB) is unmodified too; it is used only for Malayalam letters, so names
and notes print correctly on servers without system fonts. The other three are subsets. Sacramento stands in for the Canva script used on the original printed
brochures, whose licence does not cover redistribution in this repository. The subsets keep their variable weight and width
axes and cover Latin, Latin-1, Latin Extended-A, general punctuation, and the rupee sign
(U+20B9). None of the fonts declares a Reserved Font Name, so the subsets keep their
original family names.

Templates (`*.html.j2`, `*.css`, including `templates/signature/`) and fonts are shipped through
`[tool.setuptools.package-data]` in `backend/pyproject.toml`. If the image copies the
source tree instead of installing a wheel, the same paths must be present.

## Operational notes

- **CPU cost.** A render takes about 2–4 s on a development laptop once photos are cached; the first request for a trip adds the photo downloads (about 5 s for 14 photos). Layout and PDF writing are most of it. Two renders at once need about 700 MB of memory. Four different requests at once finish in about 15 s; identical ones share a single render (about 4 s). A document whose last page would be almost empty is laid out up to three times. Keep `BROCHURE_MAX_CONCURRENT_RENDERS` at or below the container's vCPU count.
- **Outbound network.** The backend needs outbound HTTPS to the image hosts (S3/CDN) to embed cover and gallery photos. Without it, brochures render without photos instead of failing.
- **Print resolution.** Text, icons, gradients and the booking QR are vector, so they stay sharp at any zoom. Photos are resized for where they are printed, by export size: WhatsApp 110 dpi, Standard 170 dpi (the default, and always used for public downloads), Print 300 dpi without extra compression. Uploads are resized to at most 1920 px wide (`MAX_WIDTH_PX` in `app/services/image_processing.py`): about 230 dpi across a full A4 width. A landscape photo cropped to fill a portrait cover prints at only about 110 dpi, so use a tall photo for printed covers.
- **Photo ratings.** The check endpoint rates each photo at its printed size: 250 DPI and up excellent, 180 good, 140 acceptable, 100 limited, below that too small. Only photos in the media library have known dimensions. Photos are never enlarged to hide a low rating.
- **Health.** `GET /api/system/telemetry` (admin only) returns `pdfRendererStatus`: `ok`, `fonts_missing`, `libraries_missing` (install the packages above) or `render_failed`. It is checked at most every 10 minutes per process.
- **Print preview.** The studio shows the PDF with PDF.js (`pdfjs-dist`, Apache-2.0), loaded only when the preview opens. The build emits its worker as `.js`, so nginx needs no extra MIME type. A Content-Security-Policy, if one is added, must allow `worker-src 'self'`.
- **Caching.** The PDF cache is in memory and per process. It is lost on restart and is not shared between workers.
- **Sent quotations.** Sending a quotation stores the exact PDF under `quotations/` in `S3_PRIVATE_BUCKET`. The API role needs `s3:PutObject`, `s3:GetObject` and `s3:DeleteObject` on that prefix, and the bucket must stay private. Staging and production refuse to send a quotation without the bucket (`503`). Local development uses `LOCAL_PRIVATE_DIR` (default `private-media/`, never served). Include the prefix in backups: it is the record of what each customer was sent.
- **Travel handbooks** are rendered on request, not stored and not cached, and count towards the same render limits.
