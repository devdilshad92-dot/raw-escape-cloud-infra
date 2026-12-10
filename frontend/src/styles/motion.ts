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

/** Silky luxury ease (no overshoot) for content reveals under the CINEMATIC preset. */
export const LUXE_EASE = [0.22, 1, 0.36, 1] as const;

/** Card entrance under CINEMATIC: a slow 14px float with the luxury ease. */
export const CINEMATIC_REVEAL_TRANSITION: Transition = {
  duration: 0.8,
  ease: LUXE_EASE,
};

/** Vertical float for card entrances, by preset. */
export const REVEAL_FLOAT_PX = { CINEMATIC: 14, SUBTLE: 8 } as const;

export const SURFACE_EXIT_TRANSITION: Transition = {
  duration: 0.15,
  ease: [0.3, 0, 1, 1],
};

