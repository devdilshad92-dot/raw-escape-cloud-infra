import { useId, useState } from 'react';
import { fetchPublicBrochure } from '../../services/brochureApi';
import type { BrochureDownloadSource } from '../../types/brochureAnalytics';
import {
  BROCHURE_TEMPLATES,
  DEFAULT_FEATURED_BADGE_LABEL,
  themeTemplateKey,
  type BrochureTemplateKey,
} from '../../types/brochure';
import type { BrochurePresentation, BrochureSectionCopy } from '../../types/landing';
import {
  DEFAULT_BROCHURE_PRESENTATION,
  DEFAULT_BROCHURE_SECTION_COPY,
} from '../../utils/brochureBranding';
import { TopPickBadge } from '../common/TopPickBadge';
import { saveBlob } from '../../utils/download';

interface BrochureDownloadProps {
  slug: string;
  tripTitle: string;
  /** CMS-recommended edition (`siteSettings.featuredBrochureTemplate`), e.g. "NOMAD_JOURNAL". */
  featuredTemplate?: string | null;
  /** CMS badge text for the recommended edition, e.g. "Top Pick". */
  featuredBadgeLabel?: string | null;
  /** When false, hide the section entirely. */
  enabled?: boolean;
  /** Ordered BrochureTheme values (e.g. "DESERT_ROYAL"); null/omitted keeps the default list. */
  pickerTemplates?: string[] | null;
  /** Optional CMS wording overrides; `{trip}` in `description` expands to `tripTitle`. */
  copy?: Partial<Record<keyof BrochureSectionCopy, string | null>> | null;
  /** Display mode and density; defaults to `ALL` (chips + single download button). */
  presentation?: Partial<BrochurePresentation> | null;
  /** Admin live preview mode: intercept download clicks instead of calling the public API. */
  onPreviewDownload?: (template: BrochureTemplateKey | null) => void;
}

const TEMPLATE_BY_KEY = new Map(BROCHURE_TEMPLATES.map((t) => [t.key, t]));
const DEFAULT_TRIP_SWATCH: [string, string, string] = ['#F6F3EC', '#1E4635', '#B8894A'];

interface DownloadChoice {
  id: string;
  template: BrochureTemplateKey | null;
  label: string;
  description?: string;
  swatchColor: string;
}

