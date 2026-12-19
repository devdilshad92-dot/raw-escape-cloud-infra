import { useMotionValue, type MotionValue } from 'framer-motion';
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { READING_THRESHOLD_RATIO } from '../styles/journeyMotion';

interface UseTrailProgressOptions {
  /** Ordered list of day numbers rendered in the timeline. */
  dayNumbers: number[];
  /** Ref to the `<ol>` list container holding all day items. */
  listRef: RefObject<HTMLOListElement | null>;
  /** Ref map of day number -> its milestone node element (for exact vertical rail bounds). */
  nodeRefs: RefObject<Map<number, HTMLElement>>;
  /** Ref map of day number -> its `<li>` element (for reading-threshold tracking). */
  itemRefs: RefObject<Map<number, HTMLElement>>;
  /** Whether scroll-spy updates are temporarily paused (e.g. during programmatic navigation). */
  isNavigationLockedRef?: RefObject<boolean>;
  /** Optional callback fired only when the active reading day actually changes. */
  onActiveDayChange?: (day: number | null) => void;
  /** Optional shared MotionValue so external indicators (e.g. mobile bar) track progress without React state. */
  externalProgress?: MotionValue<number>;
  /** Disable continuous progress animation (e.g. reduced motion). */
  disabled?: boolean;
}

export interface TrailProgressResult {
  /** Continuous 0..1 progress of the vertical trail fill between first and last node. */
  progress: MotionValue<number>;
  /** Pixel distance from list top to center of first node (for exact rail positioning). */
  railTopPx: number;
  /** Pixel height from center of first node to center of last node. */
  railHeightPx: number;
  /** Current day intersecting the reading threshold (React state updates only on change). */
  activeDay: number | null;
  /** Schedule a geometry and progress recalculation on the next animation frame. */
  recalculate: () => void;
}

/**
 * Tracks vertical scroll progress along the itinerary timeline using a Framer Motion
 * `MotionValue` so scroll frames never trigger React re-renders.
 */
