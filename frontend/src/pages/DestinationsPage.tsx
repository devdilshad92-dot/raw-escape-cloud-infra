import { useSavedTrips } from '../hooks/useSavedTrips';
import { rankSimilar } from '../utils/tripRecommendations';
import { AnimatePresence, motion } from 'framer-motion';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { SearchIcon, TuneIcon } from '../components/common/Icons';
import { CatalogTripCard } from '../components/destinations/CatalogTripCard';
import { TrekCompareDialog } from '../components/destinations/TrekCompareDialog';
import { TrekCompareTray } from '../components/destinations/TrekCompareTray';
import { toggleCompared } from '../utils/trekComparison';
import {
  FilterDrawer,
  type CatalogFilters,
  type DurationFilterOption,
} from '../components/destinations/FilterDrawer';
import { Footer } from '../components/landing/Footer';
import { Navbar } from '../components/landing/Navbar';
import { ServiceStatusDrawer } from '../components/landing/ServiceStatusDrawer';
import { WhatsAppFloat } from '../components/landing/WhatsAppFloat';
import {
  fetchPublicCategories,
  fetchPublicServiceStatus,
  fetchPublicSettings,
  fetchPublicTrips,
} from '../services/landingApi';
import { SURFACE_ENTER_TRANSITION } from '../styles/motion';
import type {
  CategoryDetail,
  PublicServiceStatus,
  SiteSettings,
  TripSummary,
} from '../types/landing';
import { Seo } from '../components/seo/Seo';
import { LeadCapturePopup } from '../components/leads/LeadCapturePopup';

type SortOption = 'similar' | 'featured' | 'price-asc' | 'price-desc' | 'batches-most';

const DEFAULT_FILTERS: CatalogFilters = {
  difficulty: 'all',
  durationRange: 'all',
  minPrice: undefined,
  maxPrice: undefined,
};

const INITIAL_STATUS: PublicServiceStatus = {
  state: 'checking',
  summary: 'Checking service availability...',
  lastCheckedAt: null,
};

function parseDurationDays(durationLabel: string): number | null {
  const match = durationLabel.match(/(\d+)/);
  if (!match) {
    return null;
  }
  const days = Number(match[1]);
  return Number.isNaN(days) ? null : days;
}

function matchesDurationRange(durationLabel: string, range: DurationFilterOption): boolean {
  if (range === 'all') {
    return true;
  }
  const days = parseDurationDays(durationLabel);
  if (days === null) {
    return true;
  }
  if (range === '1-3') return days >= 1 && days <= 3;
  if (range === '4-6') return days >= 4 && days <= 6;
  return days >= 7;
}

/**
 * Explore Destinations (/destinations) page with searchable, filterable trip catalog.
 */
