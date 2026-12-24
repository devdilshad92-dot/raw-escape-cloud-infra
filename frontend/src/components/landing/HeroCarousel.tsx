import { motion, useReducedMotion } from 'framer-motion';
import { ChevronLeft, ChevronRight, Pause, Play } from 'lucide-react';
import { SummitTrailHeroAccent } from '../SummitTrailHeroAccent';
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from 'react';
import { useMotionPreset } from '../../hooks/useMotionPreset';
import { responsiveSrcSet } from '../../utils/responsiveImage';
import type { HeroSlide } from '../../types/landing';

interface HeroCarouselProps {
  slides: HeroSlide[];
  /** Milliseconds per slide from the CMS; 0 = no autoplay. */
  autoplayMs: number;
}

const SWIPE_THRESHOLD_PX = 40;
const FADE_MS = { CINEMATIC: 900, SUBTLE: 500, NONE: 0 } as const;

function isExternal(href: string): boolean {
  return /^https?:\/\//i.test(href);
}

/**
 * Full-bleed editorial hero slider: crossfading slides, Ken Burns drift (cinematic preset),
 * arrows, progress dots, swipe, arrow keys, and pause on hover/focus. Autoplay is off with
 * reduced motion, and a visible pause button is always offered while it runs (WCAG 2.2.2).
 */
