import { MotionConfigContext, useReducedMotion, type Transition } from 'framer-motion';
import { useContext } from 'react';
import { LUXE_EASE } from './motion';

/**
 * Shared motion tokens for the Interactive Trek Journey.
 * Only transform, opacity, clip-path, pathLength and height transitions are used.
 */
export const JOURNEY_EASE = LUXE_EASE;

/** Smooth accordion expansion / collapse transition. */
export const ACCORDION_TRANSITION: Transition = {
  duration: 0.28,
  ease: JOURNEY_EASE,
};

/** Accordion inner content fade/slide transition. */
export const ACCORDION_CONTENT_TRANSITION: Transition = {
  duration: 0.22,
  ease: JOURNEY_EASE,
};

/** Elevation chart path draw & synchronized area reveal duration (seconds). */
export const CHART_DRAW_DURATION_S = 0.95;

/** Total stagger cap across all day markers on the chart (seconds). */
export const CHART_MARKER_MAX_TOTAL_STAGGER_S = 0.42;

/** Individual marker entrance duration (seconds). */
export const CHART_MARKER_DURATION_S = 0.28;

/** Animated active marker travel duration along chart geometry (seconds). */
export const CHART_ACTIVE_MARKER_DURATION_S = 0.36;

/** One-time active node ring reveal on the itinerary timeline (seconds). */
export const NODE_RING_DURATION_S = 0.48;

/** Reading threshold as a fraction of viewport height (0.38 = just above middle). */
export const READING_THRESHOLD_RATIO = 0.38;

/** Sticky header offset (Navbar + TrekSectionNav) in pixels for desktop programmatic scroll. */
export const STICKY_NAV_OFFSET_PX = 184;

/** Sticky header offset on mobile including MobileDayIndicator (px). */
export const STICKY_NAV_OFFSET_MOBILE_PX = 196;

/** Respect both OS prefers-reduced-motion and Framer Motion's <MotionConfig reducedMotion="always">. */
export function useJourneyReducedMotion(): boolean {
  const osReduced = useReducedMotion() ?? false;
  const { reducedMotion } = useContext(MotionConfigContext);
  if (reducedMotion === 'always') return true;
  if (reducedMotion === 'never') return false;
  return osReduced;
}

/** Compute a capped per-marker delay so long treks (14–21 days) never drag on. */
export function chartMarkerDelay(index: number, count: number): number {
  if (count <= 1 || index <= 0) return 0;
  const step = Math.min(0.06, CHART_MARKER_MAX_TOTAL_STAGGER_S / (count - 1));
  return Math.round(index * step * 1000) / 1000;
}
