import type { SocialGalleryConfig } from '../../types/landing';
import { ArrowOutwardIcon, InstagramIcon } from '../common/Icons';

interface SocialGallerySectionProps {
  gallery: SocialGalleryConfig | null;
  isLoading: boolean;
}

/**
 * CMS-managed photo gallery showcasing trail dispatches.
 */
export function SocialGallerySection({ gallery, isLoading }: SocialGallerySectionProps) {
  if (isLoading && !gallery) {
    return (
      <section aria-label="Loading photo gallery" className="flex flex-col gap-gutter-lg">
        <div className="h-7 w-64 rounded bg-surface-container animate-pulse" />
        <div className="grid grid-cols-2 md:grid-cols-4 gap-gutter-sm md:gap-gutter-md">
          {[0, 1, 2, 3].map((idx) => (
            <div
              key={idx}
              className="aspect-square rounded-lg bg-surface-container animate-pulse"
            />
          ))}
        </div>
      </section>
    );
  }

  if (!gallery || gallery.moments.length === 0) {
    return null;
  }

  return (
    <section aria-labelledby="moments-heading" className="flex flex-col gap-gutter-lg">
      <div className="flex flex-wrap items-center justify-between gap-gutter-sm">
        <div className="flex flex-col gap-gutter-xs">
          <h2 id="moments-heading" className="font-headline text-headline-md text-on-surface">
            {gallery.heading}
          </h2>
          {gallery.subtitle ? (
            <p className="font-body text-body-md text-on-surface-variant">{gallery.subtitle}</p>
          ) : null}
        </div>
        {gallery.ctaLabel && gallery.ctaUrl ? (
          <a
            href={gallery.ctaUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-gutter-xs font-label text-label-lg text-secondary hover:text-primary transition-colors duration-state-change ease-state-change"
          >
            <span>{gallery.ctaLabel}</span>
            <ArrowOutwardIcon className="w-5 h-5" />
          </a>
        ) : null}
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-gutter-sm md:gap-gutter-md">
        {gallery.moments.map((moment) => (
          <a
            key={moment.id}
            href={moment.postUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="group relative aspect-square rounded-lg overflow-hidden bg-surface-container border border-outline-variant"
          >
            <img
              src={moment.imageUrl}
              alt={moment.imageAlt}
              className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500 ease-out"
            />
            <div className="absolute inset-0 bg-primary/60 opacity-0 group-hover:opacity-100 transition-opacity duration-state-change ease-state-change flex flex-col items-center justify-center gap-gutter-xs p-gutter-sm text-center">
              <InstagramIcon className="w-6 h-6 text-on-primary" />
              <span className="font-mono text-mono-sm text-on-primary">{moment.caption}</span>
            </div>
          </a>
        ))}
      </div>
    </section>
  );
}

