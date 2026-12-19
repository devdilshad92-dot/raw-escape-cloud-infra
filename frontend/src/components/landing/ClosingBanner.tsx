import { ArrowUpRight } from 'lucide-react';
import { Link } from 'react-router-dom';
import type { SiteSettings } from '../../types/landing';
import { RidgeDivider } from '../common/RidgeDivider';

interface ClosingBannerProps {
  siteSettings: SiteSettings | null;
}

/**
 * Illustrated Pine closing editorial banner right above the Footer,
 * echoing the hero mountain ridge silhouette. Brand copy derives from CMS settings.
 */
export function ClosingBanner({ siteSettings }: ClosingBannerProps) {
  const heading = siteSettings?.tagline || siteSettings?.siteTitle || 'Explore upcoming treks';
  const supporting = siteSettings?.footerSummary;

  return (
    <section
      aria-label="Explore more departures"
      className="relative overflow-hidden bg-primary text-on-primary pt-16 sm:pt-20 md:pt-24"
    >
      <div className="relative z-10 max-w-3xl mx-auto px-page-margin md:px-gutter-xl pb-10 sm:pb-14 text-center flex flex-col items-center gap-gutter-md">
        <p className="font-label text-[11px] font-semibold uppercase tracking-[0.22em] text-champagne">
          {siteSettings?.siteTitle ?? 'Raw Escape'}
        </p>
        <h2 className="font-display text-display-sm sm:text-display-md md:text-display-lg text-white tracking-tight text-balance">
          {heading}
        </h2>
        {supporting && (
          <p className="font-body text-body-md sm:text-body-lg text-white/80 max-w-xl text-pretty">
            {supporting}
          </p>
        )}
        <div className="pt-gutter-sm">
          <Link
            to="/destinations"
            className="group/cta inline-flex items-center justify-center gap-2 min-h-[48px] px-gutter-xl rounded-full bg-accent text-on-accent font-label text-label-lg shadow-glass hover:bg-white transition-colors duration-state-change"
          >
            <span>Explore upcoming treks</span>
            <ArrowUpRight
              className="h-4 w-4 shrink-0 transition-transform duration-200 group-hover/cta:translate-x-0.5 group-hover/cta:-translate-y-0.5 motion-reduce:transform-none"
              aria-hidden="true"
            />
          </Link>
        </div>
      </div>

      <RidgeDivider variant="silhouette" />
    </section>
  );
}

