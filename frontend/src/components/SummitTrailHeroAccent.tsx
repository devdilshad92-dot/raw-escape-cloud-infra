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
 * Organic trekking trail curving from Base Camp (left foothills) over
 * Cloud Ridge to the Summit peak (upper right) in the 1200x140 SVG canvas.
 */
const TRAIL_PATH =
  'M 120 118 C 250 112, 345 86, 455 90 C 525 93, 548 76, 585 78 C 705 84, 800 50, 900 44 C 955 40, 988 32, 1022 30';

const BASE_CAMP = { x: 120, y: 118 };
const CLOUD_RIDGE = { x: 585, y: 78 };
const SUMMIT = { x: 1022, y: 30 };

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

  const heightClass =
    variant === 'hero-horizon'
      ? 'h-16 sm:h-24 md:h-28'
      : 'h-24 sm:h-32 md:h-40';

  return (
    <div
      ref={containerRef}
      aria-hidden="true"
      data-testid="summit-trail-hero-accent"
      data-variant={variant}
      className={`relative w-full overflow-hidden select-none pointer-events-none ${className}`.trim()}
    >
      <svg
        viewBox="0 0 1200 140"
        preserveAspectRatio="xMidYMid slice"
        className={`block w-full ${heightClass}`}
      >
        <defs>
          <linearGradient id={trailGradId} x1="0%" y1="100%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#1E4635" />
            <stop offset="50%" stopColor="#B8894A" />
            <stop offset="100%" stopColor="#C67D3B" />
          </linearGradient>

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

        {variant === 'standalone' && <rect width="1200" height="140" fill="#FAF8F5" />}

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
          d="M -40 140 L -40 92 C 50 84, 130 58, 225 64 C 320 70, 395 40, 505 46 C 605 52, 675 30, 785 38 C 885 45, 960 24, 1045 28 C 1130 32, 1185 54, 1240 48 L 1240 140 Z"
          fill="#1E4635"
          fillOpacity={variant === 'hero-horizon' ? 0.42 : 0.16}
          style={shouldReduceMotion ? undefined : { y: farRidgeY }}
        />

        {/* Mid-far rolling ridge + warm golden sun-rim highlight */}
        <motion.g style={shouldReduceMotion ? undefined : { y: midRidgeY }}>
          <path
            d="M -40 140 L -40 102 C 65 94, 145 74, 248 80 C 350 86, 435 56, 545 62 C 645 68, 735 38, 845 44 C 940 49, 990 30, 1030 30 C 1105 30, 1170 64, 1240 58 L 1240 140 Z"
            fill="#1E4635"
            fillOpacity={variant === 'hero-horizon' ? 0.72 : 0.34}
          />
          <path
            d="M 180 82 C 310 84, 420 56, 545 62 C 645 68, 735 38, 845 44 C 940 49, 990 30, 1030 30 C 1090 30, 1145 52, 1205 58"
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
          <ellipse cx="275" cy="74" rx="130" ry="10" fill="#FAF8F5" opacity="0.28" />
          <ellipse cx="755" cy="58" rx="155" ry="11" fill="#FAF8F5" opacity="0.24" />
        </motion.g>

        {/* Mid-foreground lush pine ridge + contour lines */}
        <motion.g style={shouldReduceMotion ? undefined : { y: foreRidgeY }}>
          <path
            d="M -40 140 L -40 116 C 85 110, 175 90, 295 96 C 405 102, 485 74, 595 80 C 705 86, 800 58, 915 66 C 1015 72, 1110 92, 1240 84 L 1240 140 Z"
            fill="#1E4635"
            fillOpacity="0.82"
          />
          <path
            d="M 10 120 C 125 108, 225 98, 330 104 C 445 110, 520 84, 625 90 C 745 96, 845 70, 965 78"
            fill="none"
            stroke="#FAF8F5"
            strokeOpacity="0.16"
            strokeWidth="1"
          />
        </motion.g>

        {/* Foreground Obsidian Pine ridge */}
        <path
          d="M -40 140 L -40 128 C 90 120, 195 108, 325 114 C 445 120, 540 100, 675 106 C 805 112, 925 90, 1065 100 C 1145 106, 1195 114, 1240 110 L 1240 140 Z"
          fill="#0B1F17"
        />

        {/* Faint guide route */}
        <path
          d={TRAIL_PATH}
          fill="none"
          stroke="#B8894A"
          strokeOpacity="0.32"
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
          <circle cx={BASE_CAMP.x} cy={BASE_CAMP.y} r="3" fill="#FAF8F5" stroke="#1E4635" strokeWidth="1.4" />
          <text
            x={BASE_CAMP.x}
            y={BASE_CAMP.y + 13}
            textAnchor="middle"
            fill="#FAF8F5"
            fillOpacity="0.92"
            fontSize="9.5"
            letterSpacing="0.08em"
          >
            BASE CAMP
          </text>

          <circle cx={CLOUD_RIDGE.x} cy={CLOUD_RIDGE.y} r="3" fill="#FAF8F5" stroke="#B8894A" strokeWidth="1.4" />
          <text
            x={CLOUD_RIDGE.x}
            y={CLOUD_RIDGE.y - 10}
            textAnchor="middle"
            fill="#FAF8F5"
            fillOpacity="0.9"
            fontSize="9.5"
            letterSpacing="0.08em"
          >
            CLOUD RIDGE
          </text>

          <motion.g
            transform={`translate(${SUMMIT.x}, ${SUMMIT.y})`}
            style={shouldReduceMotion ? undefined : { scale: summitFlagScale }}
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
              y="14"
              textAnchor="middle"
              fill="#FAF8F5"
              fillOpacity="0.95"
              fontSize="9.5"
              letterSpacing="0.08em"
            >
              SUMMIT
            </text>
          </motion.g>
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
            {/* Subtle warm aura behind hiker */}
            <circle cx="0" cy="-7" r="9" fill="#C67D3B" fillOpacity="0.24" />
            {/* Head */}
            <circle cx="0.5" cy="-14.5" r="2.2" fill="#FAF8F5" />
            {/* Backpack */}
            <rect x="-4" y="-11.5" width="3" height="5.5" rx="1" fill="#B8894A" />
            {/* Torso */}
            <path d="M -1.5 -11.5 L 2 -11.5 L 2.2 -5 L -1.2 -5 Z" fill="#C67D3B" />
            {/* Striding legs */}
            <path
              d="M -0.5 -5 L -3 1.5 M 1.5 -5 L 4 1"
              stroke="#FAF8F5"
              strokeWidth="1.5"
              strokeLinecap="round"
            />
            {/* Arm & trekking pole */}
            <path
              d="M 1.8 -9.5 L 5 -6 M 5 -7.5 L 5 1.5"
              stroke="#FAF8F5"
              strokeWidth="1.3"
              strokeLinecap="round"
            />
          </motion.g>
        </motion.g>

        {/* Seamless Warm Cream (#FAF8F5) bottom transition */}
        <rect x="0" y="124" width="1200" height="16" fill={`url(#${bottomFadeId})`} />
      </svg>
    </div>
  );
}
