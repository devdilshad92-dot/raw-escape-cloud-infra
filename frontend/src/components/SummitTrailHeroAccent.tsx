import { useEffect, useId, useRef } from 'react';
import {
  animate,
  motion,
  useMotionValue,
  useReducedMotion,
  useScroll,
  useTransform,
} from 'framer-motion';

/**
 * Safe-area trekking trail geometry in the 800x120 `meet` overlay SVG.
 * Keeping the trail in its own `meet` SVG separate from the full-bleed `slice`
 * mountain ridges guarantees `BASE CAMP`, `CLOUD RIDGE`, and `SUMMIT` stay
 * completely visible and unclipped across 320px–1920px viewports.
 */
const TRAIL_PATH = 'M 75 96 C 210 90, 305 68, 405 64 C 495 60, 585 38, 725 32';
const BASE_CAMP = { x: 75, y: 96 };
const CLOUD_RIDGE = { x: 405, y: 64 };
const SUMMIT = { x: 725, y: 32 };

export interface SummitTrailHeroAccentProps {
  className?: string;
  /** 'hero-horizon' overlays the bottom edge of the Hero; 'standalone' adds a Warm Cream backdrop. */
  variant?: 'hero-horizon' | 'standalone';
}

/**
 * Layered organic hills + articulated climbing hiker silhouette anchored to the
 * Hero bottom horizon, climbing 0% -> 45% on mount and 45% -> 100% on scroll.
 */
