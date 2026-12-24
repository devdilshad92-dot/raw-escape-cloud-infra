import { responsiveSrcSet } from '../../utils/responsiveImage';
import { AnimatePresence, motion, useScroll, useTransform } from 'framer-motion';
import { ChevronLeft, ChevronRight, Expand, X, ZoomIn, ZoomOut } from 'lucide-react';
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from 'react';
import { useEscapeKey } from '../../hooks/useEscapeKey';
import { LG_UP, useMediaQuery } from '../../hooks/useMediaQuery';
import { useMotionPreset } from '../../hooks/useMotionPreset';
import { useJourneyReducedMotion } from '../../styles/journeyMotion';
import type { GalleryImage } from '../../types/landing';

interface TrekGalleryProps {
  photos: GalleryImage[];
  tripTitle: string;
}

const SWIPE_THRESHOLD_PX = 40;
const TAP_MOVE_LIMIT_PX = 10;
const DOUBLE_TAP_MS = 300;
const GRID_PHOTOS = 5;

/** Left/right swipe handlers for a pointer surface. */
function useSwipe(onPrevious: () => void, onNext: () => void) {
  const startX = useRef<number | null>(null);
  return {
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      startX.current = event.clientX;
    },
    onPointerUp: (event: PointerEvent<HTMLElement>) => {
      const start = startX.current;
      startX.current = null;
      if (start === null) return;
      const delta = event.clientX - start;
      if (Math.abs(delta) < SWIPE_THRESHOLD_PX) return;
      if (delta < 0) onNext();
      else onPrevious();
    },
    onPointerCancel: () => {
      startX.current = null;
    },
  };
}

function ArrowButton({
  direction,
  onClick,
  label,
  variant,
}: {
  direction: 'previous' | 'next';
  onClick: () => void;
  label: string;
  variant: 'inline' | 'lightbox';
}) {
  const Icon = direction === 'previous' ? ChevronLeft : ChevronRight;
  const side = direction === 'previous' ? 'left-gutter-md' : 'right-gutter-md';
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      className={`absolute ${side} top-1/2 -translate-y-1/2 z-10 inline-flex items-center justify-center rounded-full border border-white/30 bg-scrim/40 text-white backdrop-blur-md hover:bg-scrim/60 transition-colors ${
        variant === 'lightbox' ? 'h-12 w-12' : 'h-11 w-11'
      }`}
    >
      <Icon className="h-6 w-6" aria-hidden="true" />
    </button>
  );
}

/**
 * Trek photo gallery. Phones and small galleries get a swipeable main photo with arrows, a
 * "1 / 6" counter and thumbnails; wide screens with enough photos get a five-photo grid.
 * Both open a fullscreen viewer with thumbnails and double-tap zoom.
 */
