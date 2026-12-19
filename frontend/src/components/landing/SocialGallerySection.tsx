import { AnimatePresence, motion } from 'framer-motion';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type PointerEvent } from 'react';
import type { SectionLayout, SocialGalleryConfig, SocialMoment } from '../../types/landing';
import { SnapCarousel } from '../common/SnapCarousel';
import { MotionReveal } from '../motion/MotionReveal';
import { EditorialImage } from '../common/EditorialImage';
import { ArrowOutwardIcon, CloseIcon, InstagramIcon } from '../common/Icons';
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
  onOpen,
  aspectClass = 'aspect-[4/5]',
}: {
  moment: SocialMoment;
  /** Carousels show captions on touch screens, where there is no hover. */
  captionAlwaysVisible?: boolean;
  onOpen: () => void;
  aspectClass?: string;
}) {
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={`View photo: ${moment.caption || moment.imageAlt}`}
      className={`group relative block w-full ${aspectClass} rounded-2xl overflow-hidden bg-surface-container shadow-card text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary`}
    >
      <EditorialImage
        src={moment.imageUrl}
        alt={moment.imageAlt}
        className="w-full h-full"
        imgClassName="transition-transform duration-500 ease-luxe group-hover:scale-[1.045] motion-reduce:transition-none motion-reduce:group-hover:scale-100"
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
    </button>
  );
}

/**
 * CMS-managed photo gallery showcasing trail dispatches, as a swipeable carousel or an
 * editorial bento grid, with an accessible fullscreen photo viewer.
 */
export function SocialGallerySection({
  gallery,
  isLoading,
  layout = 'CAROUSEL',
}: SocialGallerySectionProps) {
  const [viewerIndex, setViewerIndex] = useState<number | null>(null);
  const swipeStartX = useRef<number | null>(null);
  const moments = gallery?.moments ?? [];
  const count = moments.length;

  const closeViewer = useCallback(() => setViewerIndex(null), []);
  const stepViewer = useCallback(
    (delta: number) => {
      setViewerIndex((prev) => (prev === null || count === 0 ? null : (prev + delta + count) % count));
    },
    [count],
  );

  const onLightboxPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    swipeStartX.current = event.clientX;
  };
  const onLightboxPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    const start = swipeStartX.current;
    swipeStartX.current = null;
    if (start === null || count < 2) return;
    const delta = event.clientX - start;
    if (Math.abs(delta) >= 40) stepViewer(delta < 0 ? 1 : -1);
  };

  useEffect(() => {
    if (viewerIndex === null) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeViewer();
      else if (event.key === 'ArrowRight') stepViewer(1);
      else if (event.key === 'ArrowLeft') stepViewer(-1);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [viewerIndex, closeViewer, stepViewer]);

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

  if (!gallery || count === 0) {
    return null;
  }

  const activeMoment = viewerIndex !== null ? moments[viewerIndex] : null;
  const isEditorialBento = layout === 'GRID' && count >= 4;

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
          {moments.map((moment, index) => (
            <MomentTile
              key={moment.id}
              moment={moment}
              captionAlwaysVisible
              onOpen={() => setViewerIndex(index)}
            />
          ))}
        </SnapCarousel>
      ) : (
        <ul data-testid="gallery-grid" className="grid grid-cols-2 md:grid-cols-4 gap-gutter-sm md:gap-gutter-md">
          {moments.map((moment, index) => {
            const isHeroTile = isEditorialBento && index === 0;
            return (
              <MotionReveal
                as="li"
                key={moment.id}
                index={index}
                className={isHeroTile ? 'col-span-2 md:row-span-2' : ''}
              >
                <MomentTile
                  moment={moment}
                  aspectClass={isHeroTile ? 'aspect-[4/3] md:h-full md:aspect-auto' : 'aspect-[4/5]'}
                  onOpen={() => setViewerIndex(index)}
                />
              </MotionReveal>
            );
          })}
        </ul>
      )}

      <AnimatePresence>
        {activeMoment && viewerIndex !== null && (
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-label={activeMoment.caption || activeMoment.imageAlt}
            data-testid="social-gallery-lightbox"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={closeViewer}
            className="fixed inset-0 z-[70] flex flex-col justify-between bg-[#0B1F17] p-page-margin sm:p-gutter-xl text-white"
          >
            <div className="flex items-center justify-between gap-gutter-md" onClick={(e) => e.stopPropagation()}>
              <span className="font-mono text-mono-sm tabular-nums text-white/85">
                {String(viewerIndex + 1).padStart(2, '0')} / {String(count).padStart(2, '0')}
              </span>
              <button
                type="button"
                aria-label="Close photo viewer"
                onClick={closeViewer}
                className="inline-flex h-11 w-11 items-center justify-center rounded-full border border-white/25 bg-white/10 text-white hover:bg-white/20"
              >
                <CloseIcon className="h-5 w-5" />
              </button>
            </div>

            <div
              className="relative flex-1 flex items-center justify-center min-h-0 my-gutter-md touch-pan-y select-none"
              onClick={(e) => e.stopPropagation()}
              onPointerDown={onLightboxPointerDown}
              onPointerUp={onLightboxPointerUp}
              onPointerCancel={() => {
                swipeStartX.current = null;
              }}
            >
              {count > 1 && (
                <button
                  type="button"
                  aria-label="Previous photo"
                  onClick={() => stepViewer(-1)}
                  className="absolute left-0 sm:left-4 z-10 inline-flex h-11 w-11 items-center justify-center rounded-full border border-white/25 bg-scrim/60 text-white hover:bg-white/20"
                >
                  <ChevronLeft className="h-6 w-6" aria-hidden="true" />
                </button>
              )}
              <img
                src={activeMoment.imageUrl}
                alt={activeMoment.imageAlt}
                className="max-h-full max-w-full rounded-xl object-contain"
              />
              {count > 1 && (
                <button
                  type="button"
                  aria-label="Next photo"
                  onClick={() => stepViewer(1)}
                  className="absolute right-0 sm:right-4 z-10 inline-flex h-11 w-11 items-center justify-center rounded-full border border-white/25 bg-scrim/60 text-white hover:bg-white/20"
                >
                  <ChevronRight className="h-6 w-6" aria-hidden="true" />
                </button>
              )}
            </div>

            <div
              className="flex flex-wrap items-center justify-between gap-gutter-md max-w-4xl w-full mx-auto"
              onClick={(e) => e.stopPropagation()}
            >
              <p className="font-body text-body-md text-white/90">
                {activeMoment.caption || activeMoment.imageAlt}
              </p>
              {activeMoment.postUrl && (
                <a
                  href={activeMoment.postUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-gutter-xs min-h-[44px] px-gutter-md rounded-full border border-white/30 bg-white/10 font-label text-label-sm text-white hover:bg-white/20"
                >
                  <InstagramIcon className="h-4 w-4" />
                  <span>Open post</span>
                  <ArrowOutwardIcon className="h-4 w-4" />
                </a>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  );
}

