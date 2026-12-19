import { ChevronDown, MapPin, Plus, Search } from 'lucide-react';
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from 'react';
import { useLocationShortcuts } from '../../../hooks/useLocationShortcuts';
import { ApiError } from '../../../services/apiError';
import {
  fetchLocation,
  fetchLocationFacets,
  fetchLocations,
} from '../../../services/locationsApi';
import {
  BASE_CAMP_PICKER_TYPES,
  DESTINATION_PICKER_TYPES,
  LANDMARK_PICKER_TYPES,
  LOCATION_STATUS_LABELS,
  LOCATION_TYPE_LABELS,
  formatElevationM,
  formatLocationArea,
  type LocationSummary,
  type LocationType,
} from '../../../types/locations';

export interface LocationPickerProps {
  label: string;
  value: string | null;
  onChange: (place: LocationSummary | null) => void;
  getToken: () => Promise<string | null>;
  adminId?: string;
  types?: LocationType[];
  excludeIds?: string[];
  canCreate?: boolean;
  onCreate?: (query: string) => void;
  helpText?: string;
  cascade?: boolean;
  disabled?: boolean;
  id?: string;
}

interface OptionGroup {
  key: 'results' | 'favourites' | 'recents';
  heading?: string;
  items: LocationSummary[];
}

function summarizeMeta(place: LocationSummary): string {
  const parts: string[] = [];
  if (place.types.length > 0) {
    parts.push(place.types.map((t) => LOCATION_TYPE_LABELS[t] ?? t).join(', '));
  }
  const area = formatLocationArea(place);
  if (area) parts.push(area);
  const elev = formatElevationM(place.elevationM);
  if (elev !== null) parts.push(elev);
  parts.push(LOCATION_STATUS_LABELS[place.status] ?? place.status);
  return parts.join(' · ');
}

/**
 * Reusable accessible combobox + optional cascading area browser for the location library.
 * All buttons are `type="button"`. Enter/Escape inside the combobox never submit or close
 * a surrounding form when the list is open.
 */
