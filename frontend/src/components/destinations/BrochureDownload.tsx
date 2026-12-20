import { useId, useState } from 'react';
import { fetchPublicBrochure } from '../../services/brochureApi';
import {
  BROCHURE_TEMPLATES,
  DEFAULT_FEATURED_BADGE_LABEL,
  themeTemplateKey,
  type BrochureTemplateKey,
} from '../../types/brochure';
import type { BrochureSectionCopy } from '../../types/landing';
import { DEFAULT_BROCHURE_SECTION_COPY } from '../../utils/brochureBranding';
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
}

const TEMPLATE_BY_KEY = new Map(BROCHURE_TEMPLATES.map((t) => [t.key, t]));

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
}: BrochureDownloadProps) {
  const featured = featuredTemplate ? themeTemplateKey(featuredTemplate) : null;
  const badgeLabel = featuredBadgeLabel?.trim() || DEFAULT_FEATURED_BADGE_LABEL;
  const headingId = useId();
  // null = the edition the team designed for this trip (its saved brochure theme).
  const [template, setTemplate] = useState<BrochureTemplateKey | null>(null);
  const [isDownloading, setIsDownloading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (enabled === false) return null;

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

  const handleDownload = async () => {
    setIsDownloading(true);
    setError(null);
    try {
      const file = await fetchPublicBrochure(slug, template);
      saveBlob(file.blob, file.filename);
    } catch (err) {
      setError(
        err instanceof Error && err.message
          ? err.message
          : 'We could not prepare the brochure right now. Please try again shortly.',
      );
    } finally {
      setIsDownloading(false);
    }
  };

  return (
    <section
      aria-labelledby={headingId}
      className="flex flex-col gap-gutter-md p-gutter-lg rounded-lg border border-outline-variant bg-surface-container-low"
    >
      <div className="flex flex-col gap-gutter-xs">
        <h2 id={headingId} className="font-headline text-headline-sm text-on-surface">
          {heading}
        </h2>
        <p className="font-body text-body-md text-on-surface-variant">{description}</p>
      </div>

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
              <TopPickBadge label={badgeLabel} tone={template === option.key ? 'onDark' : 'onLight'} />
            )}
          </label>
        ))}
      </fieldset>

      <div className="flex flex-col gap-gutter-xs">
        <button
          type="button"
          onClick={() => void handleDownload()}
          disabled={isDownloading}
          className="self-start min-h-[48px] px-gutter-xl rounded-md bg-primary text-on-primary font-label text-label-lg hover:bg-primary/90 transition-colors disabled:opacity-60 disabled:cursor-wait"
        >
          {isDownloading ? 'Preparing brochure…' : downloadLabel}
        </button>
        {error && (
          <p role="alert" className="font-body text-body-sm text-error">
            {error}
          </p>
        )}
      </div>
    </section>
  );
}
