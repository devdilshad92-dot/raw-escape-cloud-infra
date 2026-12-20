import { useId } from 'react';
import type { AdminSettingsPayload, BrochureSectionCopyDraft } from '../../types/admin';
import {
  BROCHURE_COPY_FIELDS,
  DEFAULT_BROCHURE_SECTION_COPY,
  MAX_BROCHURE_PHONES,
  MAX_BROCHURE_SECTION_DESCRIPTION,
  MAX_BROCHURE_SECTION_TEXT,
  MAX_FEATURED_BADGE_LABEL,
  MAX_WATERMARK_OPACITY,
  defaultBrochurePickerThemes,
} from '../../utils/brochureBranding';
import {
  BROCHURE_TEMPLATES,
  DEFAULT_FEATURED_BADGE_LABEL,
  templateTheme,
  themeTemplateKey,
  type BrochureTheme,
} from '../../types/brochure';
import { AdminHandbookFieldset } from './AdminHandbookFieldset';
import { BrochureTemplatePicker } from '../brochure/BrochureTemplatePicker';

interface AdminBrochureBrandingFieldsetProps {
  draft: AdminSettingsPayload;
  onChange: (patch: Partial<AdminSettingsPayload>) => void;
}

const INPUT_CLASS =
  'min-h-[40px] rounded-md border border-admin-gray-200 bg-white px-2 text-body-md';
const LABEL_CLASS = 'flex flex-col gap-1 font-label text-label-sm text-admin-gray-500';

/** Lines are kept as typed (blank lines included) until saved, so Enter works while editing. */
const toLines = (text: string) => text.split('\n');
const fromLines = (lines: string[] | undefined | null) => (lines ?? []).join('\n');

