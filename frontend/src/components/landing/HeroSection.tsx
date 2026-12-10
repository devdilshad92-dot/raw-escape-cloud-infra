import { motion, useReducedMotion } from 'framer-motion';
import type { CategoryFilter, HeroContent, HeroSlide } from '../../types/landing';
import { HeroCarousel } from './HeroCarousel';
import { useMotionPreset } from '../../hooks/useMotionPreset';

interface HeroSectionProps {
  hero: HeroContent | null;
  /** CMS hero carousel; when absent (older API) the single hero becomes one slide. */
  heroSlides?: HeroSlide[];
  /** Milliseconds per slide; 0 = no autoplay. */
  heroAutoplayMs?: number;
  categories: CategoryFilter[];
  activeCategory: string;
  isLoading: boolean;
  /** CMS toggle for the category filter pills; shown by default. */
  showCategoryPills?: boolean;
  onSelectCategory: (slug: string) => void;
  /** CMS label for the first ("all trips") pill. */
  allTripsLabel?: string;
}

/**
 * CMS hero carousel paired with animated category filter pills.
 */
export function HeroSection({
  hero,
  heroSlides,
  heroAutoplayMs = 0,
  categories,
  activeCategory,
  isLoading,
  onSelectCategory,
  showCategoryPills = true,
  allTripsLabel,
}: HeroSectionProps) {
  const slides: HeroSlide[] =
    heroSlides && heroSlides.length > 0
      ? heroSlides
      : hero
        ? [
            {
              id: 'hero',
              imageUrl: hero.imageUrl,
              imageAlt: hero.imageAlt,
              badgeText: '',
              headline: hero.headline,
              subheadline: hero.subheadline,
              primaryCtaLabel: hero.ctaLabel,
              primaryCtaHref: hero.ctaHref,
              secondaryCtaLabel: '',
              secondaryCtaHref: '',
            },
          ]
        : [];
  const autoplayMs = slides.length > 1 ? heroAutoplayMs : 0;

  const preset = useMotionPreset();
  const prefersReducedMotion = useReducedMotion() ?? false;
  const reduceMotion = prefersReducedMotion || preset === 'NONE';

  const filterOptions: CategoryFilter[] = [
    { id: 'all', slug: 'all', label: allTripsLabel ?? '' },
    ...categories,
  ];

  const handleCategoryClick = (slug: string) => {
    onSelectCategory(slug);
    const target = document.getElementById('upcoming-treks-heading');
    target?.scrollIntoView?.({
      behavior: reduceMotion ? 'auto' : 'smooth',
      block: 'start',
    });
  };

  return (
    <section aria-label="Featured expedition" className="flex flex-col gap-gutter-lg">
      {isLoading && slides.length === 0 ? (
        <div
          aria-label="Loading featured banner"
          className="-mx-page-margin md:mx-0 md:rounded-2xl bg-surface-container animate-pulse min-h-[80dvh] sm:min-h-[420px] sm:aspect-[16/10] md:aspect-[21/9] md:min-h-[460px]"
        />
      ) : (
        <HeroCarousel slides={slides} autoplayMs={autoplayMs} />
      )}

      {showCategoryPills && categories.length > 0 ? (
        <div role="group" aria-label="Filter expeditions" className="flex flex-wrap items-center gap-gutter-sm">
          {filterOptions.map((option) => {
            const isSelected = activeCategory === option.slug;
            return (
              <motion.button
                key={option.id}
                type="button"
                aria-pressed={isSelected}
                whileTap={reduceMotion ? undefined : { scale: 0.96 }}
                onClick={() => handleCategoryClick(option.slug)}
                className={
                  isSelected
                    ? 'relative inline-flex items-center justify-center px-gutter-lg py-gutter-sm rounded-full text-on-secondary font-label text-label-lg shrink-0 transition-colors duration-state-change ease-state-change'
                    : 'relative inline-flex items-center justify-center px-gutter-lg py-gutter-sm rounded-full bg-surface-container-low text-on-surface border border-outline-variant font-label text-label-lg shrink-0 hover:bg-surface-container transition-colors duration-state-change ease-state-change'
                }
              >
                {isSelected && (
                  <motion.span
                    layoutId={reduceMotion ? undefined : 'hero-category-pill-active'}
                    transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                    aria-hidden="true"
                    className="absolute inset-0 rounded-full bg-secondary shadow-sm"
                  />
                )}
                <span className="relative z-10">{option.label}</span>
              </motion.button>
            );
          })}
        </div>
      ) : null}
    </section>
  );
}
