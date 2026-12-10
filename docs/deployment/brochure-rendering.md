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

`app/services/brochure/assets/fonts/` contains eight SIL Open Font License 1.1 fonts. Each
has its licence text beside it. Fraunces, Plus Jakarta Sans, Anton, Antonio, and
Sacramento are the unmodified Google Fonts files (about 850 KB together); the other three
are subsets. Sacramento stands in for the Canva script used on the original printed
brochures, whose licence does not cover redistribution in this repository. The subsets keep their variable weight and width
axes and cover Latin, Latin-1, Latin Extended-A, general punctuation, and the rupee sign
(U+20B9). None of the fonts declares a Reserved Font Name, so the subsets keep their
original family names.

Templates (`*.html.j2`, `*.css`) and fonts are shipped through
`[tool.setuptools.package-data]` in `backend/pyproject.toml`. If the image copies the
source tree instead of installing a wheel, the same paths must be present.

## Operational notes

- **CPU cost.** A render takes about 1–2 s of CPU. Keep `BROCHURE_MAX_CONCURRENT_RENDERS` at or below the container's vCPU count.
- **Outbound network.** The backend needs outbound HTTPS to the image hosts (S3/CDN) to embed cover and gallery photos. Without it, brochures render without photos instead of failing.
- **Print resolution.** Text, icons, gradients and the booking QR are vector, so they stay sharp at any zoom. Photos are embedded as stored, without recompression. Uploads are resized to at most 1920 px wide (`MAX_WIDTH_PX` in `app/services/image_processing.py`): about 230 dpi across a full A4 width and more for the smaller framed photos.
- **Caching.** The PDF cache is in memory and per process. It is lost on restart and is not shared between workers.