export function HeroCarousel({ slides, autoplayMs }: HeroCarouselProps) {
  const preset = useMotionPreset();
  const prefersReducedMotion = useReducedMotion() ?? false;
  const reduceMotion = prefersReducedMotion || preset === 'NONE';
  const [active, setActive] = useState(0);
  const [isHovered, setIsHovered] = useState(false);
  const [hasFocus, setHasFocus] = useState(false);
  const [isPausedByUser, setIsPausedByUser] = useState(false);
  const [isTabHidden, setIsTabHidden] = useState(
    () => typeof document !== 'undefined' && document.visibilityState === 'hidden',
  );
  const [isOffscreen, setIsOffscreen] = useState(false);
  const carouselRef = useRef<HTMLElement | null>(null);
  const pointerStartX = useRef<number | null>(null);

  const count = slides.length;
  const connection = (navigator as Navigator & {
    connection?: { saveData?: boolean; effectiveType?: string };
  }).connection;
  const lowData = connection?.saveData || ['slow-2g', '2g'].includes(connection?.effectiveType ?? '');
  const [ready, setReady] = useState<string | null>(null);
  const [outgoing, setOutgoing] = useState<number | null>(null);
  const canAutoplay = !lowData && count > 1 && autoplayMs > 0 && preset !== 'NONE';
  const isRunning =
    canAutoplay && !isPausedByUser && !isHovered && !hasFocus && !isTabHidden && !isOffscreen;

  // Pause autoplay when the browser tab is hidden.
  useEffect(() => {
    if (typeof document === 'undefined') return undefined;
    const handleVisibility = () => setIsTabHidden(document.visibilityState === 'hidden');
    document.addEventListener('visibilitychange', handleVisibility);
    return () => document.removeEventListener('visibilitychange', handleVisibility);
  }, []);

  // Pause autoplay when the hero scrolls outside the viewport.
  useEffect(() => {
    const node = carouselRef.current;
    if (!node || typeof IntersectionObserver === 'undefined') return undefined;
    const observer = new IntersectionObserver(
      (entries) => {
        setIsOffscreen(!entries.some((entry) => entry.isIntersecting));
      },
      { threshold: 0.1 },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const goTo = useCallback((index: number) => {
    setOutgoing(active);
    setActive(((index % count) + count) % count);
  }, [active, count]);
  const next = useCallback(() => goTo(active + 1), [active, goTo]);
  const previous = useCallback(() => goTo(active - 1), [active, goTo]);

  // Keep the index valid if the CMS list shrinks.
  useEffect(() => {
    if (active >= count) setActive(0);
  }, [active, count]);

  if (count === 0) return null;

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (count < 2) return;
    if (event.key === 'ArrowRight') {
      event.preventDefault();
      next();
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault();
      previous();
    }
  };

  const onPointerDown = (event: PointerEvent<HTMLElement>) => {
    pointerStartX.current = event.clientX;
  };
  const onPointerUp = (event: PointerEvent<HTMLElement>) => {
    const start = pointerStartX.current;
    pointerStartX.current = null;
    if (start === null || count < 2) return;
    const delta = event.clientX - start;
    if (Math.abs(delta) >= SWIPE_THRESHOLD_PX) {
      if (delta < 0) next();
      else previous();
    }
  };

  const fadeMs = FADE_MS[preset];

  return (
    <section
      ref={carouselRef}
      aria-roledescription="carousel"
      aria-label="Featured expeditions"
      data-testid="hero-carousel"
      onKeyDown={onKeyDown}
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
      onFocus={() => setHasFocus(true)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setHasFocus(false);
      }}
      onPointerDown={onPointerDown}
      onPointerUp={onPointerUp}
      onPointerCancel={() => {
        pointerStartX.current = null;
      }}
      className="relative -mx-page-margin md:mx-0 overflow-hidden md:rounded-2xl bg-scrim min-h-[72svh] sm:min-h-[420px] sm:aspect-[16/10] md:aspect-[21/9] md:min-h-[480px] touch-pan-y select-none shadow-card"
    >
      <div aria-live={isRunning ? 'off' : 'polite'} className="absolute inset-0">
        {slides.map((slide, index) => {
          const isActive = index === active;
          const preloadNext = canAutoplay && !isTabHidden && !isOffscreen &&
            ready === slides[active]?.imageUrl && index === (active + 1) % count;
          const Heading = isActive ? 'h1' : 'p';
          return (
            <motion.div
              key={slide.id}
              role="group"
              aria-roledescription="slide"
              aria-label={`${index + 1} of ${count}`}
              aria-hidden={!isActive}
              inert={!isActive}
              data-testid={`hero-slide-${index}`}
              data-active={isActive}
              initial={false}
              animate={{ opacity: isActive ? 1 : 0 }}
              transition={{ duration: reduceMotion ? 0 : fadeMs / 1000, ease: [0.22, 1, 0.36, 1] }}
              className={`absolute inset-0 ${isActive ? 'z-10' : 'z-0 pointer-events-none'}`}
            >
              <motion.img
                // Re-keying restarts the subtle Ken Burns settle on initial mount & slide switch.
                key={isActive ? `${slide.id}-on` : `${slide.id}-off`}
                sizes="(min-width: 768px) 1152px, 100vw"
                srcSet={isActive || index === outgoing || preloadNext ? responsiveSrcSet(slide.imageUrl) : undefined}
                src={isActive || index === outgoing || preloadNext ? slide.imageUrl : undefined}
                onLoad={isActive ? () => setReady(slide.imageUrl) : undefined}
                decoding="async"
                alt={slide.imageAlt}
                draggable={false}
                loading={isActive ? 'eager' : 'lazy'}
                fetchPriority={isActive ? 'high' : 'low'}
                initial={reduceMotion || !isActive ? false : { scale: 1.07 }}
                animate={{ scale: isActive ? 1 : 1.04 }}
                transition={{
                  duration: reduceMotion ? 0 : 1.4,
                  ease: [0.22, 1, 0.36, 1],
                }}
                className="absolute inset-0 h-full w-full object-cover will-change-transform"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-scrim/90 via-scrim/40 to-transparent" />
              <div className="absolute inset-0 bg-gradient-to-r from-primary/55 via-transparent to-transparent" />
              <div
                key={isActive ? `${slide.id}-copy-on` : `${slide.id}-copy-off`}
                className="absolute inset-x-0 bottom-0 px-page-margin pb-28 sm:px-20 sm:pb-32 md:px-20 lg:px-24 md:pb-36 flex flex-col gap-3 sm:gap-gutter-md max-w-4xl"
              >
                {slide.badgeText && (
                  <motion.span
                    initial={reduceMotion || !isActive ? false : { opacity: 0, y: 18 }}
                    animate={isActive ? { opacity: 1, y: 0 } : { opacity: 0, y: 8 }}
                    transition={{ duration: reduceMotion ? 0 : 0.55, delay: reduceMotion ? 0 : 0.08, ease: [0.22, 1, 0.36, 1] }}
                    className="self-start inline-flex items-center rounded-full border border-white/25 bg-white/15 backdrop-blur-md px-gutter-md py-1 font-label text-label-sm uppercase tracking-[0.14em] text-white"
                  >
                    {slide.badgeText}
                  </motion.span>
                )}
                <motion.div
                  initial={reduceMotion || !isActive ? false : { opacity: 0, y: 18 }}
                  animate={isActive ? { opacity: 1, y: 0 } : { opacity: 0, y: 8 }}
                  transition={{ duration: reduceMotion ? 0 : 0.65, delay: reduceMotion ? 0 : 0.16, ease: [0.22, 1, 0.36, 1] }}
                >
                  <Heading className="font-display text-display-lg-mobile md:text-display-xl text-white tracking-tight text-balance drop-shadow-sm">
                    {slide.headline}
                  </Heading>
                </motion.div>
                {slide.subheadline && (
                  <motion.p
                    initial={reduceMotion || !isActive ? false : { opacity: 0, y: 18 }}
                    animate={isActive ? { opacity: 1, y: 0 } : { opacity: 0, y: 8 }}
                    transition={{ duration: reduceMotion ? 0 : 0.65, delay: reduceMotion ? 0 : 0.24, ease: [0.22, 1, 0.36, 1] }}
                    className="font-body text-body-lg text-white/90 text-pretty max-w-xl"
                  >
                    {slide.subheadline}
                  </motion.p>
                )}
                {(slide.primaryCtaLabel || slide.secondaryCtaLabel) && (
                  <motion.div
                    initial={reduceMotion || !isActive ? false : { opacity: 0, y: 18 }}
                    animate={isActive ? { opacity: 1, y: 0 } : { opacity: 0, y: 8 }}
                    transition={{ duration: reduceMotion ? 0 : 0.65, delay: reduceMotion ? 0 : 0.32, ease: [0.22, 1, 0.36, 1] }}
                    className="flex flex-col sm:flex-row gap-gutter-sm pt-gutter-xs"
                  >
                    {slide.primaryCtaLabel && slide.primaryCtaHref && (
                      <a
                        href={slide.primaryCtaHref}
                        {...(isExternal(slide.primaryCtaHref)
                          ? { target: '_blank', rel: 'noopener noreferrer' }
                          : {})}
                        className="inline-flex items-center justify-center min-h-[48px] px-gutter-xl rounded-full bg-accent text-on-accent font-label text-label-lg shadow-glass hover:bg-white transition-colors duration-state-change"
                      >
                        {slide.primaryCtaLabel}
                      </a>
                    )}
                    {slide.secondaryCtaLabel && slide.secondaryCtaHref && (
                      <a
                        href={slide.secondaryCtaHref}
                        {...(isExternal(slide.secondaryCtaHref)
                          ? { target: '_blank', rel: 'noopener noreferrer' }
                          : {})}
                        className="inline-flex items-center justify-center min-h-[48px] px-gutter-xl rounded-full border border-white/40 bg-white/10 backdrop-blur-md text-white font-label text-label-lg hover:bg-white/20 transition-colors duration-state-change"
                      >
                        {slide.secondaryCtaLabel}
                      </a>
                    )}
                  </motion.div>
                )}
              </div>
            </motion.div>
          );
        })}
      </div>

      {/* Integrated bottom-horizon mountain ridge & climbing hiker silhouette */}
      <div className="absolute inset-x-0 bottom-0 z-[15] pointer-events-none">
        <SummitTrailHeroAccent variant="hero-horizon" />
      </div>

      {count > 1 && (
        <>
          <button
            type="button"
            onClick={previous}
            aria-label="Previous slide"
            className="hidden sm:inline-flex absolute left-gutter-lg top-1/2 -translate-y-1/2 z-20 h-12 w-12 items-center justify-center rounded-full border border-white/30 bg-white/15 text-white backdrop-blur-md hover:bg-white/30 transition-colors"
          >
            <ChevronLeft className="h-6 w-6" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={next}
            aria-label="Next slide"
            className="hidden sm:inline-flex absolute right-gutter-lg top-1/2 -translate-y-1/2 z-20 h-12 w-12 items-center justify-center rounded-full border border-white/30 bg-white/15 text-white backdrop-blur-md hover:bg-white/30 transition-colors"
          >
            <ChevronRight className="h-6 w-6" aria-hidden="true" />
          </button>

          <div className="absolute inset-x-0 bottom-3 sm:bottom-gutter-lg z-20 flex items-center justify-center gap-gutter-xs sm:gap-gutter-sm px-page-margin md:justify-end md:px-section">
            <span
              aria-hidden="true"
              className="font-mono text-mono-sm text-white/90 tabular-nums mr-1 drop-shadow-sm"
            >
              {String(active + 1).padStart(2, '0')} / {String(count).padStart(2, '0')}
            </span>
            {canAutoplay && (
              <button
                type="button"
                onClick={() => setIsPausedByUser((paused) => !paused)}
                aria-label={isPausedByUser ? 'Play slideshow' : 'Pause slideshow'}
                className="inline-flex h-11 w-11 items-center justify-center rounded-full text-white hover:bg-white/15"
              >
                {isPausedByUser ? (
                  <Play className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <Pause className="h-4 w-4" aria-hidden="true" />
                )}
              </button>
            )}
            {slides.map((slide, index) => {
              const isActive = index === active;
              return (
                <button
                  key={slide.id}
                  type="button"
                  onClick={() => goTo(index)}
                  aria-label={`Go to slide ${index + 1}`}
                  aria-current={isActive ? 'true' : undefined}
                  className="group inline-flex h-11 items-center"
                >
                  <span
                    className={`relative block h-1.5 overflow-hidden rounded-full bg-white/35 transition-[width] duration-surface-enter ${
                      isActive ? 'w-12' : 'w-6 group-hover:bg-white/60'
                    }`}
                  >
                    {isActive && (
                      <span
                        key={`${slide.id}-${active}`}
                        data-testid="hero-progress"
                        onAnimationEnd={canAutoplay ? next : undefined}
                        style={
                          canAutoplay
                            ? {
                                animationDuration: `${autoplayMs}ms`,
                                animationPlayState: isRunning ? 'running' : 'paused',
                              }
                            : undefined
                        }
                        className={`absolute inset-0 origin-left rounded-full bg-white ${
                          canAutoplay ? 'animate-hero-progress' : ''
                        }`}
                      />
                    )}
                  </span>
                </button>
              );
            })}
          </div>
        </>
      )}
    </section>
  );
}
