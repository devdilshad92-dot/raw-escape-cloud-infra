import { useEffect, useRef, useState } from 'react';
import { fetchLocation, fetchLocations } from '../../../services/locationsApi';
import { LOCATION_STATUS_LABELS, type LocationDetail, type LocationSummary } from '../../../types/locations';
import {
  mergePatches,
  trekSuggestions,
  type SuggestionDraft,
  type SuggestionPatch,
  type SuggestionState,
  type TrekSuggestion,
} from '../../../utils/locationSuggestions';
import { PRIMARY_BTN, SECONDARY_BTN } from './styles';

interface LocationSuggestionsProps {
  locationId: string | null;
  /** Raise this number when a place has just been picked, to open the panel by itself. */
  pickedCount: number;
  draft: SuggestionDraft;
  onApply: (patch: SuggestionPatch) => void;
  getToken: () => Promise<string | null>;
}

interface Loaded {
  place: LocationDetail;
  related: LocationSummary[];
}

interface Applied {
  key: string;
  label: string;
  placeName: string;
  patch: SuggestionPatch;
  before: SuggestionPatch;
}

const STATE_LABEL: Record<SuggestionState, string> = {
  missing: 'Missing',
  same: 'Same',
  different: 'Different',
};
const STATE_STYLE: Record<SuggestionState, string> = {
  missing: 'bg-admin-green-100 text-admin-green-700',
  same: 'bg-admin-gray-100 text-admin-gray-700',
  different: 'bg-amber-100 text-amber-800',
};