export function SummitTrailHeroAccent({
  className = '',
  variant = 'hero-horizon',
}: SummitTrailHeroAccentProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const shouldReduceMotion = useReducedMotion() ?? false;
  const uid = useId().replace(/:/g, '');

  const maskId = `summit-trail-mask-${uid}`;
  const trailGradId = `summit-trail-grad-${uid}`;
  const sunRimGradId = `summit-sun-rim-${uid}`;
  const bottomFadeId = `summit-bottom-fade-${uid}`;
  const glowFilterId = `summit-beacon-glow-${uid}`;

  const mountProgress = useMotionValue(shouldReduceMotion ? 1 : 0);

  useEffect(() => {
    if (shouldReduceMotion) {
      mountProgress.set(1);
      return;
    }
    const controls = animate(mountProgress, 0.45, {
      duration: 1.3,
      ease: [0.22, 1, 0.36, 1],
    });
    return () => controls.stop();
  }, [mountProgress, shouldReduceMotion]);

  const { scrollYProgress } = useScroll({
    target: containerRef,
    offset: ['start 95%', 'end 15%'],
  });

  // Subtle GPU-accelerated depth parallax across the organic ridge layers.
  const farRidgeY = useTransform(scrollYProgress, [0, 1], [6, -6]);
  const midRidgeY = useTransform(scrollYProgress, [0, 1], [4, -4]);
  const foreRidgeY = useTransform(scrollYProgress, [0, 1], [1, -2]);

  // Mount animates climber & trail 0% -> 45%; scroll advances smoothly 45% -> 100%.
  const trailProgress = useTransform([mountProgress, scrollYProgress], ([m, s]) =>
    shouldReduceMotion ? 1 : Math.min(1, Number(m) + Number(s) * 0.55),
  );
  const climberOffsetDistance = useTransform(trailProgress, [0, 1], ['0%', '100%']);
  const summitFlagScale = useTransform(trailProgress, [0.85, 1], [0.92, 1.08]);
  // Waypoints softly reveal as the trail reaches them.
  const baseCampOpacity = useTransform(trailProgress, [0, 0.08], [0.6, 1]);
  const cloudRidgeOpacity = useTransform(trailProgress, [0.28, 0.45], [0, 1]);
  const summitOpacity = useTransform(trailProgress, [0.72, 0.92], [0.35, 1]);

  const heightClass =
    variant === 'hero-horizon'
      ? 'h-24 sm:h-28 md:h-32'
      : 'h-24 sm:h-32 md:h-40';

  return (
    <div
      ref={containerRef}
      aria-hidden="true"
      data-testid="summit-trail-hero-accent"
      data-variant={variant}
      className={`relative w-full overflow-hidden select-none pointer-events-none ${heightClass} ${className}`.trim()}
    >
      {/* Full-bleed layered mountain ridges */}
      <svg
        viewBox="0 0 1200 160"
        preserveAspectRatio="xMidYMax slice"
        className="absolute inset-0 block w-full h-full"
      >
        <defs>
          <linearGradient id={sunRimGradId} x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#B8894A" stopOpacity="0" />
            <stop offset="45%" stopColor="#C67D3B" stopOpacity="0.65" />
            <stop offset="82%" stopColor="#B8894A" stopOpacity="0.8" />
            <stop offset="100%" stopColor="#FAF8F5" stopOpacity="0" />
          </linearGradient>

          <linearGradient id={bottomFadeId} x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor="#FAF8F5" stopOpacity="0" />
            <stop offset="100%" stopColor="#FAF8F5" stopOpacity="1" />
          </linearGradient>
        </defs>

        {variant === 'standalone' && <rect width="1200" height="160" fill="#FAF8F5" />}

        {/* Distant soaring birds */}
        <motion.g
          animate={shouldReduceMotion ? undefined : { x: [-8, 12, -8], y: [0, -2, 0] }}
          transition={
            shouldReduceMotion
              ? undefined
              : { duration: 16, repeat: Infinity, ease: 'easeInOut' }
          }
          stroke={variant === 'hero-horizon' ? '#FAF8F5' : '#1E4635'}
          strokeOpacity={variant === 'hero-horizon' ? 0.5 : 0.35}
          strokeWidth="1.25"
          strokeLinecap="round"
          fill="none"
        >
          <path d="M 335 24 Q 340 20 345 24 Q 350 20 355 24" />
          <path d="M 362 19 Q 366 16 370 19 Q 374 16 378 19" />
          <path d="M 745 18 Q 750 14 755 18 Q 760 14 765 18" />
        </motion.g>

        {/* Distant organic ridge */}
        <motion.path
          d="M -40 160 L -40 96 C 50 88, 130 62, 225 68 C 320 74, 395 44, 505 50 C 605 56, 675 34, 785 42 C 885 49, 960 28, 1045 32 C 1130 36, 1185 58, 1240 52 L 1240 160 Z"
          fill="#1E4635"
          fillOpacity={variant === 'hero-horizon' ? 0.42 : 0.16}
          style={shouldReduceMotion ? undefined : { y: farRidgeY }}
        />

        {/* Mid-far rolling ridge + warm golden sun-rim highlight */}
        <motion.g style={shouldReduceMotion ? undefined : { y: midRidgeY }}>
          <path
            d="M -40 160 L -40 106 C 65 98, 145 78, 248 84 C 350 90, 435 60, 545 66 C 645 72, 735 42, 845 48 C 940 53, 990 34, 1030 34 C 1105 34, 1170 68, 1240 62 L 1240 160 Z"
            fill="#1E4635"
            fillOpacity={variant === 'hero-horizon' ? 0.72 : 0.34}
          />
          <path
            d="M 180 86 C 310 88, 420 60, 545 66 C 645 72, 735 42, 845 48 C 940 53, 990 34, 1030 34 C 1090 34, 1145 56, 1205 62"
            fill="none"
            stroke={`url(#${sunRimGradId})`}
            strokeWidth="1.8"
            strokeLinecap="round"
          />
        </motion.g>

        {/* Drifting translucent mist band */}
        <motion.g
          animate={shouldReduceMotion ? undefined : { x: [-14, 16, -14] }}
          transition={
            shouldReduceMotion
              ? undefined
              : { duration: 19, repeat: Infinity, ease: 'easeInOut' }
          }
        >
          <ellipse cx="275" cy="78" rx="130" ry="10" fill="#FAF8F5" opacity="0.28" />
          <ellipse cx="755" cy="62" rx="155" ry="11" fill="#FAF8F5" opacity="0.24" />
        </motion.g>

        {/* Mid-foreground lush pine ridge + contour lines */}
        <motion.g style={shouldReduceMotion ? undefined : { y: foreRidgeY }}>
          <path
            d="M -40 160 L -40 120 C 85 114, 175 94, 295 100 C 405 106, 485 78, 595 84 C 705 90, 800 62, 915 70 C 1015 76, 1110 96, 1240 88 L 1240 160 Z"
            fill="#1E4635"
            fillOpacity="0.82"
          />
          <path
            d="M 10 124 C 125 112, 225 102, 330 108 C 445 114, 520 88, 625 94 C 745 100, 845 74, 965 82"
            fill="none"
            stroke="#FAF8F5"
            strokeOpacity="0.16"
            strokeWidth="1"
          />
        </motion.g>

        {/* Foreground Obsidian Pine ridge */}
        <path
          d="M -40 160 L -40 132 C 90 124, 195 112, 325 118 C 445 124, 540 104, 675 110 C 805 116, 925 94, 1065 104 C 1145 110, 1195 118, 1240 114 L 1240 160 Z"
          fill="#0B1F17"
        />

        {/* Seamless Warm Cream (#FAF8F5) bottom transition */}
        <rect x="0" y="148" width="1200" height="12" fill={`url(#${bottomFadeId})`} />
      </svg>

      {/* Safe-area trail, hiker, and waypoint layer: uses `meet` so no label ever clips on mobile or desktop */}
      <div
        className={`absolute inset-x-3 sm:inset-x-8 md:inset-x-12 inset-y-0 flex items-end ${
          variant === 'hero-horizon' ? 'pb-11 sm:pb-6 md:pb-8' : 'pb-2'
        }`}
      >
        <svg
          viewBox="0 0 800 120"
          preserveAspectRatio="xMidYMax meet"
          className="block w-full h-full max-w-5xl mx-auto overflow-visible"
        >
          <defs>
            <linearGradient id={trailGradId} x1="0%" y1="100%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="#1E4635" />
              <stop offset="50%" stopColor="#B8894A" />
              <stop offset="100%" stopColor="#C67D3B" />
            </linearGradient>

            <filter id={glowFilterId} x="-90%" y="-90%" width="280%" height="280%">
              <feGaussianBlur stdDeviation="2.6" result="blur" />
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

          {/* Faint guide route */}
          <path
            d={TRAIL_PATH}
            fill="none"
            stroke="#B8894A"
            strokeOpacity="0.38"
            strokeWidth="2"
            strokeDasharray="3 7"
            strokeLinecap="round"
          />

          {/* Animated gold-and-emerald trekking trail */}
          <path
            d={TRAIL_PATH}
            fill="none"
            stroke={`url(#${trailGradId})`}
            strokeWidth="3"
            strokeDasharray="4 7"
            strokeLinecap="round"
            mask={`url(#${maskId})`}
          />

          {/* Minimalist waypoints: Base Camp -> Cloud Ridge -> Summit */}
          <g className="font-label">
            <motion.g style={shouldReduceMotion ? undefined : { opacity: baseCampOpacity }}>
              <circle cx={BASE_CAMP.x} cy={BASE_CAMP.y} r="3.2" fill="#FAF8F5" stroke="#1E4635" strokeWidth="1.4" />
              <text
                x={BASE_CAMP.x}
                y={BASE_CAMP.y + 16}
                textAnchor="middle"
                fill="#FAF8F5"
                fillOpacity="0.96"
                fontSize="11"
                fontWeight="600"
                letterSpacing="0.08em"
              >
                BASE CAMP
              </text>
            </motion.g>

            <motion.g style={shouldReduceMotion ? undefined : { opacity: cloudRidgeOpacity }}>
              <circle cx={CLOUD_RIDGE.x} cy={CLOUD_RIDGE.y} r="3.2" fill="#FAF8F5" stroke="#B8894A" strokeWidth="1.4" />
              <text
                x={CLOUD_RIDGE.x}
                y={CLOUD_RIDGE.y - 12}
                textAnchor="middle"
                fill="#FAF8F5"
                fillOpacity="0.96"
                fontSize="11"
                fontWeight="600"
                letterSpacing="0.08em"
              >
                CLOUD RIDGE
              </text>
            </motion.g>

            <g transform={`translate(${SUMMIT.x}, ${SUMMIT.y})`}>
              <motion.g
                style={
                  shouldReduceMotion
                    ? undefined
                    : { scale: summitFlagScale, opacity: summitOpacity, transformBox: 'fill-box', transformOrigin: 'center bottom' }
                }
              >
                <line
                  x1="0"
                  y1="0"
                  x2="0"
                  y2="-17"
                  stroke="#FAF8F5"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                />
                <path d="M 0 -17 L 12 -11.5 L 0 -6 Z" fill="#C67D3B" />
                <circle cx="0" cy="0" r="3.2" fill="#B8894A" stroke="#FAF8F5" strokeWidth="1.1" />
                <text
                  x="0"
                  y="16"
                  textAnchor="middle"
                  fill="#FAF8F5"
                  fillOpacity="0.96"
                  fontSize="11"
                  fontWeight="600"
                  letterSpacing="0.08em"
                >
                  SUMMIT
                </text>
              </motion.g>
            </g>
          </g>

          {/* Articulated climbing hiker silhouette moving along the ridge trail */}
          <motion.g
            filter={`url(#${glowFilterId})`}
            style={{
              offsetPath: `path("${TRAIL_PATH}")`,
              offsetRotate: '0deg',
              offsetDistance: shouldReduceMotion ? '100%' : climberOffsetDistance,
            }}
          >
            <motion.g
              animate={shouldReduceMotion ? undefined : { y: [0, -1.4, 0] }}
              transition={
                shouldReduceMotion
                  ? undefined
                  : { duration: 0.9, repeat: Infinity, ease: 'easeInOut' }
              }
            >
              <circle cx="0" cy="-7" r="9" fill="#C67D3B" fillOpacity="0.24" />
              <circle cx="0.5" cy="-14.5" r="2.2" fill="#FAF8F5" />
              <rect x="-4" y="-11.5" width="3" height="5.5" rx="1" fill="#B8894A" />
              <path d="M -1.5 -11.5 L 2 -11.5 L 2.2 -5 L -1.2 -5 Z" fill="#C67D3B" />
              <path
                d="M -0.5 -5 L -3 1.5 M 1.5 -5 L 4 1"
                stroke="#FAF8F5"
                strokeWidth="1.5"
                strokeLinecap="round"
              />
              <path
                d="M 1.8 -9.5 L 5 -6 M 5 -7.5 L 5 1.5"
                stroke="#FAF8F5"
                strokeWidth="1.3"
                strokeLinecap="round"
              />
            </motion.g>
          </motion.g>
        </svg>
      </div>
    </div>
  );
}