export function DestinationsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const initialCategory = searchParams.get('category') || 'all';

  const [siteSettings, setSiteSettings] = useState<SiteSettings | null>(null);
  const [categories, setCategories] = useState<CategoryDetail[]>([]);
  const [trips, setTrips] = useState<TripSummary[]>([]);
  const [serviceStatus, setServiceStatus] = useState<PublicServiceStatus>(INITIAL_STATUS);

  const [selectedCategory, setSelectedCategory] = useState<string>(initialCategory);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [sortBy, setSortBy] = useState<SortOption>('featured');
  const [filters, setFilters] = useState<CatalogFilters>(DEFAULT_FILTERS);

  const [isInitialLoading, setIsInitialLoading] = useState<boolean>(true);
  const [isUpdatingTrips, setIsUpdatingTrips] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [isFilterOpen, setIsFilterOpen] = useState<boolean>(false);
  const [isStatusDrawerOpen, setIsStatusDrawerOpen] = useState<boolean>(false);
  const [reloadNonce, setReloadNonce] = useState<number>(0);
  // Picked trips are kept whole so they stay comparable when a filter hides them.
  const [compared, setCompared] = useState<TripSummary[]>([]);
  const [isCompareOpen, setIsCompareOpen] = useState<boolean>(false);

  const refreshStatus = useCallback(async () => {
    setServiceStatus({
      state: 'checking',
      summary: 'Checking service availability...',
      lastCheckedAt: null,
    });
    const next = await fetchPublicServiceStatus();
    setServiceStatus(next);
  }, []);

  useEffect(() => {
    const controller = new AbortController();

    async function loadShellData() {
      try {
        const [settingsData, categoryData, statusData] = await Promise.all([
          fetchPublicSettings(controller.signal),
          fetchPublicCategories(controller.signal),
          fetchPublicServiceStatus(controller.signal),
        ]);
        setSiteSettings(settingsData);
        setCategories(categoryData);
        setServiceStatus(statusData);
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          return;
        }
        setError(err instanceof Error ? err.message : 'Unable to load destinations catalog.');
      }
    }

    void loadShellData();
    return () => controller.abort();
  }, [reloadNonce]);

  useEffect(() => {
    const controller = new AbortController();

    async function loadTrips() {
      setIsUpdatingTrips(true);
      try {
        const data = await fetchPublicTrips(
          {
            category: selectedCategory,
            difficulty: filters.difficulty,
            search: searchQuery,
            minPrice: filters.minPrice,
            maxPrice: filters.maxPrice,
          },
          controller.signal,
        );
        setTrips(data);
        setError(null);
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          return;
        }
        setError(err instanceof Error ? err.message : 'Unable to load destinations catalog.');
      } finally {
        setIsInitialLoading(false);
        setIsUpdatingTrips(false);
      }
    }

    void loadTrips();
    return () => controller.abort();
  }, [selectedCategory, filters, searchQuery, reloadNonce]);

  const handleCategoryChange = (slug: string) => {
    setSelectedCategory(slug);
    const next = new URLSearchParams(searchParams);
    if (slug === 'all') {
      next.delete('category');
    } else {
      next.set('category', slug);
    }
    setSearchParams(next, { replace: true });
  };

  const handleClearAll = () => {
    setSearchQuery('');
    setFilters(DEFAULT_FILTERS);
    setSortBy('featured');
    handleCategoryChange('all');
  };

  const availableDifficulties = useMemo(() => {
    const seen = new Set<string>(['Easy', 'Moderate', 'Difficult']);
    for (const trip of trips) {
      if (trip.difficulty) {
        seen.add(trip.difficulty);
      }
    }
    return Array.from(seen);
  }, [trips]);

  const { savedSlugs } = useSavedTrips();
  const savedTrips = useMemo(() => trips.filter(t => savedSlugs.includes(t.slug)), [trips, savedSlugs]);
  const displayedTrips = useMemo(() => {
    const normalizedSearch = searchQuery.trim().toLowerCase();
    const filtered = trips.filter((trip) => {
      if (
        selectedCategory !== 'all' &&
        !trip.categories.some((category) => category.slug === selectedCategory)
      ) {
        return false;
      }
      if (
        filters.difficulty !== 'all' &&
        trip.difficulty.toLowerCase() !== filters.difficulty.toLowerCase()
      ) {
        return false;
      }
      if (filters.minPrice !== undefined && trip.basePriceInr < filters.minPrice) {
        return false;
      }
      if (filters.maxPrice !== undefined && trip.basePriceInr > filters.maxPrice) {
        return false;
      }
      if (!matchesDurationRange(trip.durationLabel, filters.durationRange)) {
        return false;
      }
      if (normalizedSearch) {
        const haystack = `${trip.title} ${trip.locationSummary} ${trip.shortDescription ?? ''}`.toLowerCase();
        if (!haystack.includes(normalizedSearch)) {
          return false;
        }
      }
      return true;
    });

    if (sortBy === 'similar' && savedTrips.length) return rankSimilar(filtered, savedTrips);
    const sorted = [...filtered];
    if (sortBy === 'price-asc') {
      sorted.sort((a, b) => a.basePriceInr - b.basePriceInr);
    } else if (sortBy === 'price-desc') {
      sorted.sort((a, b) => b.basePriceInr - a.basePriceInr);
    } else if (sortBy === 'batches-most') {
      sorted.sort((a, b) => b.upcomingBatchesCount - a.upcomingBatchesCount);
    } else {
      sorted.sort((a, b) => Number(b.isFeatured) - Number(a.isFeatured));
    }
    return sorted;
  }, [trips, selectedCategory, filters, searchQuery, sortBy, savedTrips]);

  const activeFilterCount =
    (filters.difficulty !== 'all' ? 1 : 0) +
    (filters.durationRange !== 'all' ? 1 : 0) +
    (filters.minPrice !== undefined || filters.maxPrice !== undefined ? 1 : 0);

  const comparison = siteSettings?.trekComparison?.enabled ? siteSettings.trekComparison : null;
  const removeCompared = (trip: TripSummary) =>
    setCompared((curr) => curr.filter((t) => t.id !== trip.id));

  return (
    <div className="min-h-screen flex flex-col bg-surface text-on-surface">
      <Seo
        title="Explore Destinations"
        siteTitle={siteSettings?.siteTitle}
        description={
          siteSettings
            ? `Browse upcoming treks, expeditions, and departure dates with ${siteSettings.siteTitle}.`
            : null
        }
        path="/destinations"
      />
      <Navbar
        siteSettings={siteSettings}
        categories={categories}
        serviceStatus={serviceStatus}
        onSelectCategory={handleCategoryChange}
        onOpenStatusDrawer={() => setIsStatusDrawerOpen(true)}
      />

      <main className="flex-1">
        <div className="max-w-6xl mx-auto px-page-margin md:px-gutter-xl py-gutter-xl md:py-gutter-2xl flex flex-col gap-gutter-xl">
          <header className="flex flex-col md:flex-row md:items-end justify-between gap-gutter-md">
            <div className="flex flex-col gap-gutter-xs">
              <nav aria-label="Breadcrumb" className="font-mono text-mono-sm text-on-surface-variant">
                <Link to="/" className="hover:text-primary transition-colors">
                  Home
                </Link>
                <span aria-hidden="true"> / </span>
                <span className="text-on-surface">Destinations</span>
              </nav>
              <h1 className="font-headline text-headline-lg md:text-display-md text-on-surface">
                Explore Destinations
              </h1>
              <p className="font-body text-body-lg text-on-surface-variant max-w-2xl">
                Filter upcoming guided treks and overland expeditions by terrain, difficulty,
                duration, and budget.
              </p>
            </div>
            <p className="font-mono text-mono-sm text-on-surface-variant tabular-nums shrink-0">
              {isInitialLoading
                ? 'Loading expeditions...'
                : `${displayedTrips.length} ${displayedTrips.length === 1 ? 'expedition' : 'expeditions'} available`}
            </p>
          </header>

          <section
            aria-label="Search and filter destinations"
            className="flex flex-col gap-gutter-md bg-surface-container-low/80 backdrop-blur-md border border-outline-variant rounded-xl p-gutter-md md:p-gutter-lg"
          >
            <div className="flex flex-col md:flex-row gap-gutter-sm">
              <label className="relative flex-1 flex items-center">
                <span className="sr-only">Search destinations</span>
                <SearchIcon className="w-5 h-5 text-on-surface-variant absolute left-3.5 pointer-events-none" />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search peak, region, or trail..."
                  className="w-full min-h-[48px] pl-11 pr-gutter-md rounded-md border border-outline bg-surface font-body text-body-md text-on-surface placeholder:text-on-surface-variant"
                />
              </label>

              <div className="flex items-center gap-gutter-sm">
                <button
                  type="button"
                  onClick={() => setIsFilterOpen(true)}
                  className="min-h-[48px] px-gutter-lg rounded-md border border-outline bg-surface text-on-surface font-label text-label-lg hover:bg-surface-container transition-colors inline-flex items-center gap-gutter-xs"
                >
                  <TuneIcon className="w-4 h-4" />
                  <span>Filters</span>
                  {activeFilterCount > 0 && (
                    <span className="px-2 py-0.5 rounded-full bg-primary text-on-primary font-mono text-mono-sm tabular-nums">
                      {activeFilterCount}
                    </span>
                  )}
                </button>

                <label className="flex items-center gap-gutter-xs">
                  <span className="sr-only">Sort expeditions</span>
                  <select
                    aria-label="Sort expeditions"
                    value={sortBy === 'similar' && !savedTrips.length ? 'featured' : sortBy}
                    onChange={(e) => setSortBy(e.target.value as SortOption)}
                    className="min-h-[48px] px-gutter-md rounded-md border border-outline bg-surface text-on-surface font-label text-label-md"
                  >
                    <option value="featured">Sort: Featured</option>
                    {savedTrips.length > 0 && <option value="similar">Like saved trips</option>}
                    <option value="price-asc">Price: Low to High</option>
                    <option value="price-desc">Price: High to Low</option>
                    <option value="batches-most">Most Upcoming Batches</option>
                  </select>
                </label>
              </div>
            </div>

            {sortBy === 'similar' && savedTrips.length > 0 && (
              <p role="status" className="font-body text-body-sm text-on-surface-variant">
                Upcoming trips that share a region, category or experience with your saved trips appear first.
              </p>
            )}
            {categories.length > 0 && (
              <div
                role="tablist"
                aria-label="Filter destinations by category"
                className="flex flex-wrap items-center gap-gutter-xs"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={selectedCategory === 'all'}
                  onClick={() => handleCategoryChange('all')}
                  className={
                    selectedCategory === 'all'
                      ? 'px-gutter-md min-h-[40px] rounded-full bg-primary text-on-primary font-label text-label-md transition-colors'
                      : 'px-gutter-md min-h-[40px] rounded-full bg-surface text-on-surface-variant border border-outline-variant hover:bg-surface-container font-label text-label-md transition-colors'
                  }
                >
                  All Treks
                </button>
                {categories.map((category) => {
                  const isActive = selectedCategory === category.slug;
                  return (
                    <button
                      key={category.id}
                      type="button"
                      role="tab"
                      aria-selected={isActive}
                      onClick={() => handleCategoryChange(category.slug)}
                      className={
                        isActive
                          ? 'px-gutter-md min-h-[40px] rounded-full bg-primary text-on-primary font-label text-label-md transition-colors'
                          : 'px-gutter-md min-h-[40px] rounded-full bg-surface text-on-surface-variant border border-outline-variant hover:bg-surface-container font-label text-label-md transition-colors'
                      }
                    >
                      {category.label}
                    </button>
                  );
                })}
              </div>
            )}
          </section>

          {error && !isInitialLoading ? (
            <div
              role="alert"
              className="rounded-xl border border-error/30 bg-error-container/40 p-gutter-xl text-center flex flex-col items-center gap-gutter-md"
            >
              <h2 className="font-headline text-title-lg text-on-surface">
                Unable to load destinations
              </h2>
              <p className="font-body text-body-md text-on-surface-variant max-w-md">{error}</p>
              <button
                type="button"
                onClick={() => setReloadNonce((value) => value + 1)}
                className="min-h-[44px] px-gutter-lg rounded-md bg-primary text-on-primary font-label text-label-lg"
              >
                Retry
              </button>
            </div>
          ) : isInitialLoading ? (
            <div
              aria-busy="true"
              aria-label="Loading destinations"
              className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-gutter-lg"
            >
              {[1, 2, 3].map((slot) => (
                <div
                  key={slot}
                  className="h-96 rounded-lg bg-surface-container-low border border-outline-variant animate-pulse"
                />
              ))}
            </div>
          ) : displayedTrips.length === 0 ? (
            <div className="rounded-xl border border-outline-variant bg-surface-container-low p-gutter-xl md:p-gutter-2xl text-center flex flex-col items-center gap-gutter-md">
              <h2 className="font-headline text-title-lg text-on-surface">
                No matching destinations found
              </h2>
              <p className="font-body text-body-md text-on-surface-variant max-w-md">
                Try clearing your active filters or searching with a broader trail name or region.
              </p>
              <button
                type="button"
                onClick={handleClearAll}
                className="min-h-[44px] px-gutter-lg rounded-md bg-primary text-on-primary font-label text-label-lg"
              >
                Clear Filters
              </button>
            </div>
          ) : (
            <motion.div
              layout
              initial={{ opacity: 0 }}
              animate={{ opacity: isUpdatingTrips ? 0.75 : 1 }}
              transition={SURFACE_ENTER_TRANSITION}
              className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-gutter-lg"
            >
              <AnimatePresence mode="popLayout">
                {displayedTrips.map((trip) => (
                  <CatalogTripCard
                    key={trip.id}
                    trip={trip}
                    compare={
                      comparison
                        ? {
                            label: comparison.compareLabel,
                            selected: compared.some((t) => t.id === trip.id),
                            disabled:
                              compared.length >= comparison.maxTrips &&
                              !compared.some((t) => t.id === trip.id),
                            onToggle: () =>
                              setCompared((curr) => toggleCompared(curr, trip, comparison.maxTrips)),
                          }
                        : undefined
                    }
                  />
                ))}
              </AnimatePresence>
            </motion.div>
          )}
        </div>
      </main>

      <Footer
        siteSettings={siteSettings}
        serviceStatus={serviceStatus}
        onOpenStatusDrawer={() => setIsStatusDrawerOpen(true)}
        clearFloatingButton={Boolean(siteSettings?.whatsappUrl)}
      />
      {/* Keeps the end of the footer clear of the compare tray. */}
      {comparison && compared.length > 0 && <div aria-hidden="true" className="h-36 sm:h-24" />}

      <FilterDrawer
        isOpen={isFilterOpen}
        filters={filters}
        difficulties={availableDifficulties}
        onApply={setFilters}
        onReset={() => setFilters(DEFAULT_FILTERS)}
        onClose={() => setIsFilterOpen(false)}
      />

      <ServiceStatusDrawer
        isOpen={isStatusDrawerOpen}
        serviceStatus={serviceStatus}
        onClose={() => setIsStatusDrawerOpen(false)}
        onRefresh={refreshStatus}
      />

      {comparison && (
        <>
          <TrekCompareTray
            config={comparison}
            compared={compared}
            onRemove={removeCompared}
            onClear={() => setCompared([])}
            onOpen={() => setIsCompareOpen(true)}
          />
          <TrekCompareDialog
            isOpen={isCompareOpen && compared.length >= 2}
            config={comparison}
            compared={compared}
            onRemove={removeCompared}
            onClose={() => setIsCompareOpen(false)}
          />
        </>
      )}

      {/* The compare tray takes the bottom edge while it is open. */}
      <WhatsAppFloat
        whatsappUrl={siteSettings?.whatsappUrl ?? null}
        placementClassName={compared.length > 0 ? 'hidden' : undefined}
      />
      <LeadCapturePopup settings={siteSettings} />
    </div>
  );
}

