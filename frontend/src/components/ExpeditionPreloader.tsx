import { useContext, useEffect, useState } from 'react';
import { AnimatePresence, motion, MotionConfigContext, useReducedMotion } from 'framer-motion';

const PRELOADER_DURATION_MS = 1050;

/**
 * Module-scoped flag so the preloader plays on every full page load/refresh,
 * while skipping subsequent client-side SPA navigations back to `/`.
 */
let hasPlayedThisLoad = false;

/** Test helper to reset the in-memory load flag between unit tests. */
export function resetExpeditionPreloaderForTests(): void {
  hasPlayedThisLoad = false;
}

/**
 * Fast (~1.1s) cinematic preloader featuring a climbing hiker silhouette
 * ascending toward a summit peak alongside the Raw Escape wordmark.
 * Plays on initial load / browser refresh, skips SPA re-mounts and reduced motion.
 */
export function ExpeditionPreloader() {
  const prefersReducedMotion = useReducedMotion() ?? false;
  const { reducedMotion: configReducedMotion } = useContext(MotionConfigContext);
  const skipMotion = prefersReducedMotion || configReducedMotion === 'always';
  const [visible, setVisible] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return false;
    return !hasPlayedThisLoad;
  });

  useEffect(() => {
    if (!visible || skipMotion) {
      setVisible(false);
      return;
    }
    hasPlayedThisLoad = true;
    const timer = window.setTimeout(() => setVisible(false), PRELOADER_DURATION_MS);
    return () => window.clearTimeout(timer);
  }, [visible, skipMotion]);

  if (skipMotion) return null;

  return (
    <AnimatePresence>
      {visible && (
        <motion.div
          key="expedition-preloader"
          aria-hidden="true"
          data-testid="expedition-preloader"
          initial={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: '-6%' }}
          transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
          className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-[#0B1F17] text-[#FAF8F5] px-6 select-none pointer-events-none"
        >
          <div className="w-full max-w-xs flex flex-col items-center gap-4">
            <svg
              viewBox="0 0 240 84"
              className="w-48 h-16 overflow-visible"
              fill="none"
            >
              {/* Distant summit ridge silhouette */}
              <path
                d="M 10 74 L 68 42 L 112 56 L 168 18 L 230 74"
                stroke="#1E4635"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />

              {/* Champagne-gold ascent trail */}
              <motion.path
                d="M 28 70 C 74 62, 114 48, 168 18"
                stroke="#B8894A"
                strokeWidth="2.2"
                strokeDasharray="3 5"
                strokeLinecap="round"
                initial={{ pathLength: 0 }}
                animate={{ pathLength: 1 }}
                transition={{ duration: 0.85, ease: [0.22, 1, 0.36, 1] }}
              />

              {/* Summit flag */}
              <g transform="translate(168, 18)">
                <line x1="0" y1="0" x2="0" y2="-13" stroke="#FAF8F5" strokeWidth="1.6" strokeLinecap="round" />
                <path d="M 0 -13 L 10 -9 L 0 -5 Z" fill="#C67D3B" />
              </g>

              {/* Climbing hiker silhouette rising toward the peak */}
              <motion.g
                initial={{ offsetDistance: '0%', opacity: 0 }}
                animate={{ offsetDistance: '92%', opacity: 1 }}
                transition={{ duration: 0.9, ease: [0.22, 1, 0.36, 1] }}
                style={{
                  offsetPath: 'path("M 28 70 C 74 62, 114 48, 168 18")',
                  offsetRotate: '0deg',
                }}
              >
                <circle cx="0" cy="-12" r="2.3" fill="#FAF8F5" />
                <path
                  d="M -2.5 -9 L 1.5 -9 L 2 -3 L -1.5 -3 Z"
                  fill="#C67D3B"
                />
                <path
                  d="M -1 -3 L -3 3 M 1 -3 L 3.5 2.5 M 1.5 -7 L 5 -2 M 5 -5 L 5 3"
                  stroke="#FAF8F5"
                  strokeWidth="1.4"
                  strokeLinecap="round"
                />
              </motion.g>
            </svg>

            <motion.div
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.45, delay: 0.12, ease: [0.22, 1, 0.36, 1] }}
              className="flex flex-col items-center gap-1 text-center"
            >
              <span className="font-display text-xl tracking-[0.18em] uppercase text-[#FAF8F5]">
                Raw Escape
              </span>
              <span className="font-label text-[10px] tracking-[0.26em] uppercase text-[#B8894A]">
                Expeditions
              </span>
            </motion.div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