/** Terms, cancellation policy, contacts and watermark printed on every trip brochure. */
export function AdminBrochureBrandingFieldset({ draft, onChange }: AdminBrochureBrandingFieldsetProps) {
  const id = useId();
  const policy = draft.brochureCancellationPolicy ?? { intro: '', items: [] };
  const opacity = draft.brochureWatermarkOpacity ?? 0.06;
  const sectionEnabled = draft.brochureSectionEnabled ?? true;
  const sectionCopy: BrochureSectionCopyDraft = draft.brochureSectionCopy ?? {
    heading: null,
    description: null,
    downloadLabel: null,
    tripDesignLabel: null,
  };
  const explicitPicker = draft.brochurePickerTemplates ?? null;
  const effectiveThemes: BrochureTheme[] =
    explicitPicker ?? defaultBrochurePickerThemes(draft.featuredBrochureTemplate);
  const selectedSet = new Set<BrochureTheme>(effectiveThemes);
  // Display selected editions in their saved order, followed by unselected editions in catalogue order.
  const pickerRows =
    explicitPicker === null
      ? BROCHURE_TEMPLATES
      : [
          ...effectiveThemes
            .map((theme) => BROCHURE_TEMPLATES.find((t) => templateTheme(t.key) === theme))
            .filter((t): t is (typeof BROCHURE_TEMPLATES)[number] => Boolean(t)),
          ...BROCHURE_TEMPLATES.filter((t) => !selectedSet.has(templateTheme(t.key))),
        ];

  const toggleEdition = (theme: BrochureTheme) => {
    const next = selectedSet.has(theme)
      ? effectiveThemes.filter((item) => item !== theme)
      : [...effectiveThemes, theme];
    onChange({ brochurePickerTemplates: next });
  };

  const moveEdition = (theme: BrochureTheme, delta: -1 | 1) => {
    const index = effectiveThemes.indexOf(theme);
    const target = index + delta;
    if (index === -1 || target < 0 || target >= effectiveThemes.length) return;
    const next = [...effectiveThemes];
    [next[index], next[target]] = [next[target], next[index]];
    onChange({ brochurePickerTemplates: next });
  };

  const patchSectionCopy = (field: keyof BrochureSectionCopyDraft, value: string) => {
    onChange({
      brochureSectionCopy: {
        ...sectionCopy,
        [field]: value.length === 0 ? null : value,
      },
    });
  };

  return (
    <fieldset
      aria-labelledby={`${id}-legend`}
      className="flex flex-col gap-gutter-sm pt-6 border-t border-admin-gray-200/60"
    >
      <legend id={`${id}-legend`} className="font-headline text-title-md text-admin-gray-900">
        Brochure Branding
      </legend>
      <p className="font-body text-body-sm text-admin-gray-500">
        Printed on every trip brochure and client quote. A trip&apos;s own cancellation policy
        replaces the one below on that trip&apos;s brochure.
      </p>

      <div data-testid="featured-brochure-settings" className="flex flex-col gap-gutter-sm p-gutter-sm rounded-md bg-white border border-admin-green-700/25">
        <BrochureTemplatePicker
          legend="Recommended edition (Top Pick)"
          value={themeTemplateKey(draft.featuredBrochureTemplate)}
          onChange={(key) => onChange({ featuredBrochureTemplate: templateTheme(key) })}
          featured={themeTemplateKey(draft.featuredBrochureTemplate)}
          badgeLabel={draft.featuredBrochureBadgeLabel}
          compact
        />
        <label className={LABEL_CLASS}>
          Top Pick badge label
          <input
            type="text"
            maxLength={MAX_FEATURED_BADGE_LABEL}
            value={draft.featuredBrochureBadgeLabel ?? DEFAULT_FEATURED_BADGE_LABEL}
            onChange={(e) => onChange({ featuredBrochureBadgeLabel: e.target.value })}
            className={`${INPUT_CLASS} max-w-xs`}
          />
        </label>
        <p className="font-body text-body-sm text-admin-gray-500">
          Highlighted with a champagne badge in the public Trip Brochure selector and the
          Brochure Studio.
        </p>
      </div>

      <div
        data-testid="trip-brochure-section-settings"
        className="flex flex-col gap-gutter-sm p-gutter-sm rounded-md bg-white border border-admin-gray-200"
      >
        <h3 className="font-label text-label-lg text-admin-gray-900">
          Trip page brochure section
        </h3>

        <label className="inline-flex items-center gap-2 min-h-[40px] cursor-pointer font-body text-body-md text-admin-gray-900">
          <input
            type="checkbox"
            checked={sectionEnabled}
            onChange={(e) => onChange({ brochureSectionEnabled: e.target.checked })}
            className="h-5 w-5 accent-primary shrink-0"
          />
          Show the brochure section on trip pages
        </label>

        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-label text-label-sm text-admin-gray-500">
              Editions customers can pick
            </span>
            <button
              type="button"
              onClick={() => onChange({ brochurePickerTemplates: null })}
              className="min-h-[40px] rounded-md border border-admin-gray-200 bg-white px-3 font-label text-label-sm text-admin-gray-900 hover:bg-admin-gray-50"
            >
              Reset to default
            </button>
          </div>
          <ul className="flex flex-col gap-1.5">
            {pickerRows.map((option) => {
              const theme = templateTheme(option.key);
              const isSelected = selectedSet.has(theme);
              const selectedIndex = effectiveThemes.indexOf(theme);
              return (
                <li
                  key={option.key}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-admin-gray-200 px-2.5 py-1.5"
                >
                  <label className="inline-flex items-center gap-2 min-h-[40px] cursor-pointer font-body text-body-sm text-admin-gray-900 flex-1 min-w-[160px]">
                    <input
                      type="checkbox"
                      checked={isSelected}
                      onChange={() => toggleEdition(theme)}
                      className="h-5 w-5 accent-primary shrink-0"
                    />
                    <span>{option.label}</span>
                  </label>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      aria-label={`Move ${option.label} up`}
                      disabled={!isSelected || selectedIndex <= 0}
                      onClick={() => moveEdition(theme, -1)}
                      className="min-h-[40px] min-w-[40px] rounded-md border border-admin-gray-200 bg-white px-2 font-label text-label-sm text-admin-gray-900 disabled:opacity-40"
                    >
                      Up
                    </button>
                    <button
                      type="button"
                      aria-label={`Move ${option.label} down`}
                      disabled={!isSelected || selectedIndex >= effectiveThemes.length - 1}
                      onClick={() => moveEdition(theme, 1)}
                      className="min-h-[40px] min-w-[40px] rounded-md border border-admin-gray-200 bg-white px-2 font-label text-label-sm text-admin-gray-900 disabled:opacity-40"
                    >
                      Down
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
          <p className="font-body text-body-sm text-admin-gray-500">
            The trip&apos;s own design is always offered first.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <label className={LABEL_CLASS}>
            Section heading
            <input
              type="text"
              maxLength={MAX_BROCHURE_SECTION_TEXT}
              placeholder={DEFAULT_BROCHURE_SECTION_COPY.heading}
              value={sectionCopy.heading ?? ''}
              onChange={(e) => patchSectionCopy('heading', e.target.value)}
              className={INPUT_CLASS}
            />
          </label>
          <label className={LABEL_CLASS}>
            Download button text
            <input
              type="text"
              maxLength={MAX_BROCHURE_SECTION_TEXT}
              placeholder={DEFAULT_BROCHURE_SECTION_COPY.downloadLabel}
              value={sectionCopy.downloadLabel ?? ''}
              onChange={(e) => patchSectionCopy('downloadLabel', e.target.value)}
              className={INPUT_CLASS}
            />
          </label>
          <label className={`${LABEL_CLASS} md:col-span-2`}>
            Description
            <textarea
              rows={3}
              maxLength={MAX_BROCHURE_SECTION_DESCRIPTION}
              placeholder={DEFAULT_BROCHURE_SECTION_COPY.description}
              value={sectionCopy.description ?? ''}
              onChange={(e) => patchSectionCopy('description', e.target.value)}
              className={`${INPUT_CLASS} py-2`}
            />
            <span className="font-body text-body-sm text-admin-gray-500">
              Use {'{trip}'} for the trip name.
            </span>
          </label>
          <label className={LABEL_CLASS}>
            First option label
            <input
              type="text"
              maxLength={MAX_BROCHURE_SECTION_TEXT}
              placeholder={DEFAULT_BROCHURE_SECTION_COPY.tripDesignLabel}
              value={sectionCopy.tripDesignLabel ?? ''}
              onChange={(e) => patchSectionCopy('tripDesignLabel', e.target.value)}
              className={INPUT_CLASS}
            />
          </label>
        </div>
      </div>

      <label className={LABEL_CLASS}>
        Terms &amp; conditions (one per line)
        <textarea
          rows={5}
          value={fromLines(draft.brochureTermsAndConditions)}
          onChange={(e) => onChange({ brochureTermsAndConditions: toLines(e.target.value) })}
          className={`${INPUT_CLASS} py-2`}
        />
      </label>

      <label className={LABEL_CLASS}>
        Cancellation policy introduction
        <textarea
          rows={2}
          maxLength={600}
          value={policy.intro}
          onChange={(e) =>
            onChange({ brochureCancellationPolicy: { ...policy, intro: e.target.value } })
          }
          className={`${INPUT_CLASS} py-2`}
        />
      </label>
      <label className={LABEL_CLASS}>
        Cancellation policy points (one per line)
        <textarea
          rows={4}
          value={fromLines(policy.items)}
          onChange={(e) =>
            onChange({ brochureCancellationPolicy: { ...policy, items: toLines(e.target.value) } })
          }
          className={`${INPUT_CLASS} py-2`}
        />
      </label>

      {draft.brochureCopy && (
        <details className="rounded-md border border-admin-gray-200 bg-white p-gutter-sm">
          <summary className="min-h-[36px] cursor-pointer font-label text-label-lg text-admin-gray-900">
            Raw Escape Signature headings
          </summary>
          <p className="mb-2 font-body text-body-sm text-admin-gray-500">
            Clear a heading and save to go back to the standard wording.
          </p>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {BROCHURE_COPY_FIELDS.map(({ key, label, max }) => (
              <label key={key} className={LABEL_CLASS}>
                {label}
                <input
                  type="text"
                  maxLength={max}
                  value={draft.brochureCopy?.[key] ?? ''}
                  onChange={(e) =>
                    draft.brochureCopy &&
                    onChange({ brochureCopy: { ...draft.brochureCopy, [key]: e.target.value } })
                  }
                  className={INPUT_CLASS}
                />
              </label>
            ))}
          </div>
        </details>
      )}

      <AdminHandbookFieldset draft={draft} onChange={onChange} />

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <label className={LABEL_CLASS}>
          Brochure phone numbers (one per line, up to {MAX_BROCHURE_PHONES})
          <textarea
            rows={2}
            value={fromLines(draft.brochurePhones)}
            onChange={(e) => onChange({ brochurePhones: toLines(e.target.value) })}
            className={`${INPUT_CLASS} py-2`}
          />
        </label>
        <label className={LABEL_CLASS}>
          Brochure email
          <input
            type="email"
            maxLength={255}
            value={draft.brochureEmail ?? ''}
            onChange={(e) => onChange({ brochureEmail: e.target.value })}
            className={INPUT_CLASS}
          />
        </label>
        <label className={LABEL_CLASS}>
          Brochure website
          <input
            type="url"
            maxLength={255}
            placeholder="https://"
            value={draft.brochureWebsite ?? ''}
            onChange={(e) => onChange({ brochureWebsite: e.target.value })}
            className={INPUT_CLASS}
          />
        </label>
      </div>
      <p className="font-body text-body-sm text-admin-gray-500">
        Blank phone, email or website fields fall back to the contact details above.
      </p>

      <label className={LABEL_CLASS}>
        Watermark opacity: <span className="tabular-nums">{Math.round(opacity * 100)}%</span>
        <input
          type="range"
          min={0}
          max={MAX_WATERMARK_OPACITY}
          step={0.01}
          value={opacity}
          onChange={(e) => onChange({ brochureWatermarkOpacity: Number(e.target.value) })}
          className="accent-primary max-w-xs"
        />
      </label>
    </fieldset>
  );
}
