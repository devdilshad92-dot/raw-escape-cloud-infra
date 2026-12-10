import type { SectionLayout, SocialGalleryConfig, SocialMoment } from '../../types/landing';
import { SnapCarousel } from '../common/SnapCarousel';
import { MotionReveal } from '../motion/MotionReveal';
import { ArrowOutwardIcon, InstagramIcon } from '../common/Icons';
import { EditorialHeading } from '../common/EditorialHeading';

interface SocialGallerySectionProps {
  gallery: SocialGalleryConfig | null;
  isLoading: boolean;
  /** CMS layout: swipeable carousel (default) or grid. */
  layout?: SectionLayout;
}

function MomentTile({
  moment,
  captionAlwaysVisible = false,
}: {
  moment: SocialMoment;
  /** Carousels show captions on touch screens, where there is no hover. */
  captionAlwaysVisible?: boolean;
}) {
  return (
    <a
      href={moment.postUrl}
      target="_blank"
      rel="noopener noreferrer"
      className="group relative block aspect-[4/5] rounded-2xl overflow-hidden bg-surface-container shadow-card"
    >
      <img
        src={moment.imageUrl}
        alt={moment.imageAlt}
        loading="lazy"
        draggable={false}
        className="w-full h-full object-cover transition-transform duration-1000 ease-luxe group-hover:scale-[1.04] motion-reduce:transition-none motion-reduce:group-hover:scale-100"
      />
      <div
        className={`absolute inset-0 flex flex-col justify-end gap-gutter-xs p-gutter-md bg-gradient-to-t from-scrim/80 via-scrim/20 to-transparent transition-opacity duration-surface-enter ${
          captionAlwaysVisible ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100'
        }`}
      >
        <InstagramIcon className="w-5 h-5 text-white" />
        {moment.caption && (
          <span className="font-body text-body-sm text-white line-clamp-2">{moment.caption}</span>
        )}
      </div>
    </a>
  );
}

/**
 * CMS-managed photo gallery showcasing trail dispatches, as a swipeable carousel or a grid.
 */
export function SocialGallerySection({
  gallery,
  isLoading,
  layout = 'CAROUSEL',
}: SocialGallerySectionProps) {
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
          <EditorialHeading id="moments-heading" eyebrow="From the trail" text={gallery.heading} />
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

      {layout === 'CAROUSEL' ? (
        <SnapCarousel
          label="Trail photos"
          testId="gallery-carousel"
          itemClassName="basis-[84vw] sm:basis-[calc(40%-10px)] lg:basis-[calc(25%-12px)]"
        >
          {gallery.moments.map((moment) => (
            <MomentTile key={moment.id} moment={moment} captionAlwaysVisible />
          ))}
        </SnapCarousel>
      ) : (
        <ul data-testid="gallery-grid" className="grid grid-cols-2 md:grid-cols-4 gap-gutter-sm md:gap-gutter-md">
          {gallery.moments.map((moment, index) => (
            <MotionReveal as="li" key={moment.id} index={index}>
              <MomentTile moment={moment} />
            </MotionReveal>
          ))}
        </ul>
      )}
    </section>
  );
}

