import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  STICKY_NAV_OFFSET_MOBILE_PX,
  STICKY_NAV_OFFSET_PX,
  useJourneyReducedMotion,
} from '../styles/journeyMotion';
import type { ItineraryDay } from '../types/landing';

/**
 * Coordinates bidirectional synchronization between the ElevationProfileChart
 * and TrekItinerary: scroll-spy active day, transient hover/focus preview,
 * accordion expansion, and interruptible chart-to-day smooth navigation.
 */
export function useJourneySync(itinerary: ItineraryDay[], resetKey?: string) {
  const prefersReducedMotion = useJourneyReducedMotion();

  const [activeDay, setActiveDay] = useState<number | null>(null);
  const [hoveredDay, setHoveredDay] = useState<number | null>(null);
  const [focusedDay, setFocusedDay] = useState<number | null>(null);
  const [expandedDays, setExpandedDays] = useState<number[]>(() =>
    itinerary.length > 0 ? [itinerary[0].day] : [],
  );

  // Reset journey state when navigating to a different trip or when initial trip data loads.
  const itineraryKey = resetKey ?? itinerary.map((d) => d.day).join(',');
  const prevItineraryKeyRef = useRef(itineraryKey);
  useEffect(() => {
    if (prevItineraryKeyRef.current !== itineraryKey) {
      prevItineraryKeyRef.current = itineraryKey;
      setActiveDay(null);
      setHoveredDay(null);
      setFocusedDay(null);
      setExpandedDays(itinerary.length > 0 ? [itinerary[0].day] : []);
    }
  }, [itinerary, itineraryKey]);

  // When navigating programmatically (chart click -> scroll to day), temporarily hold
  // scroll-spy so intermediate days don't flicker active during smooth scrolling.
  const isNavigationLockedRef = useRef(false);
  const unlockTimerRef = useRef<number | null>(null);

  const validDaySet = useMemo(() => new Set(itinerary.map((d) => d.day)), [itinerary]);
  const allExpanded =
    itinerary.length > 0 && itinerary.every((item) => expandedDays.includes(item.day));

  const cancelNavigationLock = useCallback(() => {
    isNavigationLockedRef.current = false;
    if (unlockTimerRef.current !== null) {
      window.clearTimeout(unlockTimerRef.current);
      unlockTimerRef.current = null;
    }
  }, []);

  // Manual scroll gestures always interrupt programmatic navigation lock immediately.
  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const onManualScrollIntent = () => {
      if (isNavigationLockedRef.current) {
        cancelNavigationLock();
      }
    };
    window.addEventListener('wheel', onManualScrollIntent, { passive: true });
    window.addEventListener('touchmove', onManualScrollIntent, { passive: true });
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        isNavigationLockedRef.current &&
        ['ArrowDown', 'ArrowUp', 'PageDown', 'PageUp', 'Home', 'End', ' '].includes(event.key)
      ) {
        cancelNavigationLock();
      }
    };
    window.addEventListener('keydown', onKeyDown);

    return () => {
      window.removeEventListener('wheel', onManualScrollIntent);
      window.removeEventListener('touchmove', onManualScrollIntent);
      window.removeEventListener('keydown', onKeyDown);
      cancelNavigationLock();
    };
  }, [cancelNavigationLock]);

  const toggleDay = useCallback((day: number) => {
    setExpandedDays((current) =>
      current.includes(day) ? current.filter((item) => item !== day) : [...current, day],
    );
  }, []);

  const expandDay = useCallback((day: number) => {
    setExpandedDays((current) => (current.includes(day) ? current : [...current, day]));
  }, []);

  const expandAll = useCallback(() => {
    setExpandedDays(itinerary.map((item) => item.day));
  }, [itinerary]);

  const collapseAll = useCallback(() => {
    setExpandedDays([]);
  }, []);

  const handleSetHoveredDay = useCallback(
    (day: number | null) => {
      if (day !== null && !validDaySet.has(day)) return;
      setHoveredDay(day);
    },
    [validDaySet],
  );

  const handleSetFocusedDay = useCallback(
    (day: number | null) => {
      if (day !== null && !validDaySet.has(day)) return;
      setFocusedDay(day);
    },
    [validDaySet],
  );

  const navigateToDay = useCallback(
    (day: number) => {
      if (!validDaySet.has(day)) return;
      cancelNavigationLock();
      expandDay(day);
      setActiveDay(day);

      isNavigationLockedRef.current = true;

      // Compute offset and scroll after layout starts expanding the target day.
      const scrollToTarget = () => {
        const target = document.getElementById(`itinerary-day-${day}`);
        if (!target) return;
        const rect = target.getBoundingClientRect();
        const isDesktop = window.matchMedia?.('(min-width: 1024px)').matches ?? true;
        const offset = isDesktop ? STICKY_NAV_OFFSET_PX : STICKY_NAV_OFFSET_MOBILE_PX;
        const top = Math.max(0, window.scrollY + rect.top - offset);
        window.scrollTo({
          top,
          behavior: prefersReducedMotion ? 'auto' : 'smooth',
        });
      };

      window.requestAnimationFrame(scrollToTarget);

      // Release the lock once scrolling settles (instant for reduced motion).
      const lockDuration = prefersReducedMotion ? 120 : 900;
      unlockTimerRef.current = window.setTimeout(() => {
        isNavigationLockedRef.current = false;
        unlockTimerRef.current = null;
      }, lockDuration);
    },
    [cancelNavigationLock, expandDay, prefersReducedMotion, validDaySet],
  );

  // Precedence: keyboard focus > pointer hover > scroll-spy reading day.
  const highlightedDay = focusedDay ?? hoveredDay ?? activeDay;

  return {
    activeDay,
    setActiveDay,
    hoveredDay,
    setHoveredDay: handleSetHoveredDay,
    focusedDay,
    setFocusedDay: handleSetFocusedDay,
    highlightedDay,
    expandedDays,
    allExpanded,
    toggleDay,
    expandDay,
    expandAll,
    collapseAll,
    navigateToDay,
    isNavigationLockedRef,
  };
}
