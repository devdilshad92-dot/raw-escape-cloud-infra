import { ChevronLeft, ChevronRight } from 'lucide-react';
import {
  Children,
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent,
  type ReactNode,
} from 'react';
import { useMotionPreset } from '../../hooks/useMotionPreset';

interface SnapCarouselProps {
  /** Accessible name, e.g. "Traveller stories". */
  label: string;
  /** One child per slide. */
  children: ReactNode;
  /** Width of each slide; defaults to ~1 per phone, 2 per tablet, 3 per desktop. */
  itemClassName?: string;
  testId?: string;
}

const MAX_DOTS = 12;
const DRAG_THRESHOLD_PX = 6;

/**
 * Snap-scrolling carousel for phones and desktops: native touch swipe, mouse drag,
 * prev/next buttons and dot indicators that follow the scroll position.
 */
export function SnapCarousel({
  label,
  children,
  // Phones peek the next card (84vw, centred snap); wider screens show 2–3 per view.
  itemClassName = 'basis-[84vw] sm:basis-[calc(50%-8px)] lg:basis-[calc(33.333%-11px)]',
  testId,
}: SnapCarouselProps) {
  const preset = useMotionPreset();
  const trackRef = useRef<HTMLUListElement | null>(null);
  const drag = useRef<{ startX: number; startScroll: number; moved: boolean } | null>(null);
  const [active, setActive] = useState(0);
  const [atStart, setAtStart] = useState(true);
  const [atEnd, setAtEnd] = useState(false);
  const [isOverflowing, setIsOverflowing] = useState(true);
  const slides = Children.toArray(children);
  const count = slides.length;

  const itemStep = useCallback((): number => {
    const track = trackRef.current;
    const first = track?.children[0] as HTMLElement | undefined;
    const second = track?.children[1] as HTMLElement | undefined;
    if (!first) return 0;
    return second ? second.offsetLeft - first.offsetLeft : first.offsetWidth;
  }, []);

  const syncPosition = useCallback(() => {
    const track = trackRef.current;
    if (!track) return;
    const step = itemStep();
    const hasLayout = track.scrollWidth > 0 && track.clientWidth > 0;
    const overflows = hasLayout ? track.scrollWidth > track.clientWidth + 2 : count > 1;
    setIsOverflowing(overflows);
    setActive(step > 0 ? Math.min(count - 1, Math.round(track.scrollLeft / step)) : 0);
    setAtStart(track.scrollLeft <= 2);
    // Before layout (or without it, as in tests) widths are 0: treat as not at the end.
    setAtEnd(track.scrollWidth > 0 && track.scrollLeft + track.clientWidth >= track.scrollWidth - 2);
  }, [count, itemStep]);

  useEffect(() => {
    syncPosition();
    window.addEventListener('resize', syncPosition);
    const track = trackRef.current;
    let observer: ResizeObserver | null = null;
    if (track && typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(syncPosition);
      observer.observe(track);
    }
    return () => {
      window.removeEventListener('resize', syncPosition);
      observer?.disconnect();
    };
  }, [syncPosition]);

  const scrollToIndex = (index: number) => {
    const track = trackRef.current;
    if (!track) return;
    const clamped = Math.max(0, Math.min(count - 1, index));
    const left = clamped * itemStep();
    const behavior = preset === 'NONE' ? 'auto' : 'smooth';
    if (typeof track.scrollTo === 'function') track.scrollTo({ left, behavior });
    else track.scrollLeft = left;
    setActive(clamped);
  };

  // Mouse drag (touch already scrolls natively). Snapping is paused while dragging.
  const onPointerDown = (event: PointerEvent<HTMLUListElement>) => {
    if (event.pointerType !== 'mouse' || !trackRef.current) return;
    drag.current = { startX: event.clientX, startScroll: trackRef.current.scrollLeft, moved: false };
  };
  const onPointerMove = (event: PointerEvent<HTMLUListElement>) => {
    const track = trackRef.current;
    const state = drag.current;
    if (!track || !state) return;
    const delta = event.clientX - state.startX;
    if (!state.moved && Math.abs(delta) > DRAG_THRESHOLD_PX) {
      state.moved = true;
      track.style.scrollSnapType = 'none';
    }
    if (state.moved) track.scrollLeft = state.startScroll - delta;
  };
  const endDrag = () => {
    const track = trackRef.current;
    const state = drag.current;
    drag.current = null;
    if (!track || !state?.moved) return;
    track.style.scrollSnapType = '';
    const step = itemStep();
    if (step > 0) scrollToIndex(Math.round(track.scrollLeft / step));
    // Swallow the click that ends a drag so links inside slides don't open.
    const swallow = (click: Event) => {
      click.preventDefault();
      click.stopPropagation();
    };
    track.addEventListener('click', swallow, { capture: true, once: true });
    window.setTimeout(() => track.removeEventListener('click', swallow, { capture: true }), 0);
  };

  if (count === 0) return null;

  return (
    <div
      role="region"
      aria-roledescription="carousel"
      aria-label={label}
      data-testid={testId}
      className="relative flex flex-col gap-gutter-md"
    >
      <ul
        ref={trackRef}
        onScroll={syncPosition}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerLeave={endDrag}
        className={`scrollbar-none -mx-page-margin md:mx-0 px-page-margin md:px-0 flex gap-gutter-lg overflow-x-auto snap-x snap-mandatory scroll-px-page-margin md:scroll-px-0 overscroll-x-contain ${
          !isOverflowing && count <= 2 ? 'md:justify-center' : ''
        }`}
      >
        {slides.map((slide, index) => (
          <li
            key={index}
            aria-label={`${index + 1} of ${count}`}
            className={`snap-center sm:snap-start shrink-0 grow-0 ${itemClassName}`}
          >
            {slide}
          </li>
        ))}
      </ul>

      {count > 1 && isOverflowing && (
        <div className="flex items-center justify-between gap-gutter-md">
          {count <= MAX_DOTS ? (
            <div className="flex items-center gap-gutter-xs">
              {slides.map((_, index) => (
                <button
                  key={index}
                  type="button"
                  onClick={() => scrollToIndex(index)}
                  aria-label={`Go to ${label.toLowerCase()} item ${index + 1}`}
                  aria-current={index === active ? 'true' : undefined}
                  className="inline-flex h-8 min-w-6 items-center justify-center"
                >
                  <span
                    className={`block h-1.5 rounded-full transition-[width,background-color] duration-surface-enter ${
                      index === active ? 'w-8 bg-primary' : 'w-3 bg-outline-variant hover:bg-outline'
                    }`}
                  />
                </button>
              ))}
            </div>
          ) : (
            <p className="font-mono text-mono-sm text-on-surface-variant tabular-nums">
              {active + 1} / {count}
            </p>
          )}
          <div className="flex items-center gap-gutter-sm">
            <button
              type="button"
              onClick={() => scrollToIndex(active - 1)}
              disabled={atStart}
              aria-label={`Previous ${label.toLowerCase()}`}
              className="inline-flex h-11 w-11 items-center justify-center rounded-full border border-outline-variant bg-surface-container-lowest text-on-surface shadow-card hover:bg-surface-container-low disabled:opacity-40 disabled:shadow-none transition-colors"
            >
              <ChevronLeft className="h-5 w-5" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => scrollToIndex(active + 1)}
              disabled={atEnd}
              aria-label={`Next ${label.toLowerCase()}`}
              className="inline-flex h-11 w-11 items-center justify-center rounded-full border border-outline-variant bg-surface-container-lowest text-on-surface shadow-card hover:bg-surface-container-low disabled:opacity-40 disabled:shadow-none transition-colors"
            >
              <ChevronRight className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
