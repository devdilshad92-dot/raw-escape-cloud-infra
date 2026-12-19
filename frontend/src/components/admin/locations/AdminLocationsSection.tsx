import { MapPin, Plus, Search, SlidersHorizontal, Star } from 'lucide-react';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { useLocationShortcuts } from '../../../hooks/useLocationShortcuts';
import { fetchLocationFacets, fetchLocations } from '../../../services/locationsApi';
import {
  LOCATION_STATUS_LABELS,
  LOCATION_TYPES,
  LOCATION_TYPE_LABELS,
  formatElevationM,
  formatLocationArea,
  type LocationArchivedFilter,
  type LocationStatus,
  type LocationSummary,
  type LocationType,
} from '../../../types/locations';
import {
  ADMIN_TABLE_TH,
  ADMIN_TABLE_THEAD_ROW,
  RT_TABLE,
  RT_TBODY,
  RT_TD,
  RT_TD_ACTIONS,
  RT_TD_TITLE,
  RT_THEAD,
  RT_TR,
  RT_WRAP,
} from '../AdminFormPrimitives';
import { TablePagination } from '../TablePagination';
import { LocationDrawer } from './LocationDrawer';

export interface AdminLocationsSectionProps {
  adminId?: string;
  getToken: () => Promise<string | null>;
  canManage: boolean;
  canVerify: boolean;
  onOpenTrips?: () => void;
}

const DEFAULT_PAGE_SIZE = 25;

function statusBadgeClass(status: LocationStatus): string {
  if (status === 'VERIFIED') {
    return 'inline-flex items-center whitespace-nowrap rounded-full px-2.5 py-0.5 font-mono text-[11px] font-medium uppercase tracking-[0.04em] bg-admin-green-100 text-admin-green-700';
  }
  return 'inline-flex items-center whitespace-nowrap rounded-full px-2.5 py-0.5 font-mono text-[11px] font-medium uppercase tracking-[0.04em] bg-warning-container text-warning';
}

