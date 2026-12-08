import type { Transition } from 'framer-motion';

/**
 * Shared Framer Motion transitions aligned with Stitch's
 * Raw Escape — Design System (`surface-enter` and `surface-exit`).
 * Only `transform` and `opacity` are animated for performance.
 */
export const SURFACE_ENTER_TRANSITION: Transition = {
  duration: 0.25,
  ease: [0.2, 0, 0, 1],
};

export const SURFACE_EXIT_TRANSITION: Transition = {
  duration: 0.15,
  ease: [0.3, 0, 1, 1],
};

