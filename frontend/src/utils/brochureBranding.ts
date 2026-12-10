import type { AdminSettingsPayload } from '../types/admin';
import { DEFAULT_FEATURED_BADGE_LABEL } from '../types/brochure';

/** Limits mirror the site settings schema in `backend/app/schemas/admin_cms.py`. */
export const MAX_BROCHURE_PHONES = 4;
export const MAX_BROCHURE_TERMS = 30;
export const MAX_WATERMARK_OPACITY = 0.3;
export const MAX_FEATURED_BADGE_LABEL = 40;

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
  const badgeLabel = (draft.featuredBrochureBadgeLabel ?? DEFAULT_FEATURED_BADGE_LABEL)
    .replace(/\s+/g, ' ')
    .trim();
  if (!badgeLabel || badgeLabel.length > MAX_FEATURED_BADGE_LABEL) {
    return {
      ok: false,
      error: `The Top Pick badge label needs 1–${MAX_FEATURED_BADGE_LABEL} characters.`,
    };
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
      featuredBrochureTemplate: draft.featuredBrochureTemplate ?? 'EMERALD_EXPEDITION',
      featuredBrochureBadgeLabel: badgeLabel,
    },
  };
}
