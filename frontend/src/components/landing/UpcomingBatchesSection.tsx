import { AnimatePresence } from 'framer-motion';
import { useMemo, useState } from 'react';
import type { BatchDiscovery, TripBatchCardData } from '../../types/landing';
import {
  applyBatchFilters,
  formatDay,
  monthOptions,
  NO_BATCH_FILTERS,
  valueOptions,
  type BatchFilters,
  type FilterOption,
} from '../../utils/batchFilters';
import { TripBatchCard } from './TripBatchCard';
import { EditorialHeading } from '../common/EditorialHeading';

interface UpcomingBatchesSectionProps {
  batches: TripBatchCardData[];
  isLoading: boolean;
  error: string | null;
  onRetry: () => void;
  onReserve: (batch: TripBatchCardData) => void;
  /** CMS controls: which filters show, labels, freshness badge, card buttons. */
  discovery?: BatchDiscovery | null;
  batchesUpdatedAt?: string | null;
  whatsappUrl?: string | null;
  siteTitle?: string | null;
}

function FilterSelect({
  label,
  anyLabel,
  value,
  options,
  onChange,
}: {
  label: string;
  anyLabel: string;
  value: string;
  options: FilterOption[];
  onChange: (value: string) => void;
}) {
  return (
    <label className="flex flex-col gap-1 min-w-[8.5rem] flex-1 sm:flex-none">
      <span className="font-label text-label-sm text-on-surface-variant">{label}</span>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="min-h-[44px] rounded-md border border-outline-variant bg-surface px-gutter-md font-body text-body-md text-on-surface"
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
}: UpcomingBatchesSectionProps) {
  const [filters, setFilters] = useState<BatchFilters>(NO_BATCH_FILTERS);
  const months = useMemo(() => monthOptions(batches), [batches]);
  const regions = useMemo(() => valueOptions(batches, 'region'), [batches]);
  const difficulties = useMemo(() => valueOptions(batches, 'difficulty'), [batches]);
  const visible = useMemo(() => applyBatchFilters(batches, filters), [batches, filters]);
  const setFilter = (field: keyof BatchFilters) => (value: string) =>
    setFilters((prev) => ({ ...prev, [field]: value }));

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
      id="upcoming-batches"
      aria-labelledby="upcoming-treks-heading"
      className="flex flex-col gap-gutter-lg scroll-mt-28"
    >
      <div className="flex flex-wrap items-end justify-between gap-gutter-sm">
        <EditorialHeading id="upcoming-treks-heading" eyebrow="Departures" text="Upcoming Batches" />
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

      {discovery && filterControls.length > 0 && !isLoading && !error && (
        <div role="group" aria-label="Filter upcoming batches" className="flex flex-wrap gap-gutter-sm">
          {filterControls.map((control) => (
            <FilterSelect
              key={control.field}
              label={control.label}
              anyLabel={discovery.anyOptionLabel}
              value={filters[control.field]}
              options={control.options}
              onChange={setFilter(control.field)}
            />
          ))}
        </div>
      )}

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
              />
            ))}
          </AnimatePresence>
        </div>
      )}
    </section>
  );
}

