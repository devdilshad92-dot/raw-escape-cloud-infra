import { motion, useReducedMotion } from 'framer-motion';
import { useRef } from 'react';
import { useInView } from '../../hooks/useInView';

export type RidgeVariant = 'hairline' | 'contour' | 'silhouette';

interface RidgeDividerProps {
  variant?: RidgeVariant;
  tone?: 'champagne' | 'pine' | 'cream';
  className?: string;
}

const STROKE_COLORS: Record<NonNullable<RidgeDividerProps['tone']>, string> = {
  champagne: '#B8894A',
  pine: '#1E4635',
  cream: '#F6F3EC',
};

const HAIRLINE_PATH =
  'M 0 28 L 280 28 L 325 14 L 365 24 L 415 8 L 465 24 L 520 18 L 570 28 L 1000 28';

const CONTOUR_PATH =
  'M 0 30 C 120 26, 200 18, 300 22 C 390 26, 460 10, 560 14 C 660 18, 760 28, 880 24 C 940 22, 975 26, 1000 28';

/**
 * Lightweight SVG mountain ridge motif echoing the hero illustration.
 * Uses a restrained one-time stroke reveal on viewport entry with no looping.
 */
export function RidgeDivider({
  variant = 'hairline',
  tone = 'champagne',
  className = '',
}: RidgeDividerProps) {
  const ref = useRef<HTMLDivElement>(null);
  const shouldReduceMotion = useReducedMotion() ?? false;
  const inView = useInView(ref, { threshold: 0.25, enabled: !shouldReduceMotion });
  const stroke = STROKE_COLORS[tone];

  if (variant === 'silhouette') {
    return (
      <div
        ref={ref}
        aria-hidden="true"
        className={`w-full overflow-hidden select-none pointer-events-none ${className}`.trim()}
      >
        <svg viewBox="0 0 1200 72" preserveAspectRatio="xMidYMax slice" className="block w-full h-12 sm:h-16">
          <path
            d="M 0 72 L 0 48 C 90 42, 180 26, 290 32 C 400 38, 490 14, 610 22 C 730 30, 820 8, 940 16 C 1050 24, 1130 38, 1200 34 L 1200 72 Z"
            fill="#1E4635"
            fillOpacity="0.45"
          />
          <path
            d="M 0 72 L 0 56 C 120 50, 240 36, 360 42 C 480 48, 590 26, 720 32 C 850 38, 960 22, 1080 30 C 1140 34, 1175 40, 1200 38 L 1200 72 Z"
            fill="#0B1F17"
          />
          <path
            d="M 280 58 C 410 52, 510 38, 610 34 C 720 30, 815 24, 910 20"
            fill="none"
            stroke="#B8894A"
            strokeOpacity="0.55"
            strokeWidth="1.5"
            strokeDasharray="3 6"
            strokeLinecap="round"
          />
          <circle cx="910" cy="20" r="2.8" fill="#C67D3B" />
        </svg>
      </div>
    );
  }

  const d = variant === 'contour' ? CONTOUR_PATH : HAIRLINE_PATH;

  return (
    <div
      ref={ref}
      aria-hidden="true"
      className={`w-full overflow-hidden select-none pointer-events-none ${className}`.trim()}
    >
      <svg viewBox="0 0 1000 38" preserveAspectRatio="xMidYMid meet" className="block w-full h-7 sm:h-9">
        <motion.path
          d={d}
          fill="none"
          stroke={stroke}
          strokeOpacity="0.55"
          strokeWidth="1.25"
          strokeLinecap="round"
          strokeLinejoin="round"
          initial={shouldReduceMotion ? false : { pathLength: 0, opacity: 0.4 }}
          animate={inView ? { pathLength: 1, opacity: 1 } : { pathLength: 0, opacity: 0.4 }}
          transition={{ duration: shouldReduceMotion ? 0 : 0.9, ease: [0.22, 1, 0.36, 1] }}
        />
        {variant === 'hairline' && (
          <motion.circle
            cx="415"
            cy="8"
            r="2.6"
            fill="#C67D3B"
            initial={shouldReduceMotion ? false : { opacity: 0, scale: 0.6 }}
            animate={inView ? { opacity: 1, scale: 1 } : { opacity: 0, scale: 0.6 }}
            transition={{ duration: shouldReduceMotion ? 0 : 0.35, delay: shouldReduceMotion ? 0 : 0.45 }}
          />
        )}
      </svg>
    </div>
  );
}

