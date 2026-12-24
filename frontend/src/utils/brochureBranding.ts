import type { AdminSettingsPayload, BrochureSectionCopyDraft } from '../types/admin';
import type { BrochureDisplayMode, BrochurePresentation } from '../types/landing';
import {
  BROCHURE_TEMPLATES,
  DEFAULT_FEATURED_BADGE_LABEL,
  templateTheme,
  themeTemplateKey,
  type BrochureCopy,
  type BrochureTheme,
  type HandbookCopy,
} from '../types/brochure';

/** Limits mirror the site settings schema in `backend/app/schemas/admin_cms.py`. */
export const MAX_BROCHURE_PHONES = 4;
export const MAX_BROCHURE_TERMS = 30;
export const MAX_WATERMARK_OPACITY = 0.3;
export const MAX_FEATURED_BADGE_LABEL = 40;
export const MAX_BROCHURE_SECTION_TEXT = 60;
export const MAX_BROCHURE_SECTION_DESCRIPTION = 300;
export const MAX_BROCHURE_SECTION_NOTICE = 200;
export const MIN_BROCHURE_ALTERNATIVES = 1;
export const MAX_BROCHURE_ALTERNATIVES = 6;

const BROCHURE_DISPLAY_MODES: readonly BrochureDisplayMode[] = [
  'ALL',
  'RECOMMENDED_PLUS_ALTERNATIVES',
  'SINGLE',
];

export const DEFAULT_BROCHURE_PRESENTATION: BrochurePresentation = {
  displayMode: 'ALL',
  alternativesCount: 3,
  showEditionDescriptions: false,
};

export const DEFAULT_BROCHURE_SECTION_COPY = {
  heading: 'Trip Brochure',
  description:
    'A print-ready PDF of {trip} with the itinerary, inclusions, departures and a QR code back to this page. Handy for sharing with your group.',
  downloadLabel: 'Download Luxury Brochure (PDF)',
  tripDesignLabel: 'Signature edition',
  eyebrow: '',
  alternativesLabel: 'Prefer another style?',
  viewAllLabel: 'View all editions',
  notice: '',
} as const;

export function defaultBrochurePickerThemes(featured?: string | null): BrochureTheme[] {
  const featuredKey = featured ? themeTemplateKey(featured) : null;
  return BROCHURE_TEMPLATES.filter((t) => !t.signature || t.key === featuredKey).map((t) =>
    templateTheme(t.key),
  );
}

function cleanSectionCopy(
  copy: BrochureSectionCopyDraft | null | undefined,
): BrochureSectionCopyDraft | null | string {
  if (!copy) return null;
  const norm = (value: string | null | undefined) => {
    const trimmed = value?.trim() ?? '';
    return trimmed || null;
  };
  const cleaned: BrochureSectionCopyDraft = {
    heading: norm(copy.heading),
    description: norm(copy.description),
    downloadLabel: norm(copy.downloadLabel),
    tripDesignLabel: norm(copy.tripDesignLabel),
    eyebrow: norm(copy.eyebrow),
    alternativesLabel: norm(copy.alternativesLabel),
    viewAllLabel: norm(copy.viewAllLabel),
    notice: norm(copy.notice),
  };
  if (
    (cleaned.heading?.length ?? 0) > MAX_BROCHURE_SECTION_TEXT ||
    (cleaned.downloadLabel?.length ?? 0) > MAX_BROCHURE_SECTION_TEXT ||
    (cleaned.tripDesignLabel?.length ?? 0) > MAX_BROCHURE_SECTION_TEXT ||
    (cleaned.eyebrow?.length ?? 0) > MAX_BROCHURE_SECTION_TEXT ||
    (cleaned.alternativesLabel?.length ?? 0) > MAX_BROCHURE_SECTION_TEXT ||
    (cleaned.viewAllLabel?.length ?? 0) > MAX_BROCHURE_SECTION_TEXT
  ) {
    return `Trip brochure section labels must be ${MAX_BROCHURE_SECTION_TEXT} characters or fewer.`;
  }
  if ((cleaned.description?.length ?? 0) > MAX_BROCHURE_SECTION_DESCRIPTION) {
    return `Trip brochure section description must be ${MAX_BROCHURE_SECTION_DESCRIPTION} characters or fewer.`;
  }
  if ((cleaned.notice?.length ?? 0) > MAX_BROCHURE_SECTION_NOTICE) {
    return `Trip brochure section notice must be ${MAX_BROCHURE_SECTION_NOTICE} characters or fewer.`;
  }
  if (
    !cleaned.heading &&
    !cleaned.description &&
    !cleaned.downloadLabel &&
    !cleaned.tripDesignLabel &&
    !cleaned.eyebrow &&
    !cleaned.alternativesLabel &&
    !cleaned.viewAllLabel &&
    !cleaned.notice
  ) {
    return null;
  }
  return cleaned;
}

function cleanPresentation(
  presentation: BrochurePresentation | null | undefined,
): BrochurePresentation | null | string {
  if (!presentation) return null;
  if (!BROCHURE_DISPLAY_MODES.includes(presentation.displayMode)) {
    return 'Choose a valid brochure section display mode.';
  }
  if (
    !Number.isInteger(presentation.alternativesCount) ||
    presentation.alternativesCount < MIN_BROCHURE_ALTERNATIVES ||
    presentation.alternativesCount > MAX_BROCHURE_ALTERNATIVES
  ) {
    return `Alternative editions count must be between ${MIN_BROCHURE_ALTERNATIVES} and ${MAX_BROCHURE_ALTERNATIVES}.`;
  }
  return {
    displayMode: presentation.displayMode,
    alternativesCount: presentation.alternativesCount,
    showEditionDescriptions: Boolean(presentation.showEditionDescriptions),
  };
}

