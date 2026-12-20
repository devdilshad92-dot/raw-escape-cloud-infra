import { useEffect, useMemo, useState } from 'react';
import { useEscapeKey } from '../../../hooks/useEscapeKey';
import { fetchAdminBrochurePreview } from '../../../services/brochureApi';
import type { AdminSettingsPayload, AdminTrip } from '../../../types/admin';
import {
  BROCHURE_TEMPLATES,
  DEFAULT_FEATURED_BADGE_LABEL,
  templateTheme,
  themeTemplateKey,
  type BrochureTemplateOption,
  type BrochureTheme,
} from '../../../types/brochure';
import { defaultBrochurePickerThemes } from '../../../utils/brochureBranding';
import { BrochureCoverSwatch } from '../../brochure/BrochureTemplatePicker';
import { CloseIcon } from '../../common/Icons';
import { TopPickBadge } from '../../common/TopPickBadge';

interface BrochureEditionsPanelProps {
  draft: AdminSettingsPayload;
  onChange: (patch: Partial<AdminSettingsPayload>) => void;
  trips: AdminTrip[];
  getToken: () => Promise<string | null>;
  onOpenInStudio: (trip: AdminTrip) => void;
}

const VALID_THEMES = new Set<BrochureTheme>(BROCHURE_TEMPLATES.map((t) => templateTheme(t.key)));
const PREVIEW_DOCUMENT_WIDTH = 860;
const TOP_PICK_HIDE_BLOCKED = 'Choose another Top Pick before hiding this edition.';

function normalizeVisibleThemes(raw: BrochureTheme[] | null | undefined): BrochureTheme[] | null {
  if (raw === null || raw === undefined) return null;
  const seen = new Set<BrochureTheme>();
  const result: BrochureTheme[] = [];
  for (const item of raw) {
    if (!VALID_THEMES.has(item) || seen.has(item)) continue;
    seen.add(item);
    result.push(item);
  }
  return result;
}