export function LocationPicker({
  label,
  value,
  onChange,
  getToken,
  adminId,
  types,
  excludeIds,
  canCreate = false,
  onCreate,
  helpText,
  cascade = false,
  disabled = false,
  id,
}: LocationPickerProps) {
  const generatedId = useId();
  const inputId = id ?? `${generatedId}-input`;
  const labelId = `${generatedId}-label`;
  const helpId = `${generatedId}-help`;
  const listboxId = `${generatedId}-listbox`;
  const cascadeId = `${generatedId}-cascade`;

  const { favourites, recents, addRecent } = useLocationShortcuts(adminId);

  const excludeKey = (excludeIds ?? []).join(',');
  const typesKey = (types ?? []).join(',');

  const excludeSet = useMemo(
    () => new Set(excludeKey ? excludeKey.split(',') : []),
    [excludeKey],
  );
  const stableTypes = useMemo<LocationType[] | undefined>(
    () => (typesKey ? (typesKey.split(',') as LocationType[]) : undefined),
    [typesKey],
  );

  // Selected place resolution
  const [selectedPlace, setSelectedPlace] = useState<LocationSummary | null>(null);
  const [selectedLoading, setSelectedLoading] = useState(false);
  const [selectedError, setSelectedError] = useState<{
    message: string;
    isPrivateNotFound: boolean;
  } | null>(null);
  const [selectedRetryNonce, setSelectedRetryNonce] = useState(0);
  const [isChanging, setIsChanging] = useState(false);

  const loadSelectedSeqRef = useRef(0);

  useEffect(() => {
    if (!value) {
      setSelectedPlace(null);
      setSelectedError(null);
      setSelectedLoading(false);
      setIsChanging(false);
      return;
    }
    if (selectedPlace?.id === value) {
      setSelectedError(null);
      setSelectedLoading(false);
      return;
    }
    const controller = new AbortController();
    const seq = loadSelectedSeqRef.current + 1;
    loadSelectedSeqRef.current = seq;
    setSelectedLoading(true);
    setSelectedError(null);
    void (async () => {
      try {
        const token = await getToken();
        if (!token || controller.signal.aborted || seq !== loadSelectedSeqRef.current) return;
        const detail = await fetchLocation(token, value, controller.signal);
        if (controller.signal.aborted || seq !== loadSelectedSeqRef.current) return;
        setSelectedPlace(detail);
        setSelectedError(null);
      } catch (err) {
        if (controller.signal.aborted || seq !== loadSelectedSeqRef.current) return;
        if (err instanceof DOMException && err.name === 'AbortError') return;
        if (err instanceof ApiError && err.status === 404) {
          setSelectedPlace(null);
          setSelectedError({
            message: 'A private place is linked.',
            isPrivateNotFound: true,
          });
        } else {
          setSelectedError({
            message: err instanceof Error ? err.message : 'Unable to load linked place.',
            isPrivateNotFound: false,
          });
        }
      } finally {
        if (!controller.signal.aborted && seq === loadSelectedSeqRef.current) {
          setSelectedLoading(false);
        }
      }
    })();
    return () => controller.abort();
  }, [value, selectedPlace?.id, getToken, selectedRetryNonce]);

  const [cascadeOpen, setCascadeOpen] = useState(false);

  // Combobox state
  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [isOpen, setIsOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [groups, setGroups] = useState<OptionGroup[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [searchRetryNonce, setSearchRetryNonce] = useState(0);

  const searchSeqRef = useRef(0);
  const searchAbortRef = useRef<AbortController | null>(null);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const flatOptions = useMemo(
    () => groups.flatMap((group) => group.items),
    [groups],
  );

  // Debounce search query (250 ms)
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery(query.trim());
    }, 250);
    return () => window.clearTimeout(timer);
  }, [query]);

  const favKey = favourites.join(',');
  const recKey = recents.join(',');

  // Fetch options when open
  useEffect(() => {
    if (!isOpen || disabled) return;
    searchAbortRef.current?.abort();
    const controller = new AbortController();
    searchAbortRef.current = controller;
    const seq = searchSeqRef.current + 1;
    searchSeqRef.current = seq;

    const currentFavs = favKey ? favKey.split(',') : [];
    const currentRecs = recKey ? recKey.split(',') : [];

    if (!debouncedQuery) {
      const combined = Array.from(new Set([...currentFavs, ...currentRecs])).filter(
        (itemId) => !excludeSet.has(itemId),
      );
      if (combined.length === 0) {
        setGroups([]);
        setIsSearching(false);
        setSearchError(null);
        setActiveIndex(-1);
        return;
      }
      setIsSearching(true);
      setSearchError(null);
      void (async () => {
        try {
          const token = await getToken();
          if (!token || controller.signal.aborted || seq !== searchSeqRef.current) return;
          const res = await fetchLocations(
            token,
            {
              ids: combined.slice(0, 50),
              archived: 'active',
              type: stableTypes,
              pageSize: Math.min(50, combined.length),
            },
            controller.signal,
          );
          if (controller.signal.aborted || seq !== searchSeqRef.current) return;
          const byId = new Map(res.items.map((item) => [item.id, item]));
          const favItems = currentFavs
            .map((favId) => byId.get(favId))
            .filter((item): item is LocationSummary => Boolean(item) && !excludeSet.has(item!.id));
          const favSet = new Set(favItems.map((i) => i.id));
          const recItems = currentRecs
            .map((recId) => byId.get(recId))
            .filter(
              (item): item is LocationSummary =>
                Boolean(item) && !excludeSet.has(item!.id) && !favSet.has(item!.id),
            );
          const nextGroups: OptionGroup[] = [];
          if (favItems.length > 0) {
            nextGroups.push({ key: 'favourites', heading: 'Favourites', items: favItems });
          }
          if (recItems.length > 0) {
            nextGroups.push({ key: 'recents', heading: 'Recent', items: recItems });
          }
          setGroups(nextGroups);
          setActiveIndex(-1);
        } catch (err) {
          if (controller.signal.aborted || seq !== searchSeqRef.current) return;
          if (err instanceof DOMException && err.name === 'AbortError') return;
          setSearchError(err instanceof Error ? err.message : 'Unable to load places.');
          setGroups([]);
        } finally {
          if (!controller.signal.aborted && seq === searchSeqRef.current) {
            setIsSearching(false);
          }
        }
      })();
      return () => controller.abort();
    }

    setIsSearching(true);
    setSearchError(null);
    void (async () => {
      try {
        const token = await getToken();
        if (!token || controller.signal.aborted || seq !== searchSeqRef.current) return;
        const res = await fetchLocations(
          token,
          {
            search: debouncedQuery,
            archived: 'active',
            type: stableTypes,
            pageSize: 20,
          },
          controller.signal,
        );
        if (controller.signal.aborted || seq !== searchSeqRef.current) return;
        const filtered = res.items.filter((item) => !excludeSet.has(item.id));
        setGroups([{ key: 'results', items: filtered }]);
        setActiveIndex(-1);
      } catch (err) {
        if (controller.signal.aborted || seq !== searchSeqRef.current) return;
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setSearchError(err instanceof Error ? err.message : 'Unable to search places.');
        setGroups([]);
      } finally {
        if (!controller.signal.aborted && seq === searchSeqRef.current) {
          setIsSearching(false);
        }
      }
    })();
    return () => controller.abort();
  }, [isOpen, disabled, debouncedQuery, favKey, recKey, excludeSet, stableTypes, getToken, searchRetryNonce]);

  // A place set from outside (for example one just added) replaces whatever was being typed.
  useEffect(() => {
    setIsChanging(false);
    setQuery('');
    setDebouncedQuery('');
  }, [value]);

  // Dialogs listen for Escape on document, so the open list must catch it earlier, on window.
  useEffect(() => {
    if (!isOpen) return undefined;
    const onEscape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape' || !wrapperRef.current?.contains(document.activeElement)) return;
      event.preventDefault();
      event.stopPropagation();
      setIsOpen(false);
      setActiveIndex(-1);
    };
    window.addEventListener('keydown', onEscape, true);
    return () => window.removeEventListener('keydown', onEscape, true);
  }, [isOpen]);

  // Close dropdown on outside click
  useEffect(() => {
    if (!isOpen) return undefined;
    const onPointerDown = (event: MouseEvent) => {
      if (!wrapperRef.current?.contains(event.target as Node)) {
        setIsOpen(false);
        setActiveIndex(-1);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [isOpen]);

  const pickPlace = useCallback(
    (place: LocationSummary) => {
      setSelectedPlace(place);
      setSelectedError(null);
      setIsOpen(false);
      setIsChanging(false);
      setCascadeOpen(false);
      setQuery('');
      setDebouncedQuery('');
      setActiveIndex(-1);
      addRecent(place.id);
      onChange(place);
    },
    [addRecent, onChange],
  );

  const handleClear = () => {
    setSelectedPlace(null);
    setSelectedError(null);
    setIsChanging(false);
    setQuery('');
    setDebouncedQuery('');
    setIsOpen(false);
    setActiveIndex(-1);
    onChange(null);
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (disabled) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!isOpen) {
        setIsOpen(true);
        setActiveIndex(flatOptions.length > 0 ? 0 : -1);
      } else if (flatOptions.length > 0) {
        setActiveIndex((prev) => (prev + 1) % flatOptions.length);
      }
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (!isOpen) {
        setIsOpen(true);
        setActiveIndex(flatOptions.length > 0 ? flatOptions.length - 1 : -1);
      } else if (flatOptions.length > 0) {
        setActiveIndex((prev) => (prev <= 0 ? flatOptions.length - 1 : prev - 1));
      }
      return;
    }
    if (e.key === 'Home' && isOpen && flatOptions.length > 0) {
      e.preventDefault();
      setActiveIndex(0);
      return;
    }
    if (e.key === 'End' && isOpen && flatOptions.length > 0) {
      e.preventDefault();
      setActiveIndex(flatOptions.length - 1);
      return;
    }
    if (e.key === 'Enter' && isOpen) {
      // Never let Enter submit a surrounding form while the combobox list is open.
      e.preventDefault();
      e.stopPropagation();
      if (activeIndex >= 0 && activeIndex < flatOptions.length) {
        pickPlace(flatOptions[activeIndex]);
      }
    }
  };

  // --- Cascade browser state ---
  const [countries, setCountries] = useState<string[]>([]);
  const [states, setStates] = useState<string[]>([]);
  const [districts, setDistricts] = useState<string[]>([]);
  const [cCountry, setCCountry] = useState('');
  const [cState, setCState] = useState('');
  const [cDistrict, setCDistrict] = useState('');
  const [cDestinations, setCDestinations] = useState<LocationSummary[]>([]);
  const [cDestinationId, setCDestinationId] = useState('');
  const [cDestLoading, setCDestLoading] = useState(false);
  const [cLandmarks, setCLandmarks] = useState<LocationSummary[]>([]);
  const [cLandmarkId, setCLandmarkId] = useState('');
  const [cLandmarksLoading, setCLandmarksLoading] = useState(false);
  const [cBaseCamps, setCBaseCamps] = useState<LocationSummary[]>([]);
  const [cBaseCampId, setCBaseCampId] = useState('');
  const [cBaseCampsLoading, setCBaseCampsLoading] = useState(false);
  const [cascadeError, setCascadeError] = useState<string | null>(null);

  // Load countries/states/districts facets when cascade opens or upper facet changes
  useEffect(() => {
    if (!cascade || !cascadeOpen) return;
    const controller = new AbortController();
    setCascadeError(null);
    void (async () => {
      try {
        const token = await getToken();
        if (!token || controller.signal.aborted) return;
        const facets = await fetchLocationFacets(
          token,
          { country: cCountry || undefined, state: cState || undefined },
          controller.signal,
        );
        if (controller.signal.aborted) return;
        setCountries(facets.countries);
        setStates(cCountry ? facets.states : []);
        setDistricts(cCountry && cState ? facets.districts : []);
      } catch (err) {
        if (controller.signal.aborted) return;
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setCascadeError(err instanceof Error ? err.message : 'Unable to load area filters.');
      }
    })();
    return () => controller.abort();
  }, [cascade, cascadeOpen, cCountry, cState, getToken]);

  // Load destinations in the chosen district
  useEffect(() => {
    if (!cascade || !cascadeOpen || !cDistrict) {
      setCDestinations([]);
      setCDestLoading(false);
      return;
    }
    const controller = new AbortController();
    setCDestLoading(true);
    setCascadeError(null);
    void (async () => {
      try {
        const token = await getToken();
        if (!token || controller.signal.aborted) return;
        const res = await fetchLocations(
          token,
          {
            country: cCountry || undefined,
            state: cState || undefined,
            district: cDistrict,
            type: DESTINATION_PICKER_TYPES,
            archived: 'active',
            pageSize: 100,
          },
          controller.signal,
        );
        if (controller.signal.aborted) return;
        setCDestinations(res.items.filter((i) => !excludeSet.has(i.id)));
      } catch (err) {
        if (controller.signal.aborted) return;
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setCascadeError(err instanceof Error ? err.message : 'Unable to load destinations.');
      } finally {
        if (!controller.signal.aborted) setCDestLoading(false);
      }
    })();
    return () => controller.abort();
  }, [cascade, cascadeOpen, cCountry, cState, cDistrict, excludeSet, getToken]);

  // Load landmarks and base camps related to selected destination
  useEffect(() => {
    if (!cascade || !cascadeOpen || !cDestinationId) {
      setCLandmarks([]);
      setCBaseCamps([]);
      setCLandmarksLoading(false);
      setCBaseCampsLoading(false);
      return;
    }
    const controller = new AbortController();
    setCLandmarksLoading(true);
    setCBaseCampsLoading(true);
    setCascadeError(null);
    void (async () => {
      try {
        const token = await getToken();
        if (!token || controller.signal.aborted) return;
        const [landmarksRes, baseCampsRes] = await Promise.all([
          fetchLocations(
            token,
            {
              relatedTo: cDestinationId,
              type: LANDMARK_PICKER_TYPES,
              archived: 'active',
              pageSize: 100,
            },
            controller.signal,
          ),
          fetchLocations(
            token,
            {
              relatedTo: cDestinationId,
              type: BASE_CAMP_PICKER_TYPES,
              archived: 'active',
              pageSize: 100,
            },
            controller.signal,
          ),
        ]);
        if (controller.signal.aborted) return;
        setCLandmarks(landmarksRes.items.filter((i) => !excludeSet.has(i.id)));
        setCBaseCamps(baseCampsRes.items.filter((i) => !excludeSet.has(i.id)));
      } catch (err) {
        if (controller.signal.aborted) return;
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setCascadeError(err instanceof Error ? err.message : 'Unable to load related places.');
      } finally {
        if (!controller.signal.aborted) {
          setCLandmarksLoading(false);
          setCBaseCampsLoading(false);
        }
      }
    })();
    return () => controller.abort();
  }, [cascade, cascadeOpen, cDestinationId, excludeSet, getToken]);

  const showSelectedCard = Boolean(value) && !isChanging;
  const activeOptionId =
    isOpen && activeIndex >= 0 && activeIndex < flatOptions.length
      ? `${listboxId}-opt-${activeIndex}`
      : undefined;

  let optionCounter = 0;

  return (
    <div
      ref={wrapperRef}
      onBlur={(e) => {
        // Tabbing out closes the list; moving inside it (for example to "Add a new place") does not.
        if (e.relatedTarget && !wrapperRef.current?.contains(e.relatedTarget)) {
          setIsOpen(false);
          setActiveIndex(-1);
        }
      }}
      className="flex w-full min-w-0 flex-col gap-1.5"
    >
      <label
        id={labelId}
        htmlFor={showSelectedCard ? undefined : inputId}
        className="font-label text-label-sm font-medium text-admin-gray-700"
      >
        {label}
      </label>

      {showSelectedCard ? (
        <div
          id={inputId}
          role="group"
          tabIndex={-1}
          aria-labelledby={labelId}
          className="flex flex-col gap-2 rounded-xl border border-admin-gray-200 bg-admin-gray-50 p-3 sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="min-w-0 flex-1">
            {selectedLoading ? (
              <p className="text-sm text-admin-gray-600">Loading linked place…</p>
            ) : selectedError ? (
              <div className="flex flex-wrap items-center gap-2">
                <p
                  role={selectedError.isPrivateNotFound ? undefined : 'alert'}
                  className="text-sm text-admin-gray-800"
                >
                  {selectedError.message}
                </p>
                {!selectedError.isPrivateNotFound && (
                  <button
                    type="button"
                    onClick={() => setSelectedRetryNonce((n) => n + 1)}
                    className="min-h-[44px] rounded-lg border border-admin-gray-300 bg-white px-3 text-xs font-semibold text-admin-gray-900 hover:bg-admin-gray-100"
                  >
                    Retry
                  </button>
                )}
              </div>
            ) : selectedPlace ? (
              <>
                <div className="flex flex-wrap items-center gap-2">
                  <MapPin className="h-4 w-4 shrink-0 text-admin-green-700" aria-hidden="true" />
                  <span className="break-words text-sm font-semibold text-admin-gray-900">
                    {selectedPlace.name}
                  </span>
                  {selectedPlace.isArchived && (
                    <span className="inline-flex items-center rounded-full bg-warning-container px-2 py-0.5 font-mono text-[11px] font-medium uppercase tracking-[0.04em] text-warning">
                      Archived
                    </span>
                  )}
                </div>
                <p className="mt-0.5 break-words text-xs text-admin-gray-600">
                  {summarizeMeta(selectedPlace)}
                </p>
              </>
            ) : null}
          </div>
          <div className="flex shrink-0 flex-wrap gap-2">
            {!selectedError?.isPrivateNotFound && !disabled && (
              <button
                type="button"
                onClick={() => {
                  setIsChanging(true);
                  setIsOpen(true);
                  window.setTimeout(() => inputRef.current?.focus(), 0);
                }}
                className="min-h-[44px] rounded-lg border border-admin-gray-300 bg-white px-3 text-xs font-semibold text-admin-gray-900 hover:border-admin-green-700"
              >
                Change
              </button>
            )}
            {!disabled && (
              <button
                type="button"
                onClick={handleClear}
                className="min-h-[44px] rounded-lg border border-admin-gray-300 bg-white px-3 text-xs font-semibold text-admin-gray-900 hover:border-error hover:text-error"
              >
                Clear
              </button>
            )}
          </div>
        </div>
      ) : (
        <div className="relative w-full min-w-0">
          <div className="relative flex w-full items-center">
            <Search
              className="pointer-events-none absolute left-3 h-4 w-4 text-admin-gray-400"
              aria-hidden="true"
            />
            <input
              ref={inputRef}
              id={inputId}
              type="text"
              role="combobox"
              aria-autocomplete="list"
              aria-expanded={isOpen}
              aria-controls={listboxId}
              aria-activedescendant={activeOptionId}
              aria-describedby={helpText ? helpId : undefined}
              disabled={disabled}
              value={query}
              placeholder="Search saved places…"
              onFocus={() => {
                if (!disabled) setIsOpen(true);
              }}
              onChange={(e) => {
                setQuery(e.target.value);
                setIsOpen(true);
                setActiveIndex(-1);
              }}
              onKeyDown={handleKeyDown}
              className="studio-raw min-h-[44px] w-full rounded-xl border border-admin-gray-300 bg-white pl-9 pr-3 text-base text-admin-gray-900 placeholder:text-admin-gray-400 focus:border-admin-green-700 focus:outline-none focus:ring-2 focus:ring-admin-green-700/20 disabled:opacity-60"
            />
          </div>

          {isOpen && (
            <div className="absolute left-0 right-0 z-40 mt-1 max-h-72 w-full overflow-y-auto overflow-x-hidden rounded-xl border border-admin-gray-200 bg-white shadow-lg">
              {isSearching ? (
                <div className="px-3 py-3 text-sm text-admin-gray-500">Searching places…</div>
              ) : searchError ? (
                <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-3 text-sm text-error">
                  <span role="alert">{searchError}</span>
                  <button
                    type="button"
                    onClick={() => setSearchRetryNonce((n) => n + 1)}
                    className="min-h-[44px] rounded-lg border border-admin-gray-300 bg-white px-3 text-xs font-semibold text-admin-gray-900"
                  >
                    Retry
                  </button>
                </div>
              ) : flatOptions.length === 0 ? (
                <div className="px-3 py-3 text-sm text-admin-gray-500">
                  {debouncedQuery
                    ? 'No matching places found.'
                    : 'Start typing to search saved places.'}
                </div>
              ) : (
                <ul id={listboxId} role="listbox" aria-labelledby={labelId} className="py-1">
                  {groups.map((group) => (
                    <li key={group.key} role="presentation">
                      {group.heading && (
                        <div className="px-3 pb-1 pt-2 font-mono text-[11px] font-semibold uppercase tracking-[0.06em] text-admin-gray-500">
                          {group.heading}
                        </div>
                      )}
                      <ul role="group" aria-label={group.heading ?? label} className="m-0 p-0">
                        {group.items.map((item) => {
                          const idx = optionCounter;
                          optionCounter += 1;
                          const isActive = idx === activeIndex;
                          const optId = `${listboxId}-opt-${idx}`;
                          return (
                            <li
                              key={item.id}
                              id={optId}
                              role="option"
                              aria-selected={isActive || value === item.id}
                              onMouseDown={(e) => {
                                e.preventDefault();
                                pickPlace(item);
                              }}
                              onMouseEnter={() => setActiveIndex(idx)}
                              className={`flex min-h-[44px] cursor-pointer flex-col justify-center gap-0.5 px-3 py-2 text-left transition-colors ${
                                isActive
                                  ? 'bg-admin-green-50 text-admin-gray-900'
                                  : 'text-admin-gray-900 hover:bg-admin-gray-50'
                              }`}
                            >
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="break-words text-sm font-semibold">
                                  {item.name}
                                </span>
                                {item.isArchived && (
                                  <span className="rounded-full bg-warning-container px-2 py-0.5 font-mono text-[10px] uppercase text-warning">
                                    Archived
                                  </span>
                                )}
                              </div>
                              <span className="break-words text-xs text-admin-gray-600">
                                {summarizeMeta(item)}
                              </span>
                            </li>
                          );
                        })}
                      </ul>
                    </li>
                  ))}
                </ul>
              )}

              {canCreate && onCreate && (
                <div className="border-t border-admin-gray-100 p-2">
                  <button
                    type="button"
                    onClick={() => {
                      const typed = query.trim();
                      setIsOpen(false);
                      onCreate(typed);
                    }}
                    className="flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-lg border border-dashed border-admin-green-700/50 bg-admin-green-50/60 px-3 text-sm font-semibold text-admin-green-800 hover:bg-admin-green-100"
                  >
                    <Plus className="h-4 w-4 shrink-0" aria-hidden="true" />
                    Add a new place
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Provide an empty listbox target when closed so aria-controls always resolves */}
          {!isOpen && <ul id={listboxId} role="listbox" hidden className="hidden" />}
        </div>
      )}

      {helpText && (
        <p id={helpId} className="text-xs text-admin-gray-500">
          {helpText}
        </p>
      )}

      {/* Action row for Create / Browse by area / Cancel change */}
      <div className="flex flex-wrap items-center gap-2">
        {isChanging && value && (
          <button
            type="button"
            onClick={() => {
              setIsChanging(false);
              setIsOpen(false);
              setQuery('');
            }}
            className="min-h-[44px] rounded-lg border border-admin-gray-300 bg-white px-3 text-xs font-semibold text-admin-gray-800 hover:bg-admin-gray-100"
          >
            Keep current place
          </button>
        )}
        {cascade && !disabled && (
          <button
            type="button"
            aria-expanded={cascadeOpen}
            aria-controls={cascadeId}
            onClick={() => setCascadeOpen((open) => !open)}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-admin-gray-300 bg-white px-3 text-xs font-semibold text-admin-gray-800 hover:border-admin-green-700"
          >
            <ChevronDown
              className={`h-4 w-4 transition-transform motion-reduce:transition-none ${
                cascadeOpen ? 'rotate-180' : ''
              }`}
              aria-hidden="true"
            />
            Browse by area
          </button>
        )}
        {canCreate && onCreate && !disabled && !isOpen && (
          <button
            type="button"
            onClick={() => onCreate(query.trim())}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-admin-gray-300 bg-white px-3 text-xs font-semibold text-admin-green-800 hover:border-admin-green-700"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            Add a new place
          </button>
        )}
      </div>

      {cascade && cascadeOpen && (
        <div
          id={cascadeId}
          className="mt-1 grid w-full min-w-0 grid-cols-1 gap-3 rounded-xl border border-admin-gray-200 bg-admin-gray-50 p-3 sm:grid-cols-2 lg:grid-cols-3"
        >
          {cascadeError && (
            <p role="alert" className="col-span-full text-xs text-error">
              {cascadeError}
            </p>
          )}

          <label className="flex min-w-0 flex-col gap-1">
            <span className="text-xs font-medium text-admin-gray-700">Country</span>
            <select
              aria-label="Browse country"
              value={cCountry}
              onChange={(e) => {
                setCCountry(e.target.value);
                setCState('');
                setCDistrict('');
                setCDestinationId('');
                setCLandmarkId('');
                setCBaseCampId('');
              }}
              className="studio-raw min-h-[44px] w-full rounded-lg border border-admin-gray-300 bg-white px-3 text-base text-admin-gray-900"
            >
              <option value="">Choose country</option>
              {countries.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </label>

          <label className="flex min-w-0 flex-col gap-1">
            <span className="text-xs font-medium text-admin-gray-700">State</span>
            <select
              aria-label="Browse state"
              disabled={!cCountry}
              value={cState}
              onChange={(e) => {
                setCState(e.target.value);
                setCDistrict('');
                setCDestinationId('');
                setCLandmarkId('');
                setCBaseCampId('');
              }}
              className="studio-raw min-h-[44px] w-full rounded-lg border border-admin-gray-300 bg-white px-3 text-base text-admin-gray-900 disabled:opacity-50"
            >
              <option value="">Choose state</option>
              {states.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </label>

          <label className="flex min-w-0 flex-col gap-1">
            <span className="text-xs font-medium text-admin-gray-700">District</span>
            <select
              aria-label="Browse district"
              disabled={!cState}
              value={cDistrict}
              onChange={(e) => {
                setCDistrict(e.target.value);
                setCDestinationId('');
                setCLandmarkId('');
                setCBaseCampId('');
              }}
              className="studio-raw min-h-[44px] w-full rounded-lg border border-admin-gray-300 bg-white px-3 text-base text-admin-gray-900 disabled:opacity-50"
            >
              <option value="">Choose district</option>
              {districts.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
          </label>

          <div className="flex min-w-0 flex-col gap-1">
            <label htmlFor={`${cascadeId}-dest`} className="text-xs font-medium text-admin-gray-700">
              Destination
            </label>
            <select
              id={`${cascadeId}-dest`}
              aria-label="Browse destination"
              disabled={!cDistrict || cDestLoading}
              value={cDestinationId}
              onChange={(e) => {
                setCDestinationId(e.target.value);
                setCLandmarkId('');
                setCBaseCampId('');
              }}
              className="studio-raw min-h-[44px] w-full rounded-lg border border-admin-gray-300 bg-white px-3 text-base text-admin-gray-900 disabled:opacity-50"
            >
              <option value="">
                {cDestLoading ? 'Loading…' : 'Choose destination'}
              </option>
              {cDestinations.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
            {cDistrict && !cDestLoading && cDestinations.length === 0 && (
              <span className="text-xs text-admin-gray-500">No places saved here yet.</span>
            )}
            <button
              type="button"
              disabled={!cDestinationId}
              onClick={() => {
                const match = cDestinations.find((i) => i.id === cDestinationId);
                if (match) pickPlace(match);
              }}
              className="min-h-[44px] w-full rounded-lg border border-admin-gray-300 bg-white px-3 text-xs font-semibold text-admin-gray-900 hover:border-admin-green-700 disabled:opacity-50"
            >
              Use this place
            </button>
          </div>

          <div className="flex min-w-0 flex-col gap-1">
            <label
              htmlFor={`${cascadeId}-landmark`}
              className="text-xs font-medium text-admin-gray-700"
            >
              Landmark or summit
            </label>
            <select
              id={`${cascadeId}-landmark`}
              aria-label="Browse landmark or summit"
              disabled={!cDestinationId || cLandmarksLoading}
              value={cLandmarkId}
              onChange={(e) => setCLandmarkId(e.target.value)}
              className="studio-raw min-h-[44px] w-full rounded-lg border border-admin-gray-300 bg-white px-3 text-base text-admin-gray-900 disabled:opacity-50"
            >
              <option value="">
                {cLandmarksLoading ? 'Loading…' : 'Choose landmark or summit'}
              </option>
              {cLandmarks.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
            {cDestinationId && !cLandmarksLoading && cLandmarks.length === 0 && (
              <span className="text-xs text-admin-gray-500">No places saved here yet.</span>
            )}
            <button
              type="button"
              disabled={!cLandmarkId}
              onClick={() => {
                const match = cLandmarks.find((i) => i.id === cLandmarkId);
                if (match) pickPlace(match);
              }}
              className="min-h-[44px] w-full rounded-lg border border-admin-gray-300 bg-white px-3 text-xs font-semibold text-admin-gray-900 hover:border-admin-green-700 disabled:opacity-50"
            >
              Use this place
            </button>
          </div>

          <div className="flex min-w-0 flex-col gap-1">
            <label
              htmlFor={`${cascadeId}-basecamp`}
              className="text-xs font-medium text-admin-gray-700"
            >
              Base camp
            </label>
            <select
              id={`${cascadeId}-basecamp`}
              aria-label="Browse base camp"
              disabled={!cDestinationId || cBaseCampsLoading}
              value={cBaseCampId}
              onChange={(e) => setCBaseCampId(e.target.value)}
              className="studio-raw min-h-[44px] w-full rounded-lg border border-admin-gray-300 bg-white px-3 text-base text-admin-gray-900 disabled:opacity-50"
            >
              <option value="">
                {cBaseCampsLoading ? 'Loading…' : 'Choose base camp'}
              </option>
              {cBaseCamps.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
            {cDestinationId && !cBaseCampsLoading && cBaseCamps.length === 0 && (
              <span className="text-xs text-admin-gray-500">No places saved here yet.</span>
            )}
            <button
              type="button"
              disabled={!cBaseCampId}
              onClick={() => {
                const match = cBaseCamps.find((i) => i.id === cBaseCampId);
                if (match) pickPlace(match);
              }}
              className="min-h-[44px] w-full rounded-lg border border-admin-gray-300 bg-white px-3 text-xs font-semibold text-admin-gray-900 hover:border-admin-green-700 disabled:opacity-50"
            >
              Use this place
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
