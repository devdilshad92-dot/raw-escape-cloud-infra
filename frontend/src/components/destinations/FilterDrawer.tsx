import { MD_UP, useMediaQuery } from '../../hooks/useMediaQuery';
import { AnimatePresence, motion } from 'framer-motion';
import { useEffect, useState } from 'react';
import { useEscapeKey } from '../../hooks/useEscapeKey';
import { SURFACE_ENTER_TRANSITION, SURFACE_EXIT_TRANSITION } from '../../styles/motion';
import { CloseIcon } from '../common/Icons';

export type DurationFilterOption = 'all' | '1-3' | '4-6' | '7+';

export interface CatalogFilters {
  difficulty: string;
  durationRange: DurationFilterOption;
  minPrice?: number;
  maxPrice?: number;
}

interface FilterDrawerProps {
  isOpen: boolean;
  filters: CatalogFilters;
  difficulties: string[];
  onApply: (next: CatalogFilters) => void;
  onReset: () => void;
  onClose: () => void;
}

const DURATION_OPTIONS: Array<{ value: DurationFilterOption; label: string }> = [
  { value: 'all', label: 'Any duration' },
  { value: '1-3', label: '1–3 Days (Weekend)' },
  { value: '4-6', label: '4–6 Days (Mid-length)' },
  { value: '7+', label: '7+ Days (Expedition)' },
];

/**
 * Right slide-over filter drawer for difficulty, duration, and price range controls.
 */