export function AdminLocationsSection({
  adminId,
  getToken,
  canManage,
  canVerify,
  onOpenTrips,
}: AdminLocationsSectionProps) {
  const headingId = useId();
  const filtersId = useId();
  const { favourites, toggleFavourite } = useLocationShortcuts(adminId);

  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [country, setCountry] = useState('');
  const [stateFilter, setStateFilter] = useState('');
  const [district, setDistrict] = useState('');
  const [typeFilter, setTypeFilter] = useState<LocationType | ''>('');
  const [statusFilter, setStatusFilter] = useState<LocationStatus | ''>('');
  const [archivedFilter, setArchivedFilter] = useState<LocationArchivedFilter>('active');
  const [favouritesOnly, setFavouritesOnly] = useState(false);
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);

  const [countries, setCountries] = useState<string[]>([]);
  const [states, setStates] = useState<string[]>([]);
  const [districts, setDistricts] = useState<string[]>([]);

  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);
  const [items, setItems] = useState<LocationSummary[]>([]);
  const [total, setTotal] = useState(0);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const requestSeqRef = useRef(0);
  const [facetsNonce, setFacetsNonce] = useState(0);

  const [drawerState, setDrawerState] = useState<{
    open: boolean;
    mode: 'view' | 'create' | 'edit';
    id: string | null;
  }>({ open: false, mode: 'view', id: null });

  // Debounce search (250 ms)
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery(query.trim());
      setPage(1);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [query]);

  // Load cascading facets
  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const token = await getToken();
        if (!token || controller.signal.aborted) return;
        const facets = await fetchLocationFacets(
          token,
          { country: country || undefined, state: stateFilter || undefined },
          controller.signal,
        );
        if (controller.signal.aborted) return;
        setCountries(facets.countries);
        setStates(facets.states);
        setDistricts(facets.districts);
      } catch {
        // Filter dropdowns degrade silently if facets cannot load.
      }
    })();
    return () => controller.abort();
  }, [country, stateFilter, getToken, facetsNonce]);

  const favKey = favourites.join(',');
  // Only reload when favourites change while viewing the Favourites filter.
  const activeFavKey = favouritesOnly ? favKey : '';

  const loadLocations = useCallback(
    async (signal?: AbortSignal) => {
      const seq = requestSeqRef.current + 1;
      requestSeqRef.current = seq;
      setIsLoading(true);
      setError(null);

      const favIds = activeFavKey ? activeFavKey.split(',') : [];
      if (favouritesOnly && favIds.length === 0) {
        if (!signal?.aborted && seq === requestSeqRef.current) {
          setItems([]);
          setTotal(0);
          setIsLoading(false);
        }
        return;
      }

      try {
        const token = await getToken();
        if (!token || signal?.aborted || seq !== requestSeqRef.current) return;
        const res = await fetchLocations(
          token,
          {
            search: debouncedQuery || undefined,
            country: country || undefined,
            state: stateFilter || undefined,
            district: district || undefined,
            type: typeFilter ? [typeFilter] : undefined,
            status: statusFilter || undefined,
            archived: archivedFilter,
            ids: favouritesOnly ? favIds.slice(0, 50) : undefined,
            page,
            pageSize: Math.min(100, pageSize),
          },
          signal,
        );
        if (signal?.aborted || seq !== requestSeqRef.current) return;
        setItems(res.items);
        setTotal(res.total);
      } catch (err) {
        if (signal?.aborted || seq !== requestSeqRef.current) return;
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setError(err instanceof Error ? err.message : 'Unable to load places.');
      } finally {
        if (!signal?.aborted && seq === requestSeqRef.current) {
          setIsLoading(false);
        }
      }
    },
    [
      getToken,
      debouncedQuery,
      country,
      stateFilter,
      district,
      typeFilter,
      statusFilter,
      archivedFilter,
      favouritesOnly,
      activeFavKey,
      page,
      pageSize,
    ],
  );

  useEffect(() => {
    const controller = new AbortController();
    void loadLocations(controller.signal);
    return () => controller.abort();
  }, [loadLocations]);

  // Archiving or un-starring the last row of a page must not leave an empty page behind.
  useEffect(() => {
    if (!isLoading && !error && items.length === 0 && total > 0 && page > 1) {
      setPage(Math.max(1, Math.ceil(total / pageSize)));
    }
  }, [isLoading, error, items.length, total, page, pageSize]);

  const activeFilterCount =
    (country ? 1 : 0) +
    (stateFilter ? 1 : 0) +
    (district ? 1 : 0) +
    (typeFilter ? 1 : 0) +
    (statusFilter ? 1 : 0) +
    (archivedFilter !== 'active' ? 1 : 0) +
    (favouritesOnly ? 1 : 0);

  const hasAnyFilter = Boolean(debouncedQuery) || activeFilterCount > 0;

  const clearFilters = () => {
    setQuery('');
    setDebouncedQuery('');
    setCountry('');
    setStateFilter('');
    setDistrict('');
    setTypeFilter('');
    setStatusFilter('');
    setArchivedFilter('active');
    setFavouritesOnly(false);
    setPage(1);
  };

  return (
    <section
      aria-labelledby={headingId}
      className="flex flex-col gap-5 rounded-2xl border border-admin-gray-200/80 bg-white p-4 shadow-sm sm:p-6 lg:p-8"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.06em] text-admin-gold-800">
            Trip Library
          </p>
          <h2 id={headingId} className="font-headline text-headline-md text-admin-gray-900">
            Locations
          </h2>
          <p className="font-body text-body-sm text-admin-gray-500">
            Saved peaks, base camps, and destinations that treks link to.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex min-h-[36px] items-center gap-1.5 rounded-full border border-admin-gray-200 bg-admin-gray-50 px-3 py-1 font-mono text-xs tabular-nums text-admin-gray-700">
            <MapPin className="h-3.5 w-3.5" aria-hidden="true" />
            {total.toLocaleString('en-IN')} total
          </span>
          {onOpenTrips && (
            <button
              type="button"
              onClick={onOpenTrips}
              className="min-h-[44px] rounded-lg border border-admin-gray-300 bg-white px-3 text-sm font-semibold text-admin-gray-900 hover:border-admin-green-700"
            >
              Trips
            </button>
          )}
          {canManage && (
            <button
              type="button"
              onClick={() => setDrawerState({ open: true, mode: 'create', id: null })}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-admin-green-700 px-4 text-sm font-semibold text-white hover:bg-admin-green-800"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              Add place
            </button>
          )}
        </div>
      </div>

      {/* Search + quick toggles */}
      <div className="flex flex-col gap-2.5 md:flex-row md:items-center">
        <div className="relative flex-1">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-admin-gray-400"
            aria-hidden="true"
          />
          <input
            type="search"
            aria-label="Search places"
            placeholder="Search places…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="studio-raw min-h-[44px] w-full rounded-xl border border-admin-gray-300 bg-white pl-9 pr-3 text-base text-admin-gray-900 placeholder:text-admin-gray-400 focus:border-admin-green-700 focus:outline-none focus:ring-2 focus:ring-admin-green-700/20"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            aria-pressed={favouritesOnly}
            onClick={() => {
              setFavouritesOnly((prev) => !prev);
              setPage(1);
            }}
            className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border px-3 text-sm font-semibold ${
              favouritesOnly
                ? 'border-admin-green-700 bg-admin-green-50 text-admin-green-800'
                : 'border-admin-gray-300 bg-white text-admin-gray-800'
            }`}
          >
            <Star
              className={`h-4 w-4 ${favouritesOnly ? 'fill-amber-500 text-amber-500' : ''}`}
              aria-hidden="true"
            />
            Favourites
          </button>

          <button
            type="button"
            aria-expanded={mobileFiltersOpen}
            aria-controls={filtersId}
            onClick={() => setMobileFiltersOpen((open) => !open)}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-admin-gray-300 bg-white px-3 text-sm font-semibold text-admin-gray-800 md:hidden"
          >
            <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
            Filters{activeFilterCount > 0 ? ` (${activeFilterCount})` : ''}
          </button>

          {hasAnyFilter && (
            <button
              type="button"
              onClick={clearFilters}
              className="min-h-[44px] rounded-lg border border-admin-gray-300 bg-white px-3 text-sm font-semibold text-admin-gray-800 hover:border-admin-green-700"
            >
              Clear filters
            </button>
          )}
        </div>
      </div>

      {/* Filters (collapsible on phones, inline from md) */}
      <div
        id={filtersId}
        className={`${
          mobileFiltersOpen ? 'grid' : 'hidden md:grid'
        } grid-cols-1 gap-2.5 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-6`}
      >
        <label className="flex flex-col gap-1">
          <span className="sr-only">Country</span>
          <select
            aria-label="Country"
            value={country}
            onChange={(e) => {
              setCountry(e.target.value);
              setStateFilter('');
              setDistrict('');
              setPage(1);
            }}
            className="studio-raw min-h-[44px] w-full rounded-lg border border-admin-gray-300 bg-white px-3 text-base text-admin-gray-900"
          >
            <option value="">All countries</option>
            {countries.map((item) => (
              <option key={item} value={item}>
                {item}
              </option>
            ))}
          </select>
        </label>

        <label className="flex flex-col gap-1">
          <span className="sr-only">State</span>
          <select
            aria-label="State"
            value={stateFilter}
            onChange={(e) => {
              setStateFilter(e.target.value);
              setDistrict('');
              setPage(1);
            }}
            className="studio-raw min-h-[44px] w-full rounded-lg border border-admin-gray-300 bg-white px-3 text-base text-admin-gray-900"
          >
            <option value="">All states</option>
            {states.map((item) => (
              <option key={item} value={item}>
                {item}
              </option>
            ))}
          </select>
        </label>

        <label className="flex flex-col gap-1">
          <span className="sr-only">District</span>
          <select
            aria-label="District"
            value={district}
            onChange={(e) => {
              setDistrict(e.target.value);
              setPage(1);
            }}
            className="studio-raw min-h-[44px] w-full rounded-lg border border-admin-gray-300 bg-white px-3 text-base text-admin-gray-900"
          >
            <option value="">All districts</option>
            {districts.map((item) => (
              <option key={item} value={item}>
                {item}
              </option>
            ))}
          </select>
        </label>

        <label className="flex flex-col gap-1">
          <span className="sr-only">Type</span>
          <select
            aria-label="Type"
            value={typeFilter}
            onChange={(e) => {
              setTypeFilter(e.target.value as LocationType | '');
              setPage(1);
            }}
            className="studio-raw min-h-[44px] w-full rounded-lg border border-admin-gray-300 bg-white px-3 text-base text-admin-gray-900"
          >
            <option value="">All types</option>
            {LOCATION_TYPES.map((type) => (
              <option key={type} value={type}>
                {LOCATION_TYPE_LABELS[type]}
              </option>
            ))}
          </select>
        </label>

        <label className="flex flex-col gap-1">
          <span className="sr-only">Status</span>
          <select
            aria-label="Status"
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value as LocationStatus | '');
              setPage(1);
            }}
            className="studio-raw min-h-[44px] w-full rounded-lg border border-admin-gray-300 bg-white px-3 text-base text-admin-gray-900"
          >
            <option value="">All statuses</option>
            <option value="REVIEW">Needs review</option>
            <option value="VERIFIED">Verified</option>
          </select>
        </label>

        <label className="flex flex-col gap-1">
          <span className="sr-only">Archived</span>
          <select
            aria-label="Archived"
            value={archivedFilter}
            onChange={(e) => {
              setArchivedFilter(e.target.value as LocationArchivedFilter);
              setPage(1);
            }}
            className="studio-raw min-h-[44px] w-full rounded-lg border border-admin-gray-300 bg-white px-3 text-base text-admin-gray-900"
          >
            <option value="active">Active</option>
            <option value="archived">Archived</option>
            <option value="all">All</option>
          </select>
        </label>
      </div>

      {error && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-error/40 bg-error-container/40 px-4 py-3 text-sm text-error"
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void loadLocations()}
            className="min-h-[44px] rounded-lg bg-admin-green-700 px-4 text-sm font-semibold text-white"
          >
            Retry
          </button>
        </div>
      )}

      {isLoading ? (
        <div
          aria-busy="true"
          className="rounded-xl border border-admin-gray-200 p-6 text-center text-sm text-admin-gray-500"
        >
          Loading places…
        </div>
      ) : items.length === 0 && error ? null : items.length === 0 ? (
        <div className="rounded-xl border border-dashed border-admin-gray-200 p-8 text-center text-sm text-admin-gray-500">
          {hasAnyFilter
            ? 'No places match these filters.'
            : 'No places yet. Add the first place you trek to.'}
        </div>
      ) : (
        <>
          <div className={RT_WRAP}>
            <div className="overflow-x-auto">
              <table className={RT_TABLE}>
                <thead className={RT_THEAD}>
                  <tr className={ADMIN_TABLE_THEAD_ROW}>
                    <th className={ADMIN_TABLE_TH}>Place</th>
                    <th className={ADMIN_TABLE_TH}>Types</th>
                    <th className={ADMIN_TABLE_TH}>Area</th>
                    <th className={ADMIN_TABLE_TH}>Elevation</th>
                    <th className={ADMIN_TABLE_TH}>Status</th>
                    <th className={ADMIN_TABLE_TH}>Missing</th>
                    <th className={`${ADMIN_TABLE_TH} text-right`}>Treks</th>
                    <th className={`${ADMIN_TABLE_TH} text-right`}>Favourite</th>
                  </tr>
                </thead>
                <tbody className={RT_TBODY}>
                  {items.map((place) => {
                    const isFav = favourites.includes(place.id);
                    const elevText = formatElevationM(place.elevationM);
                    const areaText = formatLocationArea(place);
                    return (
                      <tr key={place.id} className={RT_TR}>
                        <td className={RT_TD_TITLE}>
                          <button
                            type="button"
                            onClick={() =>
                              setDrawerState({ open: true, mode: 'view', id: place.id })
                            }
                            className="min-h-[44px] text-left font-semibold text-admin-gray-900 hover:text-admin-green-800 md:min-h-0"
                          >
                            {place.name}
                          </button>
                          <div className="flex flex-wrap items-center gap-1.5 text-xs text-admin-gray-500">
                            {place.parentName && <span>Inside {place.parentName}</span>}
                            {place.isArchived && (
                              <span className="rounded-full bg-warning-container px-2 py-0.5 font-mono text-[10px] uppercase text-warning">
                                Archived
                              </span>
                            )}
                          </div>
                        </td>
                        <td className={RT_TD} data-label="Types">
                          <span className="text-sm text-admin-gray-800">
                            {place.types.map((t) => LOCATION_TYPE_LABELS[t] ?? t).join(', ')}
                          </span>
                        </td>
                        <td className={RT_TD} data-label="Area">
                          <span className="text-sm text-admin-gray-700">{areaText || '—'}</span>
                        </td>
                        <td className={RT_TD} data-label="Elevation">
                          <span className="font-mono text-sm tabular-nums text-admin-gray-800">
                            {elevText !== null ? elevText : '—'}
                          </span>
                        </td>
                        <td className={RT_TD} data-label="Status">
                          <span className={statusBadgeClass(place.status)}>
                            {LOCATION_STATUS_LABELS[place.status] ?? place.status}
                          </span>
                        </td>
                        <td className={RT_TD} data-label="Missing">
                          <span
                            className={`text-xs ${
                              place.missing.length === 0
                                ? 'text-admin-green-800'
                                : 'text-warning'
                            }`}
                          >
                            {place.missing.length === 0
                              ? 'Nothing missing'
                              : place.missing.join(', ')}
                          </span>
                        </td>
                        <td className={`${RT_TD} md:text-right`} data-label="Treks">
                          <span className="font-mono text-sm tabular-nums text-admin-gray-800">
                            {place.tripCount}
                          </span>
                        </td>
                        <td className={RT_TD_ACTIONS}>
                          <button
                            type="button"
                            aria-pressed={isFav}
                            aria-label={
                              isFav
                                ? `Remove ${place.name} from favourites`
                                : `Add ${place.name} to favourites`
                            }
                            onClick={() => toggleFavourite(place.id)}
                            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-admin-gray-200 bg-white text-admin-gray-700 hover:bg-admin-gray-100"
                          >
                            <Star
                              className={`h-4 w-4 ${
                                isFav ? 'fill-amber-500 text-amber-500' : ''
                              }`}
                              aria-hidden="true"
                            />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          <TablePagination
            totalItems={total}
            currentPage={page}
            pageSize={pageSize}
            onPageChange={setPage}
            onPageSizeChange={(nextSize) => {
              setPageSize(Math.min(100, nextSize));
              setPage(1);
            }}
          />
        </>
      )}

      <LocationDrawer
        isOpen={drawerState.open}
        initialMode={drawerState.mode}
        locationId={drawerState.id}
        getToken={getToken}
        adminId={adminId}
        canManage={canManage}
        canVerify={canVerify}
        onClose={() => setDrawerState({ open: false, mode: 'view', id: null })}
        onSaved={() => {
          void loadLocations();
          setFacetsNonce((n) => n + 1);
        }}
      />
    </section>
  );
}