/** Reviews what a saved place could fill in. The trek changes only when a button is pressed. */
export function LocationSuggestions({
  locationId,
  pickedCount,
  draft,
  onApply,
  getToken,
}: LocationSuggestionsProps) {
  const [open, setOpen] = useState(false);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  /** Ticks changed by hand; everything else follows the default for its state. */
  const [ticks, setTicks] = useState<Record<string, boolean>>({});
  const [applied, setApplied] = useState<Applied[]>([]);
  const tokenRef = useRef(getToken);
  useEffect(() => {
    tokenRef.current = getToken;
  });

  const [seen, setSeen] = useState({ locationId, pickedCount });
  if (seen.locationId !== locationId || seen.pickedCount !== pickedCount) {
    setSeen({ locationId, pickedCount });
    setLoaded(null);
    setError(null);
    setTicks({});
    setOpen(Boolean(locationId) && seen.pickedCount !== pickedCount);
  }

  useEffect(() => {
    if (!open || !locationId) return undefined;
    const controller = new AbortController();
    void (async () => {
      try {
        const token = await tokenRef.current();
        if (!token) throw new Error('Administrator session expired.');
        const place = await fetchLocation(token, locationId, controller.signal);
        const ids = place.related
          .filter((r) => r.direction === 'out' && !r.isArchived)
          .map((r) => r.id);
        const related = ids.length
          ? (await fetchLocations(token, { ids, pageSize: 50 }, controller.signal)).items
          : [];
        if (!controller.signal.aborted) setLoaded({ place, related });
      } catch (err) {
        if (controller.signal.aborted) return;
        setError(err instanceof Error ? err.message : 'Unable to load this place.');
      }
    })();
    return () => controller.abort();
  }, [open, locationId, attempt]);

  // A row disappears once the field no longer holds what was applied.
  const stillApplied = applied.filter((item) =>
    Object.entries(item.patch).every(([key, value]) => draft[key as keyof SuggestionDraft] === value),
  );

  const apply = (rows: TrekSuggestion[]) => {
    if (!loaded || rows.length === 0) return;
    const next: Applied[] = rows.map((row) => ({
      key: row.key,
      label: row.label,
      placeName: loaded.place.name,
      patch: row.patch,
      before: Object.fromEntries(
        Object.keys(row.patch).map((key) => [key, draft[key as keyof SuggestionDraft]]),
      ) as SuggestionPatch,
    }));
    setApplied((prev) => [...prev.filter((p) => !next.some((n) => n.key === p.key)), ...next]);
    onApply(mergePatches(rows));
    setTicks({});
    setOpen(false);
  };

  if (!locationId && stillApplied.length === 0) return null;
  const rows = loaded ? trekSuggestions(loaded.place, loaded.related, draft) : [];
  const isTicked = (row: TrekSuggestion) => ticks[row.key] ?? row.state === 'missing';
  const empty = rows.filter((row) => row.state === 'missing');
  const selected = rows.filter((row) => row.state !== 'same' && isTicked(row));

  return (
    <div className="mt-2 flex flex-col gap-3">
      {locationId && !open && (
        <button type="button" onClick={() => setOpen(true)} className={`${SECONDARY_BTN} self-start`}>
          Suggestions from this place
        </button>
      )}
      {open && (
        <section
          aria-label="Suggestions from this place"
          className="rounded-xl border border-admin-gray-200 bg-admin-gray-50 p-3 sm:p-4"
        >
          {error ? (
            <div role="alert" className="flex flex-col gap-2 text-sm text-danger-ink">
              <p>{error}</p>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setError(null);
                    setAttempt((n) => n + 1);
                  }}
                  className={SECONDARY_BTN}
                >
                  Try again
                </button>
                <button type="button" onClick={() => setOpen(false)} className={SECONDARY_BTN}>
                  Close
                </button>
              </div>
            </div>
          ) : !loaded ? (
            <p aria-busy="true" className="text-sm text-admin-gray-600">
              Loading suggestions…
            </p>
          ) : (
            <>
              <h3 className="text-sm font-semibold text-admin-gray-900">
                Suggestions from {loaded.place.name}
              </h3>
              <p className="mt-0.5 break-words text-xs text-admin-gray-600">
                {[
                  LOCATION_STATUS_LABELS[loaded.place.status],
                  loaded.place.country,
                  loaded.place.timezone,
                  loaded.place.source && `Source: ${loaded.place.source}`,
                ]
                  .filter(Boolean)
                  .join(' · ')}
                {loaded.place.mapUrl && (
                  <>
                    {' · '}
                    <a
                      href={loaded.place.mapUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="underline"
                    >
                      Open map
                    </a>
                  </>
                )}
              </p>
              {rows.length === 0 ? (
                <p className="mt-3 text-sm text-admin-gray-600">This place has no details to suggest.</p>
              ) : (
                <ul className="mt-3 flex flex-col divide-y divide-admin-gray-200 rounded-lg border border-admin-gray-200 bg-white">
                  {rows.map((row) => (
                    <li key={row.key}>
                      <label className="flex min-h-[44px] items-start gap-3 p-3">
                        <input
                          type="checkbox"
                          aria-label={`Use suggested ${row.label}`}
                          checked={row.state !== 'same' && isTicked(row)}
                          disabled={row.state === 'same'}
                          onChange={(e) => setTicks((p) => ({ ...p, [row.key]: e.target.checked }))}
                          className="mt-0.5 h-5 w-5 shrink-0 accent-primary"
                        />
                        <span className="min-w-0 flex-1 break-words text-sm">
                          <span className="flex flex-wrap items-center gap-2">
                            <span className="font-semibold text-admin-gray-900">{row.label}</span>
                            <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${STATE_STYLE[row.state]}`}>
                              {STATE_LABEL[row.state]}
                            </span>
                          </span>
                          {row.state === 'different' && (
                            <span className="block text-admin-gray-600">Now: {row.current}</span>
                          )}
                          <span className="block text-admin-gray-900">{row.suggested}</span>
                          <span className="block text-xs text-admin-gray-600">{row.source}</span>
                        </span>
                      </label>
                    </li>
                  ))}
                </ul>
              )}
              <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                <button type="button" disabled={empty.length === 0} onClick={() => apply(empty)} className={PRIMARY_BTN}>
                  Fill empty fields
                </button>
                <button type="button" disabled={selected.length === 0} onClick={() => apply(selected)} className={SECONDARY_BTN}>
                  Apply selected
                </button>
                <button type="button" onClick={() => setOpen(false)} className={SECONDARY_BTN}>
                  Cancel
                </button>
              </div>
            </>
          )}
        </section>
      )}
      <div role="status">
        {stillApplied.length > 0 && (
          <ul className="flex flex-col gap-1">
            {stillApplied.map((item) => (
              <li key={item.key} className="flex flex-wrap items-center justify-between gap-x-3 rounded-lg bg-admin-green-100 px-3 text-sm text-admin-green-700">
                <span className="min-w-0 break-words py-2">
                  {item.label}: filled from {item.placeName}
                </span>
                <button
                  type="button"
                  aria-label={`Undo ${item.label}`}
                  onClick={() => {
                    onApply(item.before);
                    setApplied((prev) => prev.filter((p) => p.key !== item.key));
                  }}
                  className="min-h-[44px] px-2 font-semibold underline"
                >
                  Undo
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