export function FilterDrawer({
  isOpen,
  filters,
  difficulties,
  onApply,
  onReset,
  onClose,
}: FilterDrawerProps) {
  const isDesktop = useMediaQuery(MD_UP);
  const [difficulty, setDifficulty] = useState(filters.difficulty);
  const [durationRange, setDurationRange] = useState<DurationFilterOption>(filters.durationRange);
  const [minPriceText, setMinPriceText] = useState(
    filters.minPrice !== undefined ? String(filters.minPrice) : '',
  );
  const [maxPriceText, setMaxPriceText] = useState(
    filters.maxPrice !== undefined ? String(filters.maxPrice) : '',
  );
  const [validationError, setValidationError] = useState<string | null>(null);

  useEscapeKey(isOpen, onClose);

  useEffect(() => {
    if (isOpen) {
      setDifficulty(filters.difficulty);
      setDurationRange(filters.durationRange);
      setMinPriceText(filters.minPrice !== undefined ? String(filters.minPrice) : '');
      setMaxPriceText(filters.maxPrice !== undefined ? String(filters.maxPrice) : '');
      setValidationError(null);
    }
  }, [isOpen, filters]);

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    const parsedMin = minPriceText.trim() ? Number(minPriceText.trim()) : undefined;
    const parsedMax = maxPriceText.trim() ? Number(maxPriceText.trim()) : undefined;

    if (parsedMin !== undefined && (Number.isNaN(parsedMin) || parsedMin < 0)) {
      setValidationError('Minimum price must be zero or greater.');
      return;
    }
    if (parsedMax !== undefined && (Number.isNaN(parsedMax) || parsedMax < 0)) {
      setValidationError('Maximum price must be zero or greater.');
      return;
    }
    if (parsedMin !== undefined && parsedMax !== undefined && parsedMin > parsedMax) {
      setValidationError('Minimum price cannot exceed maximum price.');
      return;
    }

    setValidationError(null);
    onApply({
      difficulty,
      durationRange,
      minPrice: parsedMin,
      maxPrice: parsedMax,
    });
    onClose();
  };

  const handleReset = () => {
    setDifficulty('all');
    setDurationRange('all');
    setMinPriceText('');
    setMaxPriceText('');
    setValidationError(null);
    onReset();
    onClose();
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <div className="fixed inset-0 z-50 flex items-end md:items-stretch md:justify-end">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={SURFACE_ENTER_TRANSITION}
            onClick={onClose}
            aria-hidden="true"
            className="fixed inset-0 bg-scrim/50 backdrop-blur-sm"
          />

          <motion.aside
            role="dialog"
            aria-modal="true"
            aria-labelledby="filter-drawer-heading"
            initial={isDesktop ? { x: '100%' } : { y: '100%' }}
            animate={isDesktop ? { x: 0 } : { y: 0 }}
            exit={{
              ...(isDesktop ? { x: '100%' } : { y: '100%' }),
              transition: SURFACE_EXIT_TRANSITION,
            }}
            transition={SURFACE_ENTER_TRANSITION}
            // Bottom sheet on phones, right-hand drawer from md up.
            className="relative z-10 w-full max-h-[88dvh] rounded-t-3xl border-t md:max-w-md md:h-full md:max-h-none md:rounded-none md:border-t-0 md:border-l bg-surface border-outline-variant shadow-2xl flex flex-col pb-[env(safe-area-inset-bottom)] md:pb-0"
          >
            <div aria-hidden="true" className="md:hidden flex justify-center pt-3 pb-1 shrink-0">
              <span className="h-1.5 w-10 rounded-full bg-stone-300" />
            </div>
            <header className="px-gutter-lg py-gutter-lg border-b border-outline-variant flex items-center justify-between gap-gutter-md">
              <div>
                <h2 id="filter-drawer-heading" className="font-headline text-title-lg text-on-surface">
                  Filter Expeditions
                </h2>
                <p className="font-body text-body-sm text-on-surface-variant">
                  Refine treks by difficulty, trip length, and budget.
                </p>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close filters"
                className="w-10 h-10 rounded-full flex items-center justify-center text-on-surface-variant hover:bg-surface-container transition-colors"
              >
                <CloseIcon className="w-5 h-5" />
              </button>
            </header>

            <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-gutter-lg flex flex-col gap-gutter-xl">
              <fieldset className="flex flex-col gap-gutter-sm">
                <legend className="font-label text-label-lg text-on-surface mb-gutter-xs">
                  Difficulty Grade
                </legend>
                <div className="flex flex-wrap gap-gutter-xs">
                  <button
                    type="button"
                    onClick={() => setDifficulty('all')}
                    className={
                      difficulty === 'all'
                        ? 'px-gutter-md py-gutter-xs rounded-full bg-primary text-on-primary font-label text-label-md'
                        : 'px-gutter-md py-gutter-xs rounded-full bg-surface-container text-on-surface hover:bg-surface-container-high font-label text-label-md'
                    }
                  >
                    All Grades
                  </button>
                  {difficulties.map((level) => {
                    const isSelected = difficulty.toLowerCase() === level.toLowerCase();
                    return (
                      <button
                        key={level}
                        type="button"
                        onClick={() => setDifficulty(level)}
                        className={
                          isSelected
                            ? 'px-gutter-md py-gutter-xs rounded-full bg-primary text-on-primary font-label text-label-md'
                            : 'px-gutter-md py-gutter-xs rounded-full bg-surface-container text-on-surface hover:bg-surface-container-high font-label text-label-md'
                        }
                      >
                        {level}
                      </button>
                    );
                  })}
                </div>
              </fieldset>

              <fieldset className="flex flex-col gap-gutter-sm">
                <legend className="font-label text-label-lg text-on-surface mb-gutter-xs">
                  Duration
                </legend>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-xs">
                  {DURATION_OPTIONS.map((option) => {
                    const isSelected = durationRange === option.value;
                    return (
                      <button
                        key={option.value}
                        type="button"
                        onClick={() => setDurationRange(option.value)}
                        className={
                          isSelected
                            ? 'px-gutter-md py-gutter-sm rounded-md border border-primary bg-primary-container text-on-primary-container font-label text-label-md text-left'
                            : 'px-gutter-md py-gutter-sm rounded-md border border-outline-variant bg-surface-container-low text-on-surface hover:bg-surface-container font-label text-label-md text-left'
                        }
                      >
                        {option.label}
                      </button>
                    );
                  })}
                </div>
              </fieldset>

              <fieldset className="flex flex-col gap-gutter-sm">
                <legend className="font-label text-label-lg text-on-surface mb-gutter-xs">
                  Price Range (INR)
                </legend>
                <div className="grid grid-cols-2 gap-gutter-md">
                  <label className="flex flex-col gap-gutter-xs">
                    <span className="font-body text-body-sm text-on-surface-variant">Min (₹)</span>
                    <input
                      type="number"
                      min={0}
                      inputMode="numeric"
                      placeholder="e.g. 2000"
                      value={minPriceText}
                      onChange={(e) => setMinPriceText(e.target.value)}
                      className="px-gutter-md min-h-[44px] rounded-md border border-outline bg-surface-container-low font-mono text-body-md text-on-surface"
                    />
                  </label>
                  <label className="flex flex-col gap-gutter-xs">
                    <span className="font-body text-body-sm text-on-surface-variant">Max (₹)</span>
                    <input
                      type="number"
                      min={0}
                      inputMode="numeric"
                      placeholder="e.g. 15000"
                      value={maxPriceText}
                      onChange={(e) => setMaxPriceText(e.target.value)}
                      className="px-gutter-md min-h-[44px] rounded-md border border-outline bg-surface-container-low font-mono text-body-md text-on-surface"
                    />
                  </label>
                </div>
                {validationError && (
                  <p role="alert" className="font-body text-body-sm text-error">
                    {validationError}
                  </p>
                )}
              </fieldset>

              <footer className="mt-auto pt-gutter-lg border-t border-outline-variant flex items-center gap-gutter-sm">
                <button
                  type="button"
                  onClick={handleReset}
                  className="flex-1 min-h-[48px] px-gutter-md rounded-md border border-outline bg-surface text-on-surface font-label text-label-lg hover:bg-surface-container transition-colors"
                >
                  Reset
                </button>
                <button
                  type="submit"
                  className="flex-1 min-h-[48px] px-gutter-md rounded-md bg-primary text-on-primary font-label text-label-lg hover:bg-primary/90 transition-colors"
                >
                  Apply Filters
                </button>
              </footer>
            </form>
          </motion.aside>
        </div>
      )}
    </AnimatePresence>
  );
}
