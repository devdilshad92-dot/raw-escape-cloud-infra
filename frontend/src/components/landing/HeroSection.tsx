import { motion } from 'framer-motion';
import type { CategoryFilter, HeroContent } from '../../types/landing';
import { ArrowDownIcon } from '../common/Icons';
import { SURFACE_ENTER_TRANSITION } from '../../styles/motion';

interface HeroSectionProps {
  hero: HeroContent | null;
  categories: CategoryFilter[];
  activeCategory: string;
  isLoading: boolean;
  /** CMS toggle for the category filter pills; shown by default. */
  showCategoryPills?: boolean;
  onSelectCategory: (slug: string) => void;
}

/**
 * Dynamic CMS hero banner paired with animated category filter pills.
 */
export function HeroSection({
  hero,
  categories,
  activeCategory,
  isLoading,
  onSelectCategory,
  showCategoryPills = true,
}: HeroSectionProps) {
  const filterOptions: CategoryFilter[] = [
    { id: 'all', slug: 'all', label: 'All Trips' },
    ...categories,
  ];

  return (
    <section aria-label="Featured expedition" className="flex flex-col gap-gutter-lg">
      {isLoading && !hero ? (
        <div
          aria-label="Loading featured banner"
          className="rounded-xl bg-surface-container animate-pulse aspect-[4/3] md:aspect-[21/9]"
        />
      ) : hero ? (
        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={SURFACE_ENTER_TRANSITION}
          className="relative rounded-xl overflow-hidden bg-primary aspect-[4/3] md:aspect-[21/9]"
        >
          <img
            src={hero.imageUrl}
            alt={hero.imageAlt}
            className="w-full h-full object-cover"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-primary via-primary/50 to-transparent" />
          <div className="absolute inset-x-0 bottom-0 p-gutter-lg md:p-section flex flex-col md:flex-row md:items-end justify-between gap-gutter-md">
            <div className="flex flex-col gap-gutter-xs max-w-2xl">
              <h1 className="font-display text-display-lg-mobile md:text-display-lg text-on-primary text-balance">
                {hero.headline}
              </h1>
              <p className="font-body text-body-md text-on-primary/90 text-pretty">
                {hero.subheadline}
              </p>
            </div>
            {hero.ctaLabel && hero.ctaHref ? (
              <a
                href={hero.ctaHref}
                className="inline-flex items-center justify-center gap-gutter-sm w-full sm:w-auto px-gutter-xl min-h-[48px] rounded-md bg-secondary text-on-secondary font-label text-label-lg hover:bg-surface hover:text-primary transition-colors duration-state-change ease-state-change shrink-0"
              >
                <span>{hero.ctaLabel}</span>
                <ArrowDownIcon className="w-5 h-5" />
              </a>
            ) : null}
          </div>
        </motion.div>
      ) : null}

      {showCategoryPills && categories.length > 0 ? (
        <div role="group" aria-label="Filter expeditions" className="flex flex-wrap items-center gap-gutter-sm">
          {filterOptions.map((option) => {
            const isSelected = activeCategory === option.slug;
            return (
              <motion.button
                key={option.id}
                type="button"
                aria-pressed={isSelected}
                whileTap={{ scale: 0.96 }}
                onClick={() => onSelectCategory(option.slug)}
                className={
                  isSelected
                    ? 'inline-flex items-center justify-center px-gutter-lg py-gutter-sm rounded-full bg-secondary text-on-secondary font-label text-label-lg shrink-0 transition-colors duration-state-change ease-state-change'
                    : 'inline-flex items-center justify-center px-gutter-lg py-gutter-sm rounded-full bg-surface-container-low text-on-surface border border-outline-variant font-label text-label-lg shrink-0 hover:bg-surface-container transition-colors duration-state-change ease-state-change'
                }
              >
                {option.label}
              </motion.button>
            );
          })}
        </div>
      ) : null}
    </section>
  );
}
