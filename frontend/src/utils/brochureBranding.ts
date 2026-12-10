import type { AdminSettingsPayload } from '../types/admin';

/** Limits mirror the site settings schema in `backend/app/schemas/admin_cms.py`. */
export const MAX_BROCHURE_PHONES = 4;
export const MAX_BROCHURE_TERMS = 30;
export const MAX_WATERMARK_OPACITY = 0.3;

export function cleanLines(lines: string[] | undefined | null): string[] {
  return (lines ?? []).map((line) => line.trim()).filter(Boolean);
}

/** Build the brochure branding part of the settings payload; returns an error message or the patch. */
export function brochureBrandingPayload(
  draft: AdminSettingsPayload,
): { ok: true; value: Partial<AdminSettingsPayload> } | { ok: false; error: string } {
  const phones = cleanLines(draft.brochurePhones);
  if (phones.length > MAX_BROCHURE_PHONES) {
    return { ok: false, error: `Add at most ${MAX_BROCHURE_PHONES} brochure phone numbers.` };
  }
  const terms = cleanLines(draft.brochureTermsAndConditions);
  if (terms.length > MAX_BROCHURE_TERMS) {
    return { ok: false, error: `Add at most ${MAX_BROCHURE_TERMS} brochure terms.` };
  }
  const website = draft.brochureWebsite?.trim() || null;
  if (website && !/^https:\/\/\S+$/i.test(website)) {
    return { ok: false, error: 'The brochure website must start with https://.' };
  }
  const intro = draft.brochureCancellationPolicy?.intro.trim() ?? '';
  const items = cleanLines(draft.brochureCancellationPolicy?.items);
  return {
    ok: true,
    value: {
      brochureTermsAndConditions: terms,
      brochureCancellationPolicy: intro || items.length ? { intro, items } : null,
      brochurePhones: phones,
      brochureEmail: draft.brochureEmail?.trim() || null,
      brochureWebsite: website,
      brochureWatermarkOpacity: draft.brochureWatermarkOpacity ?? 0.06,
    },
  };
}
