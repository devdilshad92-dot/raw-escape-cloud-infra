import { useId } from 'react';
import type {
  AdminSettingsPayload,
  AdminTrip,
  BrochureSectionCopyDraft,
} from '../../../types/admin';
import { DEFAULT_FEATURED_BADGE_LABEL } from '../../../types/brochure';
import type { BrochureDisplayMode, BrochurePresentation } from '../../../types/landing';
import {
  DEFAULT_BROCHURE_PRESENTATION,
  DEFAULT_BROCHURE_SECTION_COPY,
  MAX_BROCHURE_ALTERNATIVES,
  MAX_BROCHURE_SECTION_DESCRIPTION,
  MAX_BROCHURE_SECTION_NOTICE,
  MAX_BROCHURE_SECTION_TEXT,
  MAX_FEATURED_BADGE_LABEL,
  MIN_BROCHURE_ALTERNATIVES,
} from '../../../utils/brochureBranding';
import { BrochureCustomerPreview } from './BrochureCustomerPreview';

interface BrochureCustomerSettingsPanelProps {
  draft: AdminSettingsPayload;
  onChange: (patch: Partial<AdminSettingsPayload>) => void;
  trips: AdminTrip[];
  getToken: () => Promise<string | null>;
  /** Mounts the live preview iframe only while the tab is active (default: true). */
  previewActive?: boolean;
}

const INPUT_CLASS =
  'min-h-[44px] rounded-md border border-admin-gray-200 bg-white px-3 text-base sm:text-body-md text-admin-gray-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-admin-green-700';
const LABEL_CLASS = 'flex flex-col gap-1 font-label text-label-sm text-admin-gray-500';

const DISPLAY_MODE_OPTIONS: {
  value: BrochureDisplayMode;
  title: string;
  explanation: string;
}[] = [
  {
    value: 'ALL',
    title: 'All editions',
    explanation: 'Shows every customer-visible edition together in one selector list.',
  },
  {
    value: 'RECOMMENDED_PLUS_ALTERNATIVES',
    title: 'Recommended + alternatives',
    explanation: 'Highlights the Top Pick first with a compact row of alternative editions.',
  },
  {
    value: 'SINGLE',
    title: 'Single recommended',
    explanation: 'Displays only the Top Pick edition with a direct download action.',
  },
];