export function TrekGallery({ photos, tripTitle }: TrekGalleryProps) {
  const preset = useMotionPreset();
  const prefersReducedMotion = useJourneyReducedMotion();
  const gallerySectionRef = useRef<HTMLElement | null>(null);
  const { scrollYProgress } = useScroll({
    target: gallerySectionRef,
    offset: ['start end', 'end start'],
  });
  const parallaxY = useTransform(scrollYProgress, [0, 1], [-14, 14]);
  const enableParallax = preset !== 'NONE' && !prefersReducedMotion;
  const [index, setIndex] = useState(0);
  const [isLightboxOpen, setIsLightboxOpen] = useState(false);
  const thumbsRef = useRef<HTMLDivElement | null>(null);
  const lightboxThumbsRef = useRef<HTMLDivElement | null>(null);
  // The control that opened the viewer gets focus back when it closes.
  const openerRef = useRef<HTMLElement | null>(null);
  const expandButtonRef = useRef<HTMLButtonElement | null>(null);
  const lastTap = useRef<{ time: number; x: number } | null>(null);
  const [zoomOrigin, setZoomOrigin] = useState<string | null>(null);
  const isZoomed = zoomOrigin !== null;
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);
  const dialogRef = useRef<HTMLDivElement | null>(null);

  const count = photos.length;
  const showGrid = useMediaQuery(LG_UP) && count >= GRID_PHOTOS;
  const goTo = useCallback(
    (next: number) => {
      setIndex(count > 0 ? ((next % count) + count) % count : 0);
      setZoomOrigin(null);
    },
    [count],
  );
  const previous = useCallback(() => goTo(index - 1), [goTo, index]);
  const next = useCallback(() => goTo(index + 1), [goTo, index]);
  const closeLightbox = useCallback(() => {
    setIsLightboxOpen(false);
    setZoomOrigin(null);
    window.setTimeout(() => (openerRef.current ?? expandButtonRef.current)?.focus(), 0);
  }, []);
  const openLightbox = (opener: HTMLElement | null, photoIndex = index) => {
    openerRef.current = opener;
    goTo(photoIndex);
    setIsLightboxOpen(true);
  };
  useEscapeKey(isLightboxOpen, closeLightbox);

  const inlineSwipe = useSwipe(previous, next);
  const lightboxSwipe = useSwipe(previous, next);

  // New photo list (another trip): start from the first photo.
  useEffect(() => {
    setIndex(0);
  }, [photos]);

  // Keep the selected thumbnail visible in each strip.
  useEffect(() => {
    for (const strip of [thumbsRef.current, lightboxThumbsRef.current]) {
      const thumb = strip?.children[index] as HTMLElement | undefined;
      if (strip && thumb && typeof strip.scrollTo === 'function') {
        strip.scrollTo({
          left: thumb.offsetLeft - strip.clientWidth / 2 + thumb.offsetWidth / 2,
          behavior: preset === 'NONE' ? 'auto' : 'smooth',
        });
      }
    }
  }, [index, preset, isLightboxOpen]);

  // Lightbox: lock page scroll and move focus inside.
  useEffect(() => {
    if (!isLightboxOpen) return undefined;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    closeButtonRef.current?.focus();
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, [isLightboxOpen]);

  if (count === 0) return null;
  const photo = photos[Math.min(index, count - 1)];

  const onArrowKeys = (event: KeyboardEvent<HTMLElement>) => {
    if (count < 2) return;
    if (event.key === 'ArrowLeft') {
      event.preventDefault();
      previous();
    } else if (event.key === 'ArrowRight') {
      event.preventDefault();
      next();
    }
  };

  // Keep Tab inside the open lightbox.
  const onDialogKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    onArrowKeys(event);
    if (event.key !== 'Tab' || !dialogRef.current) return;
    const focusable = Array.from(
      dialogRef.current.querySelectorAll<HTMLElement>('button:not([disabled])'),
    );
    if (focusable.length === 0) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };

  const fade =
    preset === 'NONE'
      ? { initial: false as const, animate: { opacity: 1 }, transition: { duration: 0 } }
      : {
          initial: { opacity: 0.4 },
          animate: { opacity: 1 },
          transition: { duration: preset === 'CINEMATIC' ? 0.45 : 0.25 },
        };

  // Two quick taps (or a double click) zoom in on that spot; two more zoom out.
  const onPhotoPointerDown = (event: PointerEvent<HTMLElement>) => {
    const previousTap = lastTap.current;
    const isSecondTap =
      previousTap !== null &&
      event.timeStamp - previousTap.time < DOUBLE_TAP_MS &&
      Math.abs(event.clientX - previousTap.x) < TAP_MOVE_LIMIT_PX * 2;
    lastTap.current = isSecondTap ? null : { time: event.timeStamp, x: event.clientX };
    if (!isSecondTap) return;
    const box = event.currentTarget.getBoundingClientRect();
    const percent = (value: number, size: number) => (size > 0 ? (value / size) * 100 : 50);
    setZoomOrigin((current) =>
      current !== null
        ? null
        : `${percent(event.clientX - box.left, box.width)}% ${percent(event.clientY - box.top, box.height)}%`,
    );
  };

  const thumbnailStrip = (variant: 'inline' | 'lightbox') => (
    <div
      ref={variant === 'inline' ? thumbsRef : lightboxThumbsRef}
      className={`scrollbar-none flex gap-gutter-sm overflow-x-auto snap-x ${
        variant === 'inline' ? 'pb-1' : 'shrink-0 px-page-margin pb-gutter-lg pt-1'
      }`}
    >
      {photos.map((thumb, thumbIndex) => {
        const isSelected = thumbIndex === index;
        return (
          <button
            key={`${thumb.url}-${thumbIndex}`}
            type="button"
            aria-pressed={isSelected}
            aria-label={
              variant === 'inline'
                ? `View gallery image ${thumbIndex + 1}: ${thumb.alt}`
                : `Show photo ${thumbIndex + 1}: ${thumb.alt}`
            }
            onClick={() => goTo(thumbIndex)}
            className={`snap-start w-24 h-16 shrink-0 rounded-lg overflow-hidden transition-[opacity,box-shadow] ${
              variant === 'lightbox' && thumbIndex === 0 ? 'ml-auto' : ''
            } ${variant === 'lightbox' && thumbIndex === count - 1 ? 'mr-auto' : ''} ${
              isSelected
                ? variant === 'inline'
                  ? 'ring-2 ring-primary ring-offset-2 ring-offset-surface'
                  : 'ring-2 ring-inset ring-white'
                : 'opacity-70 hover:opacity-100'
            }`}
          >
            <img
              sizes="160px"
              srcSet={responsiveSrcSet(thumb.url)}
              src={thumb.url}
              alt=""
              loading="lazy"
              decoding="async"
              className="w-full h-full object-cover"
              draggable={false}
            />
          </button>
        );
      })}
    </div>
  );

  const grid = (
    <div
      data-testid="gallery-grid"
      className="grid aspect-[21/9] w-full grid-cols-4 grid-rows-2 gap-gutter-sm overflow-hidden rounded-2xl"
    >
      {photos.slice(0, GRID_PHOTOS).map((item, itemIndex) => {
        const isLast = itemIndex === GRID_PHOTOS - 1;
        return (
          <button
            key={`${item.url}-${itemIndex}`}
            type="button"
            aria-label={
              isLast ? `View all ${count} photos` : `Open photo ${itemIndex + 1}: ${item.alt}`
            }
            onClick={(event) => openLightbox(event.currentTarget, itemIndex)}
            className={`group relative min-h-0 overflow-hidden bg-surface-container focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-white ${
              itemIndex === 0 ? 'col-span-2 row-span-2' : ''
            }`}
          >
            <img
              sizes="(min-width: 1024px) 720px, 100vw"
              srcSet={responsiveSrcSet(item.url)}
              src={item.url}
              alt=""
              fetchPriority={itemIndex === 0 ? 'high' : 'auto'}
              loading={itemIndex === 0 ? 'eager' : 'lazy'}
              decoding="async"
              draggable={false}
              className="h-full w-full object-cover"
            />
            {isLast && (
              <span className="absolute bottom-gutter-md right-gutter-md rounded-md bg-surface px-gutter-md py-gutter-sm font-label text-label-lg text-on-surface shadow-card">
                View all {count} photos
              </span>
            )}
          </button>
        );
      })}
    </div>
  );

  const counter = (
    <span className="rounded-full bg-scrim/60 backdrop-blur-md px-gutter-md py-1 font-mono text-mono-sm text-white tabular-nums">
      <span className="sr-only">Photo </span>
      {index + 1} / {count}
    </span>
  );

  return (
    <section
      ref={gallerySectionRef}
      aria-label="Trek photo gallery"
      aria-roledescription="carousel"
      data-testid="trek-gallery"
      onKeyDown={showGrid ? undefined : onArrowKeys}
      className="flex flex-col gap-gutter-sm"
    >
      {showGrid ? (
        grid
      ) : (
        <>
      <div
        {...inlineSwipe}
        className="relative aspect-[16/10] md:aspect-[16/9] w-full rounded-2xl overflow-hidden bg-surface-container shadow-card touch-pan-y select-none"
      >
        <motion.img
          key={photo.url}
          {...fade}
          style={enableParallax ? { y: parallaxY, scale: 1.04 } : undefined}
          src={photo.url}
          alt={photo.alt}
          fetchPriority={index === 0 ? 'high' : 'auto'}
          decoding="async"
          draggable={false}
          onClick={() => openLightbox(expandButtonRef.current)}
          className="w-full h-full object-cover cursor-zoom-in"
        />
        <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-scrim/50 via-transparent to-transparent" />
        {count > 1 && (
          <>
            <ArrowButton direction="previous" onClick={previous} label="Previous photo" variant="inline" />
            <ArrowButton direction="next" onClick={next} label="Next photo" variant="inline" />
          </>
        )}
        <div className="absolute inset-x-gutter-md bottom-gutter-md flex items-end justify-between gap-gutter-sm">
          <div className="flex flex-col items-start gap-gutter-xs min-w-0">
            {count > 1 && <span data-testid="gallery-counter">{counter}</span>}
            {photo.caption && (
              <p className="max-w-full truncate rounded-lg bg-scrim/60 backdrop-blur-md px-gutter-md py-gutter-xs font-body text-body-sm text-white">
                {photo.caption}
              </p>
            )}
          </div>
          <button
            ref={expandButtonRef}
            type="button"
            onClick={(event) => openLightbox(event.currentTarget)}
            aria-label="Open fullscreen photo viewer"
            className="shrink-0 inline-flex h-11 w-11 items-center justify-center rounded-full border border-white/30 bg-scrim/40 text-white backdrop-blur-md hover:bg-scrim/60 transition-colors"
          >
            <Expand className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>
      </div>
          {count > 1 && thumbnailStrip('inline')}
        </>
      )}

      <AnimatePresence>
        {isLightboxOpen && (
          <motion.div
            ref={dialogRef}
            role="dialog"
            aria-modal="true"
            aria-label={`${tripTitle} photos`}
            data-testid="gallery-lightbox"
            onKeyDown={onDialogKeyDown}
            initial={preset === 'NONE' ? false : { opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={preset === 'NONE' ? undefined : { opacity: 0 }}
            transition={{ duration: preset === 'NONE' ? 0 : 0.25 }}
            className="fixed inset-0 z-[60] flex flex-col bg-scrim/95 backdrop-blur-sm"
          >
            <div className="flex items-center justify-between gap-gutter-md px-page-margin py-gutter-md md:px-gutter-xl">
              {counter}
              <button
                type="button"
                aria-pressed={isZoomed}
                aria-label="Zoom photo"
                onClick={() => setZoomOrigin(isZoomed ? null : '50% 50%')}
                className="ml-auto inline-flex h-11 w-11 items-center justify-center rounded-full border border-white/30 bg-white/10 text-white hover:bg-white/20 transition-colors"
              >
                {isZoomed ? (
                  <ZoomOut className="h-5 w-5" aria-hidden="true" />
                ) : (
                  <ZoomIn className="h-5 w-5" aria-hidden="true" />
                )}
              </button>
              <button
                ref={closeButtonRef}
                type="button"
                onClick={closeLightbox}
                aria-label="Close photo viewer"
                className="inline-flex h-11 w-11 items-center justify-center rounded-full border border-white/30 bg-white/10 text-white hover:bg-white/20 transition-colors"
              >
                <X className="h-6 w-6" aria-hidden="true" />
              </button>
            </div>
            <div
              {...(isZoomed ? {} : lightboxSwipe)}
              className="relative flex-1 overflow-hidden min-h-0 flex items-center justify-center px-page-margin pb-gutter-lg md:px-20 touch-pan-y select-none"
            >
              <motion.img
                key={`lightbox-${photo.url}`}
                initial={preset === 'NONE' ? false : { opacity: 0, scale: 0.98 }}
                animate={{ opacity: 1, scale: isZoomed ? 2 : 1 }}
                transition={{ duration: preset === 'NONE' ? 0 : 0.3 }}
                style={{ transformOrigin: zoomOrigin ?? '50% 50%' }}
                onPointerDown={onPhotoPointerDown}
                src={photo.url}
                alt={photo.alt}
                draggable={false}
                className="touch-manipulation max-h-full max-w-full rounded-xl object-contain"
              />
              {count > 1 && (
                <>
                  <ArrowButton direction="previous" onClick={previous} label="Previous photo" variant="lightbox" />
                  <ArrowButton direction="next" onClick={next} label="Next photo" variant="lightbox" />
                </>
              )}
            </div>
            {photo.caption && (
              <p className="px-page-margin pb-gutter-md text-center font-body text-body-md text-white/90">
                {photo.caption}
              </p>
            )}
            {count > 1 && thumbnailStrip('lightbox')}
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  );
}
