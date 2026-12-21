import { AnimatePresence, motion } from 'framer-motion';
import { SlidersHorizontal } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { BatchDiscovery, TripBatchCardData } from '../../types/landing';
import { useEscapeKey } from '../../hooks/useEscapeKey';
import { SURFACE_ENTER_TRANSITION, SURFACE_EXIT_TRANSITION } from '../../styles/motion';
import {
  applyBatchFilters,
  formatDay,
  monthOptions,
  NO_BATCH_FILTERS,
  valueOptions,
  type BatchFilters,
  type FilterOption,
} from '../../utils/batchFilters';
import { CloseIcon } from '../common/Icons';
import { TripBatchCard } from './TripBatchCard';
import { EditorialHeading } from '../common/EditorialHeading';

interface UpcomingBatchesSectionProps {
  batches: TripBatchCardData[];
  isLoading: boolean;
  error: string | null;
  onRetry: () => void;
  onReserve?: (batch: TripBatchCardData) => void;
  /** CMS controls: which filters show, labels, freshness badge, card buttons. */
  discovery?: BatchDiscovery | null;
  batchesUpdatedAt?: string | null;
  whatsappUrl?: string | null;
  siteTitle?: string | null;
  /** Optional device-local saved trip helpers. */
  isSaved?: (tripSlug: string) => boolean;
  onToggleSave?: (tripSlug: string) => void;
}