/** Signature brochure copy fields; limits mirror `BrochureCopySchema`. */
export const BROCHURE_COPY_FIELDS: { key: keyof BrochureCopy; label: string; max: number }[] = [
  { key: 'collectionLabel', label: 'Cover label (optional)', max: 60 },
  { key: 'introHeading', label: 'Introduction heading', max: 80 },
  { key: 'momentsHeading', label: 'Photo story heading', max: 80 },
  { key: 'itineraryHeading', label: 'Itinerary heading', max: 80 },
  { key: 'staysHeading', label: 'Stays heading', max: 80 },
  { key: 'inclusionsHeading', label: 'Inclusions heading', max: 80 },
  { key: 'investmentHeading', label: 'Price and dates heading', max: 80 },
  { key: 'essentialsHeading', label: 'Essentials heading', max: 80 },
  { key: 'termsHeading', label: 'Terms heading', max: 80 },
  { key: 'closingHeading', label: 'Closing heading', max: 80 },
  { key: 'closingText', label: 'Closing line (optional)', max: 240 },
  { key: 'collegeLabel', label: 'Cover line for colleges', max: 60 },
  { key: 'corporateLabel', label: 'Cover line for companies', max: 60 },
  { key: 'privateLabel', label: 'Cover line for private groups', max: 60 },
  { key: 'priceTiersHeading', label: 'Group prices heading', max: 80 },
  { key: 'similarPropertyNote', label: 'Note under indicative stays', max: 200 },
];

/** Limits mirror `HandbookCopySchema`. */
export const MAX_HANDBOOK_NOTES = 12;
export const MAX_HANDBOOK_NOTE_LENGTH = 300;
export const MAX_HANDBOOK_CONTACTS = 6;

type HandbookHeadingKey = Exclude<keyof HandbookCopy, 'intro' | 'safetyNotes' | 'emergencyContacts'>;

export const HANDBOOK_HEADING_FIELDS: { key: HandbookHeadingKey; label: string; max: number }[] = [
  { key: 'title', label: 'Handbook title', max: 60 },
  { key: 'overviewHeading', label: 'Overview heading', max: 80 },
  { key: 'travellersHeading', label: 'Travellers heading', max: 80 },
  { key: 'safetyHeading', label: 'Safety heading', max: 80 },
  { key: 'reachHeading', label: 'Getting there heading', max: 80 },
];

export function cleanLines(lines: string[] | undefined | null): string[] {
  return (lines ?? []).map((line) => line.trim()).filter(Boolean);
}

/** Drops empty rows; returns an error message for what the server would reject. */
function cleanHandbook(copy: HandbookCopy): HandbookCopy | string {
  const safetyNotes = cleanLines(copy.safetyNotes);
  if (safetyNotes.length > MAX_HANDBOOK_NOTES) {
    return `Add at most ${MAX_HANDBOOK_NOTES} handbook safety notes.`;
  }
  if (safetyNotes.some((note) => note.length > MAX_HANDBOOK_NOTE_LENGTH)) {
    return `Each handbook safety note must be ${MAX_HANDBOOK_NOTE_LENGTH} characters or fewer.`;
  }
  const emergencyContacts = copy.emergencyContacts
    .map((row) => ({ label: row.label.trim(), phone: row.phone.trim() }))
    .filter((row) => row.label || row.phone);
  if (emergencyContacts.some((row) => !row.label || !/^[0-9+() -]{3,32}$/.test(row.phone))) {
    return 'Each handbook emergency contact needs a name and a phone number.';
  }
  return { ...copy, safetyNotes, emergencyContacts };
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
  const handbook = draft.handbookCopy ? cleanHandbook(draft.handbookCopy) : null;
  if (typeof handbook === 'string') return { ok: false, error: handbook };
  const sectionCopy = cleanSectionCopy(draft.brochureSectionCopy);
  if (typeof sectionCopy === 'string') return { ok: false, error: sectionCopy };
  const presentation = cleanPresentation(draft.brochurePresentation);
  if (typeof presentation === 'string') return { ok: false, error: presentation };
  const picker = draft.brochurePickerTemplates;
  if (Array.isArray(picker) && new Set(picker).size !== picker.length) {
    return { ok: false, error: 'Each brochure edition can be listed once.' };
  }
  const intro = draft.brochureCancellationPolicy?.intro.trim() ?? '';
  const items = cleanLines(draft.brochureCancellationPolicy?.items);
  return {
    ok: true,
    value: {
      brochureTermsAndConditions: terms,
      brochureCancellationPolicy: intro || items.length ? { intro, items } : null,
      ...(draft.brochureCopy ? { brochureCopy: draft.brochureCopy } : {}),
      ...(handbook ? { handbookCopy: handbook } : {}),
      brochurePhones: phones,
      brochureEmail: draft.brochureEmail?.trim() || null,
      brochureWebsite: website,
      brochureWatermarkOpacity: draft.brochureWatermarkOpacity ?? 0.06,
      featuredBrochureTemplate: draft.featuredBrochureTemplate ?? 'EMERALD_EXPEDITION',
      featuredBrochureBadgeLabel: badgeLabel,
      brochureSectionEnabled: draft.brochureSectionEnabled ?? true,
      brochurePickerTemplates: Array.isArray(picker) ? [...picker] : null,
      brochureSectionCopy: sectionCopy,
      brochurePresentation: presentation,
    },
  };
}