/** Customer-facing trip brochure section toggle, copy, display mode, and badge label. */
export function BrochureCustomerSettingsPanel({
  draft,
  onChange,
  trips,
  getToken,
  previewActive = true,
}: BrochureCustomerSettingsPanelProps) {
  const modeGroupName = useId();
  const sectionEnabled = draft.brochureSectionEnabled ?? true;
  const sectionCopy: BrochureSectionCopyDraft = draft.brochureSectionCopy ?? {
    heading: null,
    description: null,
    downloadLabel: null,
    tripDesignLabel: null,
    eyebrow: null,
    alternativesLabel: null,
    viewAllLabel: null,
    notice: null,
  };
  const presentation: BrochurePresentation = {
    ...DEFAULT_BROCHURE_PRESENTATION,
    ...(draft.brochurePresentation ?? {}),
  };

  const patchSectionCopy = (field: keyof BrochureSectionCopyDraft, value: string) => {
    onChange({
      brochureSectionCopy: {
        ...sectionCopy,
        [field]: value.length === 0 ? null : value,
      },
    });
  };

  const patchPresentation = (patch: Partial<BrochurePresentation>) => {
    onChange({
      brochurePresentation: {
        ...presentation,
        ...patch,
      },
    });
  };

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,380px)] lg:items-start">
      <div
        data-testid="trip-brochure-section-settings"
        className="flex min-w-0 flex-col gap-5 rounded-xl border border-admin-gray-200 bg-white p-4 sm:p-5"
      >
        <div>
          <h3 className="font-headline text-title-md text-admin-gray-900">
            Trip page brochure section
          </h3>
          <p className="mt-1 font-body text-body-sm text-admin-gray-500">
            Control whether visitors can download brochures from trip pages and how editions are
            presented.
          </p>
        </div>

        <label className="inline-flex min-h-[44px] cursor-pointer items-center gap-2.5 font-body text-body-md text-admin-gray-900">
          <input
            type="checkbox"
            checked={sectionEnabled}
            onChange={(e) => onChange({ brochureSectionEnabled: e.target.checked })}
            className="h-5 w-5 shrink-0 accent-primary"
          />
          Show the brochure section on trip pages
        </label>

        <fieldset className="flex flex-col gap-3 border-t border-admin-gray-200/70 pt-4">
          <legend className="font-label text-label-lg text-admin-gray-900">
            Section wording
          </legend>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <label className={LABEL_CLASS}>
              Eyebrow
              <input
                type="text"
                maxLength={MAX_BROCHURE_SECTION_TEXT}
                placeholder="Optional label above heading"
                value={sectionCopy.eyebrow ?? ''}
                onChange={(e) => patchSectionCopy('eyebrow', e.target.value)}
                className={INPUT_CLASS}
              />
            </label>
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
            <label className={LABEL_CLASS}>
              Alternatives label
              <input
                type="text"
                maxLength={MAX_BROCHURE_SECTION_TEXT}
                placeholder={DEFAULT_BROCHURE_SECTION_COPY.alternativesLabel}
                value={sectionCopy.alternativesLabel ?? ''}
                onChange={(e) => patchSectionCopy('alternativesLabel', e.target.value)}
                className={INPUT_CLASS}
              />
            </label>
            <label className={LABEL_CLASS}>
              View-all label
              <input
                type="text"
                maxLength={MAX_BROCHURE_SECTION_TEXT}
                placeholder={DEFAULT_BROCHURE_SECTION_COPY.viewAllLabel}
                value={sectionCopy.viewAllLabel ?? ''}
                onChange={(e) => patchSectionCopy('viewAllLabel', e.target.value)}
                className={INPUT_CLASS}
              />
            </label>
            <label className={`${LABEL_CLASS} md:col-span-2`}>
              Notice
              <input
                type="text"
                maxLength={MAX_BROCHURE_SECTION_NOTICE}
                placeholder="Optional note below the download controls"
                value={sectionCopy.notice ?? ''}
                onChange={(e) => patchSectionCopy('notice', e.target.value)}
                className={INPUT_CLASS}
              />
            </label>
          </div>
          <p className="font-body text-body-sm text-admin-gray-500">
            The trip&apos;s own design is always offered first.
          </p>
        </fieldset>

        <fieldset className="flex flex-col gap-3 border-t border-admin-gray-200/70 pt-4">
          <legend className="font-label text-label-lg text-admin-gray-900">
            Edition display mode
          </legend>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
            {DISPLAY_MODE_OPTIONS.map((option) => {
              const selected = presentation.displayMode === option.value;
              return (
                <label
                  key={option.value}
                  className={`flex min-h-[44px] cursor-pointer flex-col gap-1 rounded-xl border p-3.5 transition-colors focus-within:ring-2 focus-within:ring-admin-green-700 ${
                    selected
                      ? 'border-admin-green-700 bg-admin-green-50/50'
                      : 'border-admin-gray-200 bg-white hover:bg-admin-gray-50'
                  }`}
                >
                  <span className="flex items-center gap-2">
                    <input
                      type="radio"
                      name={modeGroupName}
                      value={option.value}
                      checked={selected}
                      onChange={() => patchPresentation({ displayMode: option.value })}
                      className="h-4 w-4 shrink-0 accent-primary"
                    />
                    <span className="text-sm font-semibold text-admin-gray-900">
                      {option.title}
                    </span>
                  </span>
                  <span className="font-body text-body-sm text-admin-gray-600">
                    {option.explanation}
                  </span>
                </label>
              );
            })}
          </div>

          {presentation.displayMode === 'RECOMMENDED_PLUS_ALTERNATIVES' && (
            <label className={`${LABEL_CLASS} max-w-[220px]`}>
              Alternatives count
              <input
                type="number"
                min={MIN_BROCHURE_ALTERNATIVES}
                max={MAX_BROCHURE_ALTERNATIVES}
                step={1}
                value={presentation.alternativesCount}
                onChange={(e) => {
                  const parsed = Number(e.target.value);
                  patchPresentation({
                    alternativesCount: Number.isNaN(parsed) ? MIN_BROCHURE_ALTERNATIVES : parsed,
                  });
                }}
                className={INPUT_CLASS}
              />
            </label>
          )}

          <label className="inline-flex min-h-[44px] cursor-pointer items-center gap-2.5 font-body text-body-md text-admin-gray-900">
            <input
              type="checkbox"
              checked={presentation.showEditionDescriptions}
              onChange={(e) => patchPresentation({ showEditionDescriptions: e.target.checked })}
              className="h-5 w-5 shrink-0 accent-primary"
            />
            Show edition descriptions
          </label>

          <p className="rounded-lg border border-admin-gray-200 bg-admin-gray-50 px-3 py-2 font-body text-body-sm text-admin-gray-600">
            Hidden editions cannot be downloaded from the website; the display mode only changes
            how the allowed ones are shown.
          </p>
        </fieldset>

        <div className="border-t border-admin-gray-200/70 pt-4">
          <label className={`${LABEL_CLASS} max-w-xs`}>
            Top Pick badge label
            <input
              type="text"
              maxLength={MAX_FEATURED_BADGE_LABEL}
              value={draft.featuredBrochureBadgeLabel ?? DEFAULT_FEATURED_BADGE_LABEL}
              onChange={(e) => onChange({ featuredBrochureBadgeLabel: e.target.value })}
              className={INPUT_CLASS}
            />
          </label>
        </div>
      </div>

      <div data-slot="customer-preview" className="min-w-0 lg:sticky lg:top-6">
        {previewActive && (
          <BrochureCustomerPreview draft={draft} trips={trips} getToken={getToken} />
        )}
      </div>
    </div>
  );
}
