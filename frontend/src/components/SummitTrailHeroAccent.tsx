import { useId, useRef } from 'react';
import { motion, useReducedMotion, useScroll, useTransform } from 'framer-motion';

/**
 * Cubic-bezier ridge trail curving from the lower-left foothills up to the
 * central-right summit peak in the 1200x180 SVG coordinate space.
 */
const TRAIL_PATH =
  'M 64 162 C 190 156, 255 112, 378 118 C 495 124, 560 72, 684 82 C 795 91, 865 38, 976 34';

const SUMMIT_X = 976;
const SUMMIT_Y = 34;

export interface SummitTrailHeroAccentProps {
  className?: string;
}

/**
 * Scroll-driven mountain ridge silhouette & summit trail transition between
 * the Hero section and Upcoming Batches on the landing page.
 */
export function SummitTrailHeroAccent({ className = '' }: SummitTrailHeroAccentProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const shouldReduceMotion = useReducedMotion() ?? false;
  const uid = useId().replace(/:/g, '');

  const maskId = `summit-trail-mask-${uid}`;
  const trailGradId = `summit-trail-grad-${uid}`;
  const glowFilterId = `summit-beacon-glow-${uid}`;

  const { scrollYProgress } = useScroll({
    target: containerRef,
    offset: ['start 92%', 'end 25%'],
  });

  // Subtle GPU-accelerated depth parallax across the three mountain silhouettes.
  const farRidgeY = useTransform(scrollYProgress, [0, 1], [10, -10]);
  const midRidgeY = useTransform(scrollYProgress, [0, 1], [6, -6]);
  const foreRidgeY = useTransform(scrollYProgress, [0, 1], [2, -4]);

  // Progressive dotted trail draw & beacon travel toward the summit flag.
  const trailProgress = useTransform(scrollYProgress, [0.05, 0.88], [0, 1]);
  const beaconOffsetDistance = useTransform(trailProgress, [0, 1], ['0%', '100%']);
  const summitFlagScale = useTransform(trailProgress, [0.82, 1], [0.92, 1.08]);

  return (
    <div
      ref={containerRef}
      aria-hidden="true"
      data-testid="summit-trail-hero-accent"
      className={`relative w-full overflow-hidden select-none pointer-events-none rounded-2xl bg-[#FAF8F5] border border-[#B8894A]/25 shadow-sm ${className}`.trim()}
    >
      <svg
        viewBox="0 0 1200 180"
        preserveAspectRatio="xMidYMid slice"
        className="block w-full h-24 sm:h-32 md:h-40 lg:h-44"
      >
        <defs>
          <linearGradient id={trailGradId} x1="0%" y1="100%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#1E4635" />
            <stop offset="55%" stopColor="#B8894A" />
            <stop offset="100%" stopColor="#C67D3B" />
          </linearGradient>

          <filter id={glowFilterId} x="-80%" y="-80%" width="260%" height="260%">
            <feGaussianBlur stdDeviation="3.5" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>

          <mask id={maskId}>
            <motion.path
              d={TRAIL_PATH}
              fill="none"
              stroke="#FFFFFF"
              strokeWidth="8"
              strokeLinecap="round"
              pathLength={shouldReduceMotion ? 1 : undefined}
              style={shouldReduceMotion ? undefined : { pathLength: trailProgress }}
            />
          </mask>
        </defs>

        {/* Warm Cream sky backdrop */}
        <rect width="1200" height="180" fill="#FAF8F5" />

        {/* Subtle floating mist / cloud drift */}
        <motion.g
          animate={shouldReduceMotion ? undefined : { x: [-14, 18, -14] }}
          transition={
            shouldReduceMotion
              ? undefined
              : { duration: 18, repeat: Infinity, ease: 'easeInOut' }
          }
          opacity={0.7}
        >
          <ellipse cx="270" cy="48" rx="115" ry="14" fill="#FFFFFF" opacity="0.65" />
          <ellipse cx="780" cy="36" rx="140" ry="13" fill="#FFFFFF" opacity="0.55" />
        </motion.g>

        {/* Far ridge — Deep Forest Emerald */}
        <motion.path
          d="M -40 180 L -40 116 L 135 66 L 290 108 L 465 48 L 650 96 L 835 38 L 976 34 L 1125 84 L 1240 58 L 1240 180 Z"
          fill="#1E4635"
          fillOpacity="0.22"
          style={shouldReduceMotion ? undefined : { y: farRidgeY }}
        />

        {/* Mid ridge — Deep Forest Emerald */}
        <motion.path
          d="M -40 180 L -40 132 L 175 88 L 365 124 L 545 70 L 725 112 L 905 56 L 1065 102 L 1240 76 L 1240 180 Z"
          fill="#1E4635"
          fillOpacity="0.58"
          style={shouldReduceMotion ? undefined : { y: midRidgeY }}
        />

        {/* Foreground ridge — Obsidian Pine */}
        <motion.path
          d="M -40 180 L -40 152 L 120 124 L 310 148 L 510 108 L 690 138 L 885 96 L 1075 134 L 1240 112 L 1240 180 Z"
          fill="#0B1F17"
          style={shouldReduceMotion ? undefined : { y: foreRidgeY }}
        />

        {/* Faint base guide trail */}
        <path
          d={TRAIL_PATH}
          fill="none"
          stroke="#B8894A"
          strokeOpacity="0.24"
          strokeWidth="2"
          strokeDasharray="3 7"
          strokeLinecap="round"
        />

        {/* Scroll-driven dotted golden-emerald trekking trail */}
        <path
          d={TRAIL_PATH}
          fill="none"
          stroke={`url(#${trailGradId})`}
          strokeWidth="3"
          strokeDasharray="4 7"
          strokeLinecap="round"
          mask={`url(#${maskId})`}
        />

        {/* Minimalist summit flag at the peak */}
        <motion.g
          transform={`translate(${SUMMIT_X}, ${SUMMIT_Y})`}
          style={shouldReduceMotion ? undefined : { scale: summitFlagScale }}
        >
          <line
            x1="0"
            y1="0"
            x2="0"
            y2="-20"
            stroke="#0B1F17"
            strokeWidth="2"
            strokeLinecap="round"
          />
          <path d="M 0 -20 L 15 -14 L 0 -8 Z" fill="#C67D3B" />
          <circle cx="0" cy="0" r="3" fill="#B8894A" />
        </motion.g>

        {/* Glowing hiker / compass beacon travelling along the trail */}
        <motion.g
          filter={`url(#${glowFilterId})`}
          style={{
            offsetPath: `path("${TRAIL_PATH}")`,
            offsetRotate: '0deg',
            offsetDistance: shouldReduceMotion ? '100%' : beaconOffsetDistance,
          }}
        >
          <motion.circle
            cx="0"
            cy="0"
            r="9"
            fill="#C67D3B"
            fillOpacity="0.28"
            animate={shouldReduceMotion ? undefined : { scale: [1, 1.35, 1] }}
            transition={
              shouldReduceMotion
                ? undefined
                : { duration: 2.2, repeat: Infinity, ease: 'easeInOut' }
            }
          />
          <circle cx="0" cy="0" r="4.5" fill="#FAF8F5" stroke="#0B1F17" strokeWidth="1.75" />
          <circle cx="0" cy="0" r="1.8" fill="#C67D3B" />
        </motion.g>
      </svg>
    </div>
  );
}

