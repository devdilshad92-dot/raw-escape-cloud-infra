import { motion } from 'framer-motion';
import type { CategoryFilter, HeroContent, HeroSlide } from '../../types/landing';
import { HeroCarousel } from './HeroCarousel';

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

  const filterOptions: CategoryFilter[] = [
    { id: 'all', slug: 'all', label: allTripsLabel ?? '' },
    ...categories,
  ];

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
