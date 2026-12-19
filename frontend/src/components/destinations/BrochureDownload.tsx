import { useId, useState } from 'react';
import { fetchPublicBrochure } from '../../services/brochureApi';
import {
  BROCHURE_TEMPLATES,
  DEFAULT_FEATURED_BADGE_LABEL,
  themeTemplateKey,
  type BrochureTemplateKey,
} from '../../types/brochure';
import { TopPickBadge } from '../common/TopPickBadge';
import { saveBlob } from '../../utils/download';

interface BrochureDownloadProps {
  slug: string;
  tripTitle: string;
  /** CMS-recommended edition (`siteSettings.featuredBrochureTemplate`), e.g. "NOMAD_JOURNAL". */
  featuredTemplate?: string | null;
  /** CMS badge text for the recommended edition, e.g. "Top Pick". */
  featuredBadgeLabel?: string | null;
}

/**
 * Lets customers download a print-ready brochure built from the live trip page data.
 */
export function BrochureDownload({
  slug,
  tripTitle,
  featuredTemplate,
  featuredBadgeLabel,
}: BrochureDownloadProps) {
  const featured = featuredTemplate ? themeTemplateKey(featuredTemplate) : null;
  const badgeLabel = featuredBadgeLabel?.trim() || DEFAULT_FEATURED_BADGE_LABEL;
  // Recommended edition first, then the rest in catalogue order.
  // Raw Escape Signature stays a team choice until it is featured; a trip saved with it already
  // downloads that way through the first option.
  const options = BROCHURE_TEMPLATES.filter((t) => !t.signature || t.key === featured).sort(
    (a, b) => Number(b.key === featured) - Number(a.key === featured),
  );
  const headingId = useId();
  // null = the edition the team designed for this trip (its saved brochure theme).
  const [template, setTemplate] = useState<BrochureTemplateKey | null>(null);
  const [isDownloading, setIsDownloading] = useState(false);
  const [error, setError] = useState<string | null>(null);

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
          Trip Brochure
        </h2>
        <p className="font-body text-body-md text-on-surface-variant">
          A print-ready PDF of {tripTitle} with the itinerary, inclusions, departures and a QR
          code back to this page. Handy for sharing with your group.
        </p>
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
          {featured === 'signature_editorial' ? 'Made for this trip' : 'Signature edition'}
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
              style={{ background: option.swatch[1] }}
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
          {isDownloading ? 'Preparing brochure…' : 'Download Luxury Brochure (PDF)'}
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