export function useTrailProgress({
  dayNumbers,
  listRef,
  nodeRefs,
  itemRefs,
  isNavigationLockedRef,
  onActiveDayChange,
  externalProgress,
  disabled = false,
}: UseTrailProgressOptions): TrailProgressResult {
  const internalProgress = useMotionValue(0);
  const progress = externalProgress ?? internalProgress;
  const [railMetrics, setRailMetrics] = useState<{ top: number; height: number }>({
    top: 20,
    height: 0,
  });
  const [activeDay, setActiveDay] = useState<number | null>(null);

  const rafIdRef = useRef<number | null>(null);
  const lastActiveDayRef = useRef<number | null>(null);
  const onActiveDayChangeRef = useRef(onActiveDayChange);
  onActiveDayChangeRef.current = onActiveDayChange;

  // Keep latest day list in a ref to avoid tearing down listeners unnecessarily.
  const dayNumbersRef = useRef(dayNumbers);
  dayNumbersRef.current = dayNumbers;

  const measureAndUpdate = useCallback(() => {
    const listEl = listRef.current;
    const days = dayNumbersRef.current;
    if (!listEl || days.length === 0) {
      progress.set(0);
      setRailMetrics((prev) => (prev.top === 20 && prev.height === 0 ? prev : { top: 20, height: 0 }));
      return;
    }

    const listRect = listEl.getBoundingClientRect();
    const firstNode = nodeRefs.current?.get(days[0]);
    const lastNode = nodeRefs.current?.get(days[days.length - 1]);

    if (firstNode && lastNode && days.length > 1) {
      const firstRect = firstNode.getBoundingClientRect();
      const lastRect = lastNode.getBoundingClientRect();
      const top = Math.max(0, Math.round(firstRect.top + firstRect.height / 2 - listRect.top));
      const bottom = Math.round(lastRect.top + lastRect.height / 2 - listRect.top);
      const height = Math.max(0, bottom - top);

      setRailMetrics((prev) =>
        Math.abs(prev.top - top) < 1 && Math.abs(prev.height - height) < 1
          ? prev
          : { top, height },
      );

      // Compute continuous progress at the reading line (0..1).
      const viewportHeight = window.innerHeight || 800;
      const readingY = viewportHeight * READING_THRESHOLD_RATIO;
      const startY = listRect.top + top;
      const endY = startY + height;
      const raw = height > 0 ? (readingY - startY) / (endY - startY) : 0;
      const clamped = Math.max(0, Math.min(1, raw));
      progress.set(disabled ? (clamped > 0 ? 1 : 0) : clamped);
    } else {
      setRailMetrics((prev) => (prev.height === 0 ? prev : { top: 20, height: 0 }));
      progress.set(0);
    }

    // Determine active day currently at the reading line.
    if (isNavigationLockedRef?.current) return;

    const viewportHeight = window.innerHeight || 800;
    const readingY = viewportHeight * READING_THRESHOLD_RATIO;
    const firstItem = itemRefs.current?.get(days[0]);
    const lastItem = itemRefs.current?.get(days[days.length - 1]);

    let nextActive: number | null = null;
    if (firstItem && lastItem) {
      const firstRect = firstItem.getBoundingClientRect();
      const lastRect = lastItem.getBoundingClientRect();

      // Only highlight when the reading line is within the itinerary bounds
      // (with a modest grace buffer above/below so scrolling gently feels natural).
      if (readingY >= firstRect.top - 48 && readingY <= lastRect.bottom + 48) {
        let candidate: number = days[0];
        for (const day of days) {
          const itemEl = itemRefs.current?.get(day);
          if (!itemEl) continue;
          const rect = itemEl.getBoundingClientRect();
          if (rect.top <= readingY) {
            candidate = day;
          } else {
            break;
          }
        }
        nextActive = candidate;
      }
    }

    if (nextActive !== lastActiveDayRef.current) {
      lastActiveDayRef.current = nextActive;
      setActiveDay(nextActive);
      onActiveDayChangeRef.current?.(nextActive);
    }
  }, [disabled, isNavigationLockedRef, itemRefs, listRef, nodeRefs, progress]);

  const recalculate = useCallback(() => {
    if (typeof window === 'undefined') return;
    if (rafIdRef.current !== null) return;
    rafIdRef.current = window.requestAnimationFrame(() => {
      rafIdRef.current = null;
      measureAndUpdate();
    });
  }, [measureAndUpdate]);

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const listEl = listRef.current;

    recalculate();

    const onScroll = () => recalculate();
    const onResize = () => recalculate();

    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onResize, { passive: true });
    window.addEventListener('orientationchange', onResize, { passive: true });

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined' && listEl) {
      resizeObserver = new ResizeObserver(() => recalculate());
      resizeObserver.observe(listEl);
    }

    let mutationObserver: MutationObserver | null = null;
    if (typeof MutationObserver !== 'undefined' && listEl) {
      mutationObserver = new MutationObserver(() => recalculate());
      mutationObserver.observe(listEl, { childList: true, subtree: true, attributes: true, attributeFilter: ['aria-expanded', 'open'] });
    }

    // Recalculate when any image inside the itinerary finishes loading.
    const handleImageLoad = () => recalculate();
    const imgs = listEl ? Array.from(listEl.querySelectorAll('img')) : [];
    for (const img of imgs) {
      if (!img.complete) {
        img.addEventListener('load', handleImageLoad, { once: true });
        img.addEventListener('error', handleImageLoad, { once: true });
      }
    }

    return () => {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('orientationchange', onResize);
      resizeObserver?.disconnect();
      mutationObserver?.disconnect();
      for (const img of imgs) {
        img.removeEventListener('load', handleImageLoad);
        img.removeEventListener('error', handleImageLoad);
      }
      if (rafIdRef.current !== null) {
        window.cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
    };
  }, [listRef, recalculate]);

  // Trigger a fresh measurement when the day list identity/length changes.
  const dayKey = dayNumbers.join(',');
  useEffect(() => {
    recalculate();
  }, [dayKey, recalculate]);

  return {
    progress,
    railTopPx: railMetrics.top,
    railHeightPx: railMetrics.height,
    activeDay,
    recalculate,
  };
}