/** Editions manager: visibility, order, Top Pick recommendation, preview, and Studio entry. */
export function BrochureEditionsPanel({
  draft,
  onChange,
  trips,
  getToken,
  onOpenInStudio,
}: BrochureEditionsPanelProps) {
  const publishedTrips = useMemo(() => trips.filter((trip) => trip.isPublished), [trips]);
  const [selectedTripId, setSelectedTripId] = useState<string>(publishedTrips[0]?.id ?? '');
  const [blockMessage, setBlockMessage] = useState<string | null>(null);
  const [previewOption, setPreviewOption] = useState<BrochureTemplateOption | null>(null);
  const [previewHtml, setPreviewHtml] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);

  useEffect(() => {
    if (publishedTrips.length === 0) {
      if (selectedTripId !== '') setSelectedTripId('');
      return;
    }
    if (!publishedTrips.some((trip) => trip.id === selectedTripId)) {
      setSelectedTripId(publishedTrips[0].id);
    }
  }, [publishedTrips, selectedTripId]);

  const selectedTrip = useMemo(
    () => publishedTrips.find((trip) => trip.id === selectedTripId) ?? null,
    [publishedTrips, selectedTripId],
  );

  const featuredKey = themeTemplateKey(draft.featuredBrochureTemplate);
  const featuredTheme = templateTheme(featuredKey);
  const badgeLabel = draft.featuredBrochureBadgeLabel?.trim() || DEFAULT_FEATURED_BADGE_LABEL;

  const explicitPicker = normalizeVisibleThemes(draft.brochurePickerTemplates);
  const effectiveThemes: BrochureTheme[] =
    explicitPicker ?? defaultBrochurePickerThemes(draft.featuredBrochureTemplate);
  const visibleSet = new Set<BrochureTheme>(effectiveThemes);

  const orderedCards =
    explicitPicker === null
      ? BROCHURE_TEMPLATES
      : [
          ...effectiveThemes
            .map((theme) => BROCHURE_TEMPLATES.find((t) => templateTheme(t.key) === theme))
            .filter((t): t is BrochureTemplateOption => Boolean(t)),
          ...BROCHURE_TEMPLATES.filter((t) => !visibleSet.has(templateTheme(t.key))),
        ];

  const toggleVisibility = (theme: BrochureTheme) => {
    const isVisible = visibleSet.has(theme);
    if (isVisible && theme === featuredTheme) {
      setBlockMessage(TOP_PICK_HIDE_BLOCKED);
      return;
    }
    setBlockMessage(null);
    const next = isVisible
      ? effectiveThemes.filter((item) => item !== theme)
      : [...effectiveThemes, theme];
    onChange({ brochurePickerTemplates: next });
  };

  const moveEdition = (theme: BrochureTheme, delta: -1 | 1) => {
    const index = effectiveThemes.indexOf(theme);
    const target = index + delta;
    if (index === -1 || target < 0 || target >= effectiveThemes.length) return;
    setBlockMessage(null);
    const next = [...effectiveThemes];
    [next[index], next[target]] = [next[target], next[index]];
    onChange({ brochurePickerTemplates: next });
  };

  const setTopPick = (theme: BrochureTheme) => {
    if (!visibleSet.has(theme)) return;
    setBlockMessage(null);
    onChange({ featuredBrochureTemplate: theme });
  };

  const resetToDefault = () => {
    setBlockMessage(null);
    onChange({ brochurePickerTemplates: null });
  };

  useEscapeKey(Boolean(previewOption), () => {
    if (previewOption) setPreviewOption(null);
  });

  useEffect(() => {
    if (!previewOption || !selectedTrip) return;
    const controller = new AbortController();
    setPreviewLoading(true);
    setPreviewError(null);
    setPreviewHtml(null);

    void (async () => {
      try {
        const token = await getToken();
        if (controller.signal.aborted) return;
        if (!token) {
          throw new Error('Your session has ended. Sign in again.');
        }
        const html = await fetchAdminBrochurePreview(
          token,
          selectedTrip.id,
          { template: previewOption.key },
          controller.signal,
        );
        if (!controller.signal.aborted) setPreviewHtml(html);
      } catch (err) {
        if (!controller.signal.aborted) {
          setPreviewError(err instanceof Error ? err.message : 'Unable to render the preview.');
        }
      } finally {
        if (!controller.signal.aborted) setPreviewLoading(false);
      }
    })();

    return () => controller.abort();
  }, [getToken, previewOption, selectedTrip]);

  return (
    <div data-testid="featured-brochure-settings" className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3 rounded-xl border border-admin-gray-200 bg-white p-4">
        <div className="min-w-0">
          <h3 className="font-headline text-title-md text-admin-gray-900">Editions</h3>
          <p className="mt-0.5 font-mono text-[12px] text-admin-gray-600 tabular-nums">
            {BROCHURE_TEMPLATES.length} editions · {effectiveThemes.length} customer-visible
          </p>
        </div>

        <div className="flex flex-wrap items-end gap-3">
          <label className="flex flex-col gap-1 font-label text-label-sm text-admin-gray-500">
            Preview trip
            <select
              value={selectedTripId}
              disabled={publishedTrips.length === 0}
              onChange={(e) => setSelectedTripId(e.target.value)}
              className="min-h-[44px] min-w-[200px] max-w-full rounded-md border border-admin-gray-200 bg-white px-3 text-base sm:text-body-md text-admin-gray-900 disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-admin-green-700"
            >
              {publishedTrips.length === 0 ? (
                <option value="">No published trips</option>
              ) : (
                publishedTrips.map((trip) => (
                  <option key={trip.id} value={trip.id}>
                    {trip.title}
                  </option>
                ))
              )}
            </select>
          </label>
          <button
            type="button"
            onClick={resetToDefault}
            className="min-h-[44px] rounded-md border border-admin-gray-200 bg-white px-3.5 font-label text-label-sm text-admin-gray-900 hover:bg-admin-gray-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-admin-green-700"
          >
            Reset to default
          </button>
        </div>
      </div>

      {blockMessage && (
        <p
          role="alert"
          className="rounded-lg border border-error/30 bg-error-container px-3.5 py-2.5 font-body text-body-sm text-error"
        >
          {blockMessage}
        </p>
      )}

      <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {orderedCards.map((option) => {
          const theme = templateTheme(option.key);
          const isVisible = visibleSet.has(theme);
          const visibleIndex = effectiveThemes.indexOf(theme);
          const isFeatured = theme === featuredTheme;

          return (
            <li
              key={option.key}
              className={`flex min-w-0 flex-col gap-3 rounded-2xl border bg-white p-4 transition-colors ${
                isFeatured
                  ? 'border-champagne ring-1 ring-champagne/30'
                  : 'border-admin-gray-200'
              } ${!isVisible ? 'opacity-85' : ''}`}
            >
              <BrochureCoverSwatch swatch={option.swatch} selected={isFeatured} />

              <div className="flex flex-col gap-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="font-semibold text-sm text-admin-gray-900">{option.label}</h4>
                  {isFeatured && <TopPickBadge label={badgeLabel} />}
                </div>
                <p className="font-body text-body-sm text-admin-gray-600">{option.description}</p>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-admin-gray-200/70 pt-3">
                <button
                  type="button"
                  role="switch"
                  aria-checked={isVisible}
                  aria-label={`${option.label} customer visible`}
                  onClick={() => toggleVisibility(theme)}
                  className="inline-flex min-h-[40px] items-center gap-2 rounded-lg pr-2 font-label text-label-sm text-admin-gray-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-admin-green-700"
                >
                  <span
                    aria-hidden="true"
                    className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
                      isVisible ? 'bg-admin-green-700' : 'bg-admin-gray-300'
                    }`}
                  >
                    <span
                      className={`inline-block h-4 w-4 rounded-full bg-white shadow transition-transform ${
                        isVisible ? 'translate-x-6' : 'translate-x-1'
                      }`}
                    />
                  </span>
                  Customer visible
                </button>

                {isVisible && (
                  <span className="font-mono text-[12px] text-admin-gray-500 tabular-nums">
                    #{visibleIndex + 1} of {effectiveThemes.length}
                  </span>
                )}
              </div>

              {isVisible && (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    aria-label={`Move ${option.label} earlier`}
                    disabled={visibleIndex <= 0}
                    onClick={() => moveEdition(theme, -1)}
                    className="min-h-[40px] flex-1 rounded-lg border border-admin-gray-200 bg-white px-2.5 font-label text-label-sm text-admin-gray-900 hover:bg-admin-gray-50 disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-admin-green-700"
                  >
                    Move earlier
                  </button>
                  <button
                    type="button"
                    aria-label={`Move ${option.label} later`}
                    disabled={visibleIndex >= effectiveThemes.length - 1}
                    onClick={() => moveEdition(theme, 1)}
                    className="min-h-[40px] flex-1 rounded-lg border border-admin-gray-200 bg-white px-2.5 font-label text-label-sm text-admin-gray-900 hover:bg-admin-gray-50 disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-admin-green-700"
                  >
                    Move later
                  </button>
                </div>
              )}

              <div className="mt-auto flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  disabled={!isVisible}
                  aria-pressed={isFeatured}
                  onClick={() => setTopPick(theme)}
                  className={`min-h-[40px] rounded-lg border px-3 font-label text-label-sm transition-colors disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-admin-green-700 ${
                    isFeatured
                      ? 'border-admin-green-700 bg-admin-green-50 text-admin-green-800'
                      : 'border-admin-gray-200 bg-white text-admin-gray-900 hover:bg-admin-gray-50'
                  }`}
                >
                  {isFeatured ? 'Top Pick' : 'Set as Top Pick'}
                </button>
                <button
                  type="button"
                  disabled={!selectedTrip}
                  onClick={() => setPreviewOption(option)}
                  className="min-h-[40px] rounded-lg border border-admin-gray-200 bg-white px-3 font-label text-label-sm text-admin-gray-900 hover:bg-admin-gray-50 disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-admin-green-700"
                >
                  Preview
                </button>
                <button
                  type="button"
                  disabled={!selectedTrip}
                  onClick={() => selectedTrip && onOpenInStudio(selectedTrip)}
                  className="min-h-[40px] rounded-lg border border-admin-gray-200 bg-white px-3 font-label text-label-sm text-admin-gray-900 hover:bg-admin-gray-50 disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-admin-green-700"
                >
                  Open in Studio
                </button>
              </div>
            </li>
          );
        })}
      </ul>

      {previewOption && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Preview ${previewOption.label}`}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-3 sm:p-6"
          onClick={() => setPreviewOption(null)}
        >
          <div
            className="flex h-[85vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-admin-gray-200 bg-white shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3 border-b border-admin-gray-200 px-4 py-3">
              <div className="min-w-0">
                <h4 className="truncate font-semibold text-sm text-admin-gray-900">
                  {previewOption.label}
                </h4>
                {selectedTrip && (
                  <p className="truncate font-mono text-[12px] text-admin-gray-500">
                    {selectedTrip.title}
                  </p>
                )}
              </div>
              <button
                type="button"
                aria-label="Close preview"
                onClick={() => setPreviewOption(null)}
                className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-lg border border-admin-gray-200 bg-white text-admin-gray-800 hover:bg-admin-gray-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-admin-green-700"
              >
                <CloseIcon className="h-4 w-4" />
              </button>
            </div>

            <div className="relative flex-1 overflow-auto bg-admin-gray-100">
              {previewLoading && (
                <p className="p-6 font-body text-body-md text-admin-gray-600">
                  Preparing preview…
                </p>
              )}
              {previewError && (
                <p role="alert" className="p-6 font-body text-body-md text-error">
                  {previewError}
                </p>
              )}
              {previewHtml && !previewLoading && (
                <iframe
                  title={`Brochure preview: ${previewOption.label}`}
                  sandbox=""
                  srcDoc={previewHtml}
                  style={{ width: PREVIEW_DOCUMENT_WIDTH }}
                  className="mx-auto block h-full min-h-[36rem] border-0 bg-white"
                />
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