function DownloadArrowIcon() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 20 20"
      fill="none"
      className="w-4 h-4 shrink-0"
    >
      <path
        d="M10 3v10m0 0-3.5-3.5M10 13l3.5-3.5M4 16h12"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function relativeLuminance(hex: string): number {
  const clean = hex.replace('#', '');
  if (!/^[0-9a-f]{6}$/i.test(clean)) return 1;
  const [r, g, b] = [0, 2, 4].map((i) => {
    const channel = parseInt(clean.slice(i, i + 2), 16) / 255;
    return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Pick whichever of paper/ink is darker so dark-paper editions stay visible on light chips. */
function darkerSwatch(swatch: [string, string, string]): string {
  return relativeLuminance(swatch[0]) <= relativeLuminance(swatch[1]) ? swatch[0] : swatch[1];
}

/**
 * Lets customers download a print-ready brochure built from the live trip page data.
 */
export function BrochureDownload({
  slug,
  tripTitle,
  featuredTemplate,
  featuredBadgeLabel,
  enabled,
  pickerTemplates,
  copy,
  presentation,
  onPreviewDownload,
}: BrochureDownloadProps) {
  const featured = featuredTemplate ? themeTemplateKey(featuredTemplate) : null;
  const badgeLabel = featuredBadgeLabel?.trim() || DEFAULT_FEATURED_BADGE_LABEL;
  const headingId = useId();
  const moreEditionsId = useId();
  // null = the edition the team designed for this trip (its saved brochure theme).
  const [template, setTemplate] = useState<BrochureTemplateKey | null>(null);
  const [downloadingKey, setDownloadingKey] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (enabled === false) {
    if (!onPreviewDownload) return null;
    return (
      <section
        aria-label="Brochure section hidden"
        className="rounded-lg border border-dashed border-outline-variant bg-surface-container-low p-gutter-lg text-center font-body text-body-md text-on-surface-variant"
      >
        The brochure section is hidden on trip pages.
      </section>
    );
  }

  const displayMode = presentation?.displayMode ?? DEFAULT_BROCHURE_PRESENTATION.displayMode;
  const alternativesCount = Math.min(
    6,
    Math.max(1, presentation?.alternativesCount ?? DEFAULT_BROCHURE_PRESENTATION.alternativesCount),
  );
  const showDescriptions = Boolean(presentation?.showEditionDescriptions);

  // Custom list: keep exact order (skip unknown keys), then move featured first if present.
  // Default (null/undefined): every non-signature edition, plus signature only when featured.
  const baseOptions = Array.isArray(pickerTemplates)
    ? pickerTemplates
        .map((theme) => TEMPLATE_BY_KEY.get(theme.toLowerCase() as BrochureTemplateKey))
        .filter((item): item is (typeof BROCHURE_TEMPLATES)[number] => Boolean(item))
        .filter((item, index, list) => list.findIndex((other) => other.key === item.key) === index)
    : BROCHURE_TEMPLATES.filter((t) => !t.signature || t.key === featured);
  const options = [...baseOptions].sort(
    (a, b) => Number(b.key === featured) - Number(a.key === featured),
  );

  const heading = copy?.heading?.trim() || DEFAULT_BROCHURE_SECTION_COPY.heading;
  const description = (
    copy?.description?.trim() || DEFAULT_BROCHURE_SECTION_COPY.description
  ).replaceAll('{trip}', tripTitle);
  const downloadLabel = copy?.downloadLabel?.trim() || DEFAULT_BROCHURE_SECTION_COPY.downloadLabel;
  const tripDesignLabel =
    featured === 'signature_editorial'
      ? 'Made for this trip'
      : copy?.tripDesignLabel?.trim() || DEFAULT_BROCHURE_SECTION_COPY.tripDesignLabel;
  const eyebrow = copy?.eyebrow?.trim() || '';
  const alternativesLabel =
    copy?.alternativesLabel?.trim() || DEFAULT_BROCHURE_SECTION_COPY.alternativesLabel;
  const viewAllLabel = copy?.viewAllLabel?.trim() || DEFAULT_BROCHURE_SECTION_COPY.viewAllLabel;
  const notice = copy?.notice?.trim() || '';

  const isBusyAny = downloadingKey !== null;

  const handleDownload = async (
    target: BrochureTemplateKey | null,
    source: BrochureDownloadSource,
  ) => {
    if (onPreviewDownload) {
      onPreviewDownload(target);
      return;
    }
    const key = target ?? 'signature';
    setDownloadingKey(key);
    setError(null);
    try {
      const file = await fetchPublicBrochure(slug, target, source);
      saveBlob(file.blob, file.filename);
    } catch (err) {
      setError(
        err instanceof Error && err.message
          ? err.message
          : 'We could not prepare the brochure right now. Please try again shortly.',
      );
    } finally {
      setDownloadingKey(null);
    }
  };

  const renderAlternativeButton = (
    choice: DownloadChoice,
    source: Extract<BrochureDownloadSource, 'alternative' | 'expanded'>,
  ) => {
    const isBusy = downloadingKey === choice.id;
    return (
      <button
        key={choice.id}
        type="button"
        disabled={isBusyAny}
        onClick={() => void handleDownload(choice.template, source)}
        className="w-full sm:w-auto min-h-[44px] inline-flex items-center justify-between gap-gutter-sm px-gutter-sm py-2 rounded-md border border-outline-variant bg-surface text-left text-on-surface hover:bg-surface-container transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-60 disabled:cursor-wait"
      >
        <span className="flex items-start gap-gutter-xs min-w-0">
          <span
            aria-hidden="true"
            className="mt-1 w-3 h-3 rounded-sm border border-outline-variant shrink-0"
            style={{ background: choice.swatchColor }}
          />
          <span className="flex flex-col min-w-0">
            <span className="font-label text-label-md text-on-surface">
              {isBusy ? 'Preparing brochure…' : choice.label}
            </span>
            {showDescriptions && choice.description && (
              <span className="font-body text-body-sm text-on-surface-variant">
                {choice.description}
              </span>
            )}
          </span>
        </span>
        <DownloadArrowIcon />
      </button>
    );
  };

  const featuredOption =
    featured !== null ? options.find((option) => option.key === featured) ?? null : null;
  const featuredTemplateKey = featuredOption ? featuredOption.key : null;
  const featuredButtonKey = featuredOption ? featuredOption.key : 'signature';
  const featuredSwatch = featuredOption ? featuredOption.swatch : DEFAULT_TRIP_SWATCH;
  const featuredTitle = featuredOption ? featuredOption.label : tripDesignLabel;
  const featuredDescription = featuredOption ? featuredOption.description : undefined;

  const tripDesignChoice: DownloadChoice = {
    id: 'signature',
    template: null,
    label: tripDesignLabel,
    swatchColor: darkerSwatch(DEFAULT_TRIP_SWATCH),
  };

  const alternativeChoices: DownloadChoice[] = [
    ...(featuredOption ? [tripDesignChoice] : []),
    ...options
      .filter((option) => option.key !== featuredOption?.key)
      .map((option) => ({
        id: option.key,
        template: option.key,
        label: option.label,
        description: option.description,
        swatchColor: darkerSwatch(option.swatch),
      })),
  ];

  const visibleAlternatives = alternativeChoices.slice(0, alternativesCount);
  const remainingAlternatives = alternativeChoices.slice(alternativesCount);

  return (
    <section
      aria-labelledby={headingId}
      className="flex flex-col gap-gutter-md p-gutter-lg rounded-lg border border-outline-variant bg-surface-container-low"
    >
      <div className="flex flex-col gap-gutter-xs">
        {eyebrow && (
          <p className="font-label text-label-sm uppercase tracking-[0.16em] text-champagne-ink">
            {eyebrow}
          </p>
        )}
        <h2 id={headingId} className="font-headline text-headline-sm text-on-surface">
          {heading}
        </h2>
        <p className="font-body text-body-md text-on-surface-variant">{description}</p>
      </div>

      {displayMode === 'ALL' ? (
        <>
          <fieldset className="flex flex-wrap gap-gutter-xs">
            <legend className="sr-only">Brochure style</legend>
            <label
              className={`inline-flex items-center gap-gutter-xs min-h-[40px] px-gutter-sm rounded-full border cursor-pointer font-label text-label-md transition-colors ${
                template === null
                  ? 'border-primary bg-primary text-on-primary'
                  : 'border-outline-variant bg-surface text-on-surface hover:bg-surface-container'
              }`}
            >
              <input
                type="radio"
                name="brochure-style"
                value="signature"
                checked={template === null}
                onChange={() => setTemplate(null)}
                className="sr-only"
              />
              {tripDesignLabel}
            </label>
            {options.map((option) => (
              <label
                key={option.key}
                data-featured={option.key === featured || undefined}
                className={`inline-flex items-center gap-gutter-xs min-h-[40px] px-gutter-sm rounded-full border cursor-pointer font-label text-label-md transition-colors focus-within:ring-2 focus-within:ring-primary ${
                  template === option.key
                    ? 'border-primary bg-primary text-on-primary'
                    : option.key === featured
                      ? 'border-champagne bg-surface text-on-surface hover:bg-surface-container'
                      : 'border-outline-variant bg-surface text-on-surface hover:bg-surface-container'
                }`}
              >
                <input
                  type="radio"
                  name="brochure-style"
                  value={option.key}
                  checked={template === option.key}
                  onChange={() => setTemplate(option.key)}
                  className="sr-only"
                />
                {option.label}
                <span
                  aria-hidden="true"
                  className="w-3 h-3 rounded-sm border border-outline-variant shrink-0"
                  style={{ background: darkerSwatch(option.swatch) }}
                />
                {option.key === featured && (
                  <TopPickBadge
                    label={badgeLabel}
                    tone={template === option.key ? 'onDark' : 'onLight'}
                  />
                )}
              </label>
            ))}
          </fieldset>

          {notice && <p className="font-body text-body-sm text-on-surface-variant">{notice}</p>}

          <div className="flex flex-col gap-gutter-xs">
            <button
              type="button"
              onClick={() => void handleDownload(template, 'selector')}
              disabled={isBusyAny}
              className="self-start min-h-[48px] px-gutter-xl rounded-md bg-primary text-on-primary font-label text-label-lg hover:bg-primary/90 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 disabled:opacity-60 disabled:cursor-wait"
            >
              {isBusyAny ? 'Preparing brochure…' : downloadLabel}
            </button>
            {error && (
              <p role="alert" className="font-body text-body-sm text-error">
                {error}
              </p>
            )}
          </div>
        </>
      ) : (
        <div className="flex flex-col gap-gutter-md">
          <div className="flex flex-col sm:flex-row sm:items-center gap-gutter-md p-gutter-md rounded-lg border border-champagne bg-surface">
            <span
              aria-hidden="true"
              className="relative w-full sm:w-28 h-24 sm:h-32 shrink-0 rounded-md border border-champagne/60 overflow-hidden flex flex-col"
              style={{ background: featuredSwatch[0] }}
            >
              <span className="h-[52%]" style={{ background: featuredSwatch[1] }} />
              <span
                className="mx-2 mt-2 h-[3px] w-10 rounded-full"
                style={{ background: featuredSwatch[2] }}
              />
              <span
                className="mx-2 mt-1.5 h-[2px] w-14 rounded-full opacity-40"
                style={{ background: featuredSwatch[1] }}
              />
            </span>
            <div className="flex flex-col gap-gutter-xs min-w-0 flex-1">
              {featuredOption && <TopPickBadge label={badgeLabel} className="self-start" />}
              <h3 className="font-headline text-title-md text-on-surface">{featuredTitle}</h3>
              {showDescriptions && featuredDescription && (
                <p className="font-body text-body-sm text-on-surface-variant">
                  {featuredDescription}
                </p>
              )}
              <button
                type="button"
                onClick={() => void handleDownload(featuredTemplateKey, 'featured')}
                disabled={isBusyAny}
                className="mt-1 w-full sm:w-auto sm:self-start min-h-[44px] px-gutter-lg rounded-md bg-primary text-on-primary font-label text-label-lg hover:bg-primary/90 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 disabled:opacity-60 disabled:cursor-wait"
              >
                {downloadingKey === featuredButtonKey ? 'Preparing brochure…' : downloadLabel}
              </button>
            </div>
          </div>

          {displayMode === 'RECOMMENDED_PLUS_ALTERNATIVES' && alternativeChoices.length > 0 && (
            <div className="flex flex-col gap-gutter-xs">
              <h3 className="font-label text-label-md text-on-surface-variant">
                {alternativesLabel}
              </h3>
              <div className="flex flex-col sm:flex-row sm:flex-wrap gap-gutter-xs">
                {visibleAlternatives.map((choice) => renderAlternativeButton(choice, 'alternative'))}
              </div>
              {remainingAlternatives.length > 0 && (
                <>
                  <div
                    id={moreEditionsId}
                    hidden={!showAll}
                    className={showAll ? 'flex flex-col sm:flex-row sm:flex-wrap gap-gutter-xs' : 'hidden'}
                  >
                    {remainingAlternatives.map((choice) => renderAlternativeButton(choice, 'expanded'))}
                  </div>
                  <button
                    type="button"
                    aria-expanded={showAll}
                    aria-controls={moreEditionsId}
                    onClick={() => setShowAll((prev) => !prev)}
                    className="self-start min-h-[44px] inline-flex items-center px-gutter-xs rounded-md font-label text-label-md text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                  >
                    {showAll ? 'Show fewer editions' : viewAllLabel}
                  </button>
                </>
              )}
            </div>
          )}

          {notice && <p className="font-body text-body-sm text-on-surface-variant">{notice}</p>}

          {error && (
            <p role="alert" className="font-body text-body-sm text-error">
              {error}
            </p>
          )}
        </div>
      )}
    </section>
  );
}