function FilterSelect({
  id,
  label,
  anyLabel,
  value,
  options,
  onChange,
}: {
  id: string;
  label: string;
  anyLabel: string;
  value: string;
  options: FilterOption[];
  onChange: (value: string) => void;
}) {
  return (
    <label htmlFor={id} className="flex flex-col gap-1 min-w-0">
      <span className="font-label text-label-sm text-on-surface-variant">{label}</span>
      <select
        id={id}
        name={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="min-h-[44px] w-full rounded-md border border-outline-variant bg-surface px-gutter-md font-body text-base sm:text-body-md text-on-surface"
      >
        <option value="">{anyLabel}</option>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  );
}

/**
 * Upcoming trip batches grid with explicit loading, error, and empty states.
 */
export function UpcomingBatchesSection({
  batches,
  isLoading,
  error,
  onRetry,
  onReserve,
  discovery,
  batchesUpdatedAt,
  whatsappUrl,
  siteTitle,
  isSaved,
  onToggleSave,
}: UpcomingBatchesSectionProps) {
  const [filters, setFilters] = useState<BatchFilters>(NO_BATCH_FILTERS);
  const [onlyAvailable, setOnlyAvailable] = useState(false);
  const [isSheetOpen, setIsSheetOpen] = useState(false);
  const [isSectionInView, setIsSectionInView] = useState(false);
  const [areControlsOutOfView, setAreControlsOutOfView] = useState(false);
  const sectionRef = useRef<HTMLElement>(null);
  const controlsSentinelRef = useRef<HTMLDivElement>(null);
  useEscapeKey(isSheetOpen, () => setIsSheetOpen(false));

  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') return undefined;
    const sectionEl = sectionRef.current;
    const sentinelEl = controlsSentinelRef.current;
    if (!sectionEl || !sentinelEl) return undefined;

    const sectionObserver = new IntersectionObserver(
      (entries) => setIsSectionInView(entries.some((e) => e.isIntersecting)),
      { threshold: 0.02 },
    );
    const sentinelObserver = new IntersectionObserver(
      (entries) => setAreControlsOutOfView(!entries.some((e) => e.isIntersecting)),
      { rootMargin: '-72px 0px 0px 0px', threshold: 0 },
    );
    sectionObserver.observe(sectionEl);
    sentinelObserver.observe(sentinelEl);
    return () => {
      sectionObserver.disconnect();
      sentinelObserver.disconnect();
    };
  }, [isLoading]);

  const months = useMemo(() => monthOptions(batches), [batches]);
  const monthCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const batch of batches) {
      const m = batch.startDate?.slice(0, 7);
      if (m) counts[m] = (counts[m] ?? 0) + 1;
    }
    return counts;
  }, [batches]);
  const regions = useMemo(() => valueOptions(batches, 'region'), [batches]);
  const difficulties = useMemo(() => valueOptions(batches, 'difficulty'), [batches]);
  const visible = useMemo(() => {
    const base = applyBatchFilters(batches, filters);
    return onlyAvailable ? base.filter((b) => !b.bookingClosed && b.seatsLeft > 0) : base;
  }, [batches, filters, onlyAvailable]);
  const setFilter = (field: keyof BatchFilters) => (value: string) =>
    setFilters((prev) => ({ ...prev, [field]: value }));
  const activeFilterCount =
    Number(Boolean(filters.month)) +
    Number(Boolean(filters.region)) +
    Number(Boolean(filters.difficulty)) +
    Number(onlyAvailable);
  const hasActiveFilters = activeFilterCount > 0;
  const clearFilters = () => {
    setFilters(NO_BATCH_FILTERS);
    setOnlyAvailable(false);
  };
  const activeMonthLabel = months.find((m) => m.value === filters.month)?.label ?? 'All months';

  // A filter shows only when the CMS enables it and there is more than one choice.
  const filterControls = discovery
    ? [
        discovery.showMonthFilter &&
          months.length > 1 && {
            field: 'month' as const,
            label: discovery.monthFilterLabel,
            options: months,
          },
        discovery.showRegionFilter &&
          regions.length > 1 && {
            field: 'region' as const,
            label: discovery.regionFilterLabel,
            options: regions,
          },
        discovery.showDifficultyFilter &&
          difficulties.length > 1 && {
            field: 'difficulty' as const,
            label: discovery.difficultyFilterLabel,
            options: difficulties,
          },
      ].filter((control) => control !== false)
    : [];

  const countLabel = visible.length === 1 ? '1 active trek' : `${visible.length} active treks`;

  return (
    <section
      ref={sectionRef}
      id="upcoming-batches"
      aria-labelledby="upcoming-treks-heading"
      className="flex flex-col gap-gutter-lg scroll-mt-28"
    >
      <div className="flex flex-wrap items-end justify-between gap-gutter-sm">
        <div id="upcoming-treks-heading-wrap" className="scroll-mt-28">
          <EditorialHeading id="upcoming-treks-heading" eyebrow="Departures" text="Upcoming Batches" className="scroll-mt-28" />
        </div>
        <span className="font-mono text-mono-sm text-on-surface-variant tabular-nums">
          {isLoading ? 'Loading...' : countLabel}
        </span>
      </div>

      {discovery?.showFreshnessBadge && batchesUpdatedAt && !isLoading && (
        <p
          data-testid="batches-freshness"
          className="self-start inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-xs rounded-full bg-surface-container-low border border-outline-variant font-mono text-mono-sm text-on-surface-variant"
        >
          <span className="w-2 h-2 rounded-full bg-success" aria-hidden="true" />
          {discovery.freshnessLabel} {formatDay(batchesUpdatedAt)}
        </p>
      )}

      <div ref={controlsSentinelRef} className="flex flex-col gap-gutter-md">
      {months.length > 1 && !isLoading && !error && (
        <div
          role="group"
          aria-label="Explore departures by month"
          className="scrollbar-none -mx-page-margin px-page-margin flex flex-nowrap overflow-x-auto snap-x snap-mandatory scroll-px-page-margin sm:mx-0 sm:px-0 sm:flex-wrap gap-gutter-xs"
        >
          <button
            type="button"
            aria-pressed={filters.month === ''}
            onClick={() => setFilter('month')('')}
            className={`snap-start shrink-0 inline-flex items-center gap-1.5 min-h-[44px] px-gutter-md rounded-full border font-label text-label-sm transition-colors ${
              filters.month === ''
                ? 'border-primary bg-primary text-on-primary'
                : 'border-outline-variant bg-surface-container-lowest text-on-surface hover:border-secondary'
            }`}
          >
            <span>All months</span>
            <span className="font-mono text-mono-sm tabular-nums opacity-80">{batches.length}</span>
          </button>
          {months.map((option) => {
            const isSelected = filters.month === option.value;
            return (
              <button
                key={option.value}
                type="button"
                aria-pressed={isSelected}
                onClick={() => setFilter('month')(isSelected ? '' : option.value)}
                className={`snap-start shrink-0 inline-flex items-center gap-1.5 min-h-[44px] px-gutter-md rounded-full border font-label text-label-sm transition-colors ${
                  isSelected
                    ? 'border-primary bg-primary text-on-primary'
                    : 'border-outline-variant bg-surface-container-lowest text-on-surface hover:border-secondary'
                }`}
              >
                <span>{option.label}</span>
                <span className="font-mono text-mono-sm tabular-nums opacity-80">
                  {monthCounts[option.value] ?? 0}
                </span>
              </button>
            );
          })}
        </div>
      )}

      {discovery && filterControls.length > 0 && !isLoading && !error && (
        <div role="group" aria-label="Filter upcoming batches" className="grid grid-cols-2 sm:flex sm:flex-wrap items-end gap-gutter-sm">
          {filterControls.map((control) => (
            <FilterSelect
              key={control.field}
              id={`batch-filter-${control.field}`}
              label={control.label}
              anyLabel={discovery.anyOptionLabel}
              value={filters[control.field]}
              options={control.options}
              onChange={setFilter(control.field)}
            />
          ))}
          <button
            type="button"
            aria-pressed={onlyAvailable}
            onClick={() => setOnlyAvailable((prev) => !prev)}
            className={`min-h-[44px] px-gutter-md rounded-md border font-label text-label-sm transition-colors ${
              onlyAvailable
                ? 'border-primary bg-primary-container/40 text-on-surface'
                : 'border-outline-variant bg-surface text-on-surface-variant hover:border-secondary'
            }`}
          >
            Available seats only
          </button>
          {hasActiveFilters && (
            <button
              type="button"
              onClick={clearFilters}
              className="min-h-[44px] px-gutter-sm font-label text-label-sm text-secondary underline underline-offset-4 hover:text-primary"
            >
              Clear filters
            </button>
          )}
        </div>
      )}
      </div>

      {/* Compact mobile sticky discovery strip shown only while browsing past the top filters */}
      {!isLoading && !error && (months.length > 1 || filterControls.length > 0) && isSectionInView && areControlsOutOfView && (
        <div
          aria-label="Active batch filters"
          className="md:hidden fixed top-[4.5rem] inset-x-4 z-30 flex items-center justify-between gap-2 px-3 py-1.5 rounded-full bg-surface border border-champagne/35 shadow-glass"
        >
          <span className="font-label text-label-sm text-on-surface truncate">
            {activeMonthLabel} · {visible.length} {visible.length === 1 ? 'trek' : 'treks'}
          </span>
          <button
            type="button"
            onClick={() => setIsSheetOpen(true)}
            className="inline-flex items-center gap-1.5 min-h-[36px] px-3 rounded-full bg-primary text-on-primary font-label text-label-sm shrink-0"
          >
            <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Filters{activeFilterCount > 0 ? ` (${activeFilterCount})` : ''}</span>
          </button>
        </div>
      )}

      {/* Mobile Filter Bottom Sheet */}
      <AnimatePresence>
        {isSheetOpen && (
          <div className="md:hidden fixed inset-0 z-[70] flex items-end">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={SURFACE_EXIT_TRANSITION}
              onClick={() => setIsSheetOpen(false)}
              className="fixed inset-0 bg-primary/45"
              aria-hidden="true"
            />
            <motion.div
              role="dialog"
              aria-modal="true"
              aria-label="Find your escape"
              initial={{ y: '100%' }}
              animate={{ y: 0 }}
              exit={{ y: '100%' }}
              transition={SURFACE_ENTER_TRANSITION}
              className="relative z-10 w-full max-h-[85dvh] overflow-y-auto rounded-t-3xl bg-surface text-on-surface border-t border-outline-variant p-gutter-lg pt-2 pb-[max(1.5rem,env(safe-area-inset-bottom))] flex flex-col gap-gutter-md shadow-2xl"
            >
              <div aria-hidden="true" className="flex justify-center pt-1">
                <span className="h-1.5 w-10 rounded-full bg-stone-300" />
              </div>
              <header className="flex items-center justify-between border-b border-outline-variant pb-gutter-sm">
                <h3 className="font-headline text-title-lg text-on-surface">Find your escape</h3>
                <button
                  type="button"
                  aria-label="Close filters"
                  onClick={() => setIsSheetOpen(false)}
                  className="inline-flex h-11 w-11 items-center justify-center rounded-full bg-surface-container-low text-on-surface"
                >
                  <CloseIcon className="h-5 w-5" />
                </button>
              </header>

              {months.length > 1 && (
                <div className="flex flex-col gap-2">
                  <span className="font-label text-label-sm uppercase tracking-[0.12em] text-on-surface-variant">
                    Month
                  </span>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      aria-pressed={filters.month === ''}
                      onClick={() => setFilter('month')('')}
                      className={`min-h-[40px] px-gutter-md rounded-full border font-label text-label-sm ${
                        filters.month === ''
                          ? 'border-primary bg-primary text-on-primary'
                          : 'border-outline-variant text-on-surface'
                      }`}
                    >
                      All
                    </button>
                    {months.map((option) => (
                      <button
                        key={option.value}
                        type="button"
                        aria-pressed={filters.month === option.value}
                        onClick={() => setFilter('month')(filters.month === option.value ? '' : option.value)}
                        className={`min-h-[40px] px-gutter-md rounded-full border font-label text-label-sm ${
                          filters.month === option.value
                            ? 'border-primary bg-primary text-on-primary'
                            : 'border-outline-variant text-on-surface'
                        }`}
                      >
                        {option.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {filterControls
                .filter((c) => c.field !== 'month')
                .map((control) => (
                  <FilterSelect
                    key={`sheet-${control.field}`}
                    id={`sheet-batch-filter-${control.field}`}
                    label={control.label}
                    anyLabel={discovery?.anyOptionLabel ?? 'Any'}
                    value={filters[control.field]}
                    options={control.options}
                    onChange={setFilter(control.field)}
                  />
                ))}

              <button
                type="button"
                aria-pressed={onlyAvailable}
                onClick={() => setOnlyAvailable((prev) => !prev)}
                className={`min-h-[44px] w-full px-gutter-md rounded-xl border font-label text-label-sm text-left ${
                  onlyAvailable
                    ? 'border-primary bg-primary-container/40 text-on-surface'
                    : 'border-outline-variant text-on-surface-variant'
                }`}
              >
                Available seats only
              </button>

              <footer className="flex items-center gap-gutter-sm pt-gutter-sm border-t border-outline-variant">
                <button
                  type="button"
                  onClick={clearFilters}
                  className="min-h-[48px] px-gutter-md rounded-full border border-outline-variant font-label text-label-md text-on-surface-variant"
                >
                  Reset
                </button>
                <button
                  type="button"
                  onClick={() => setIsSheetOpen(false)}
                  className="flex-1 min-h-[48px] px-gutter-lg rounded-full bg-pine-gradient text-on-primary font-label text-label-md"
                >
                  Show {visible.length} {visible.length === 1 ? 'adventure' : 'adventures'}
                </button>
              </footer>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {isLoading ? (
        <div
          aria-label="Loading upcoming batches"
          className="grid grid-cols-1 md:grid-cols-2 gap-gutter-xl"
        >
          {[0, 1].map((skeleton) => (
            <div
              key={skeleton}
              className="h-80 rounded-lg border border-outline-variant bg-surface-container-low animate-pulse"
            />
          ))}
        </div>
      ) : error ? (
        <div
          role="alert"
          className="rounded-lg border border-error/40 bg-error-container/40 p-gutter-lg flex flex-col sm:flex-row sm:items-center justify-between gap-gutter-md"
        >
          <div className="flex flex-col gap-gutter-xs">
            <h3 className="font-headline text-title-md text-on-error-container">
              Unable to load upcoming batches
            </h3>
            <p className="font-body text-body-md text-on-error-container">{error}</p>
          </div>
          <button
            type="button"
            onClick={onRetry}
            className="inline-flex items-center justify-center min-h-[48px] px-gutter-lg rounded-md bg-primary text-on-primary font-label text-label-lg hover:bg-secondary transition-colors duration-state-change ease-state-change shrink-0"
          >
            Try Again
          </button>
        </div>
      ) : visible.length === 0 ? (
        <div className="rounded-lg border border-outline-variant bg-surface-container-low p-gutter-lg sm:p-gutter-xl text-center">
          <p className="font-headline text-title-md text-on-surface">
            No batches match this filter right now.
          </p>
          <p className="mt-gutter-xs font-body text-body-md text-on-surface-variant">
            Check another category or explore all upcoming departures.
          </p>
        </div>
      ) : (
        // Phones: a swipe track that peeks the next card; md and up: the grid.
        <div
          data-testid="upcoming-track"
          className="scrollbar-none -mx-page-margin px-page-margin flex gap-gutter-md overflow-x-auto snap-x snap-mandatory scroll-px-page-margin overscroll-x-contain *:w-[84vw] *:shrink-0 *:snap-center md:mx-0 md:px-0 md:grid md:grid-cols-2 lg:grid-cols-3 md:items-stretch md:gap-gutter-xl md:overflow-visible md:*:w-auto"
        >
          <AnimatePresence mode="popLayout">
            {visible.map((batch, index) => (
              <TripBatchCard
                key={batch.id}
                index={index}
                batch={batch}
                onReserve={onReserve}
                discovery={discovery}
                whatsappUrl={whatsappUrl}
                siteTitle={siteTitle}
                isSaved={isSaved?.(batch.tripSlug)}
                onToggleSave={onToggleSave}
              />
            ))}
          </AnimatePresence>
        </div>
      )}
    </section>
  );
}

