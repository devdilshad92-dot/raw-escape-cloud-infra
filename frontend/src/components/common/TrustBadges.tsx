import { motion, useReducedMotion } from 'framer-motion';
import { CheckCircleIcon } from './Icons';
import { CountUpText } from '../motion/CountUpText';
import { useMotionPreset } from '../../hooks/useMotionPreset';

interface TrustBadgesProps {
  /** CMS-managed labels from site settings, in display order. */
  badges: string[] | null | undefined;
  className?: string;
}

/**
 * Compact strip of CMS-managed trust labels. Renders nothing when none are configured.
 */
export function TrustBadges({ badges, className = '' }: TrustBadgesProps) {
  const items = (badges ?? []).filter((badge) => badge.trim().length > 0);
  const preset = useMotionPreset();
  const prefersReducedMotion = useReducedMotion() ?? false;
  const reduceMotion = prefersReducedMotion || preset === 'NONE';
  if (items.length === 0) return null;

  return (
    <section aria-label="Why travel with us" className={className}>
      <ul className="grid grid-cols-2 sm:flex sm:flex-wrap gap-2 sm:gap-gutter-sm">
        {items.map((badge, index) => (
          <motion.li
            key={badge}
            initial={reduceMotion ? false : { opacity: 0, y: 18 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{
              duration: reduceMotion ? 0 : 0.5,
              delay: reduceMotion ? 0 : 0.28 + Math.min(index, 6) * 0.06,
              ease: [0.22, 1, 0.36, 1],
            }}
            className="inline-flex items-center gap-1.5 sm:gap-gutter-xs px-3 sm:px-gutter-md py-1.5 sm:py-gutter-xs rounded-full bg-surface-container-lowest border border-stone-200/70 shadow-card font-label text-xs sm:text-label-md text-on-surface"
          >
            <CheckCircleIcon className="w-4 h-4 text-primary shrink-0" />
            <CountUpText text={badge} />
          </motion.li>
        ))}
      </ul>
    </section>
  );
}
