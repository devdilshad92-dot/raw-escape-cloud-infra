import { ArrowLeft, CheckCircle2, ExternalLink, MapPin, Star, X } from 'lucide-react';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useFocusTrap } from '../../../hooks/useFocusTrap';
import { useLocationShortcuts } from '../../../hooks/useLocationShortcuts';
import {
  archiveLocation,
  fetchLocation,
  fetchLocationUsage,
  restoreLocation,
  verifyLocation,
} from '../../../services/locationsApi';
import {
  LOCATION_RELATION_LABELS,
  LOCATION_STATUS_LABELS,
  LOCATION_TYPE_LABELS,
  formatElevationM,
  formatLocationArea,
  metresToFeet,
  type LocationDetail,
  type LocationUsageTripItem,
} from '../../../types/locations';
import { formatDateTimeIst } from '../../../utils/batchLifecycle';
import { LocationForm } from './LocationForm';

export interface LocationDrawerProps {
  isOpen: boolean;
  initialMode: 'view' | 'create' | 'edit';
  locationId?: string | null;
  initialName?: string;
  getToken: () => Promise<string | null>;
  adminId?: string;
  canManage: boolean;
  canVerify: boolean;
  onClose: () => void;
  onSaved?: (detail: LocationDetail) => void;
  /** Called only for a newly added place, so a form can pick it. */
  onCreated?: (detail: LocationDetail) => void;
  /** Offers "Use this place" while viewing, for example for an existing match. */
  onUse?: (detail: LocationDetail) => void;
}

interface NavEntry {
  mode: 'view' | 'create' | 'edit';
  id: string | null;
  initialName?: string;
}

function statusPillClass(status: string): string {
  if (status === 'VERIFIED') {
    return 'inline-flex items-center rounded-full px-2.5 py-0.5 font-mono text-[11px] font-medium uppercase tracking-[0.04em] bg-admin-green-100 text-admin-green-700';
  }
  return 'inline-flex items-center rounded-full px-2.5 py-0.5 font-mono text-[11px] font-medium uppercase tracking-[0.04em] bg-warning-container text-warning';
}

export function LocationDrawer({
  isOpen,
  initialMode,
  locationId = null,
  initialName,
  getToken,
  adminId,
  canManage,
  canVerify,
  onClose,
  onSaved,
  onCreated,
  onUse,
}: LocationDrawerProps) {
  const titleId = useId();
  const drawerRef = useRef<HTMLDivElement>(null);
  const { favourites, toggleFavourite, addRecent } = useLocationShortcuts(adminId);

  const [stack, setStack] = useState<NavEntry[]>([
    { mode: initialMode, id: locationId ?? null, initialName },
  ]);
  const current = stack[stack.length - 1];

  const [loadedDetail, setDetail] = useState<LocationDetail | null>(null);
  const detail = loadedDetail?.id === current.id ? loadedDetail : null;
  const [usageTrips, setUsageTrips] = useState<LocationUsageTripItem[]>([]);
  const [isFetching, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // A refresh of the place already on screen keeps it visible.
  const isLoading = isFetching && !detail;
  const [actionBusy, setActionBusy] = useState(false);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [confirmArchive, setConfirmArchive] = useState(false);

  const [formDirty, setFormDirty] = useState(false);
  const [discardAction, setDiscardAction] = useState<null | (() => void)>(null);

  // Reset stack when drawer opens for a new target
  useEffect(() => {
    if (!isOpen) return;
    setStack([{ mode: initialMode, id: locationId ?? null, initialName }]);
    setDetail(null);
    setUsageTrips([]);
    setError(null);
    setActionNotice(null);
    setConfirmArchive(false);
    setFormDirty(false);
    setDiscardAction(null);
  }, [isOpen, initialMode, locationId, initialName]);

  const loadDetail = useCallback(
    async (id: string, signal?: AbortSignal) => {
      setIsLoading(true);
      setError(null);
      // Never show the previous place's facts under a place that failed to load.
      setDetail((prev) => (prev?.id === id ? prev : null));
      setConfirmArchive(false);
      try {
        const token = await getToken();
        if (!token || signal?.aborted) return;
        const [loaded, usage] = await Promise.all([
          fetchLocation(token, id, signal),
          fetchLocationUsage(token, id, signal).catch(() => ({ trips: [] })),
        ]);
        if (signal?.aborted) return;
        setDetail(loaded);
        setUsageTrips(usage.trips);
        addRecent(loaded.id);
      } catch (err) {
        if (signal?.aborted) return;
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setError(err instanceof Error ? err.message : 'Unable to load place details.');
      } finally {
        if (!signal?.aborted) setIsLoading(false);
      }
    },
    [getToken, addRecent],
  );

  useEffect(() => {
    if (!isOpen) return;
    if (current.mode === 'create' || !current.id) {
      setIsLoading(false);
      setError(null);
      return;
    }
    const controller = new AbortController();
    void loadDetail(current.id, controller.signal);
    return () => controller.abort();
  }, [isOpen, current.mode, current.id, loadDetail]);

  const guardUnsaved = useCallback(
    (proceed: () => void) => {
      if ((current.mode === 'create' || current.mode === 'edit') && formDirty) {
        setDiscardAction(() => proceed);
        return;
      }
      proceed();
    },
    [current.mode, formDirty],
  );

  const requestClose = useCallback(() => {
    guardUnsaved(() => {
      setFormDirty(false);
      setDiscardAction(null);
      onClose();
    });
  }, [guardUnsaved, onClose]);

  useFocusTrap(isOpen, drawerRef, requestClose);

  if (!isOpen) return null;

  const pushEntry = (entry: NavEntry) => {
    guardUnsaved(() => {
      setFormDirty(false);
      setDiscardAction(null);
      setActionNotice(null);
      setConfirmArchive(false);
      setStack((prev) => [...prev, entry]);
    });
  };

  const handleBack = () => {
    if (stack.length <= 1) return;
    guardUnsaved(() => {
      setFormDirty(false);
      setDiscardAction(null);
      setActionNotice(null);
      setConfirmArchive(false);
      setStack((prev) => prev.slice(0, -1));
    });
  };

  /** Leave the form for the place itself, without a duplicate step for Back. */
  const replaceWithView = (id: string) => {
    setStack((prev) => {
      const rest = prev.slice(0, -1);
      const last = rest[rest.length - 1];
      return last?.mode === 'view' && last.id === id ? rest : [...rest, { mode: 'view', id }];
    });
  };

  const handleFormCancel = () => {
    guardUnsaved(() => {
      setFormDirty(false);
      setDiscardAction(null);
      if (current.mode === 'edit' && current.id) {
        replaceWithView(current.id);
      } else if (stack.length > 1) {
        setStack((prev) => prev.slice(0, -1));
      } else {
        onClose();
      }
    });
  };

  const handleFormSaved = (saved: LocationDetail) => {
    setFormDirty(false);
    setDiscardAction(null);
    setDetail(saved);
    onSaved?.(saved);
    addRecent(saved.id);
    replaceWithView(saved.id);
    setActionNotice(current.mode === 'create' ? 'Place saved.' : 'Changes saved.');
    if (current.mode === 'create') onCreated?.(saved);
  };

  const runAction = async (
    action: () => Promise<LocationDetail>,
    successMsg: string,
  ) => {
    if (actionBusy) return;
    setActionBusy(true);
    setError(null);
    setActionNotice(null);
    try {
      const updated = await action();
      setDetail(updated);
      setConfirmArchive(false);
      setActionNotice(successMsg);
      onSaved?.(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Action failed.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleVerify = async () => {
    if (!detail) return;
    const token = await getToken();
    if (!token) {
      setError('Administrator session expired. Please sign in again.');
      return;
    }
    await runAction(() => verifyLocation(token, detail.id), 'Place marked as verified.');
  };

  const handleArchive = async () => {
    if (!detail) return;
    const token = await getToken();
    if (!token) {
      setError('Administrator session expired. Please sign in again.');
      return;
    }
    await runAction(() => archiveLocation(token, detail.id), 'Place archived.');
  };

  const handleRestore = async () => {
    if (!detail) return;
    const token = await getToken();
    if (!token) {
      setError('Administrator session expired. Please sign in again.');
      return;
    }
    await runAction(() => restoreLocation(token, detail.id), 'Place restored.');
  };

  const isFavourite = detail ? favourites.includes(detail.id) : false;
  const hasSource = Boolean(detail?.source && detail.source.trim());
  const headingText =
    current.mode === 'create'
      ? 'Add place'
      : current.mode === 'edit'
        ? `Edit ${detail?.name ?? 'place'}`
        : detail?.name ?? 'Place';

  const coordsText =
    detail &&
    detail.latitude !== null &&
    detail.latitude !== undefined &&
    detail.longitude !== null &&
    detail.longitude !== undefined
      ? `${detail.latitude}, ${detail.longitude}`
      : null;

  const elevMText = detail ? formatElevationM(detail.elevationM) : null;
  const elevFtText =
    detail && detail.elevationM !== null && detail.elevationM !== undefined
      ? `${metresToFeet(detail.elevationM).toLocaleString('en-IN')} ft`
      : null;

  const archiveImpactText =
    detail && detail.tripCount > 0
      ? `${detail.tripCount} trek${detail.tripCount === 1 ? ' uses' : 's use'} this place. They keep it and nothing on them changes.`
      : 'Archive this place? It will be hidden from default lists and pickers until restored.';

  return createPortal(
    <div
      className="admin-studio fixed inset-0 z-50 flex justify-end bg-admin-gray-900/40 backdrop-blur-sm"
      role="presentation"
      onClick={requestClose}
      onSubmit={(e) => {
        // Prevent portal events from bubbling into any parent React form tree.
        e.stopPropagation();
      }}
    >
      <div
        ref={drawerRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        className="flex h-[100dvh] w-full flex-col bg-white shadow-2xl sm:max-w-xl sm:border-l sm:border-admin-gray-200"
      >
        <header className="flex items-start justify-between gap-3 border-b border-admin-gray-200 px-4 py-3.5 sm:px-6">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              {stack.length > 1 && (
                <button
                  type="button"
                  onClick={handleBack}
                  className="inline-flex min-h-[44px] items-center gap-1 rounded-lg border border-admin-gray-200 bg-white px-2.5 text-xs font-semibold text-admin-gray-800 hover:bg-admin-gray-100"
                >
                  <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                  Back
                </button>
              )}
              <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.06em] text-admin-gold-800">
                Location library
              </p>
            </div>
            <h2
              id={titleId}
              className="mt-1 break-words font-headline text-title-lg text-admin-gray-900"
            >
              {headingText}
            </h2>
            {current.mode === 'view' && detail && (
              <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                <span className={statusPillClass(detail.status)}>
                  {LOCATION_STATUS_LABELS[detail.status] ?? detail.status}
                </span>
                {detail.isArchived && (
                  <span className="inline-flex items-center rounded-full bg-warning-container px-2.5 py-0.5 font-mono text-[11px] font-medium uppercase tracking-[0.04em] text-warning">
                    Archived
                  </span>
                )}
                {detail.isPublic && (
                  <span className="inline-flex items-center rounded-full bg-admin-gray-100 px-2.5 py-0.5 font-mono text-[11px] font-medium uppercase tracking-[0.04em] text-admin-gray-700">
                    Public
                  </span>
                )}
              </div>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {current.mode === 'view' && detail && (
              <button
                type="button"
                aria-pressed={isFavourite}
                aria-label={
                  isFavourite
                    ? `Remove ${detail.name} from favourites`
                    : `Add ${detail.name} to favourites`
                }
                onClick={() => toggleFavourite(detail.id)}
                className="inline-flex h-11 w-11 items-center justify-center rounded-full border border-admin-gray-200 bg-white text-admin-gray-700 hover:bg-admin-gray-100"
              >
                <Star
                  className={`h-5 w-5 ${
                    isFavourite ? 'fill-amber-500 text-amber-500' : ''
                  }`}
                  aria-hidden="true"
                />
              </button>
            )}
            <button
              type="button"
              aria-label="Close place drawer"
              onClick={requestClose}
              className="inline-flex h-11 w-11 items-center justify-center rounded-full border border-admin-gray-200 bg-white text-admin-gray-700 hover:bg-admin-gray-100"
            >
              <X className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>
        </header>

        {discardAction && (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-2 border-b border-warning/40 bg-warning-container/60 px-4 py-3 text-sm text-admin-gray-900 sm:px-6"
          >
            <span className="font-medium">Discard your changes?</span>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setDiscardAction(null)}
                className="min-h-[44px] rounded-lg border border-admin-gray-300 bg-white px-3 text-xs font-semibold text-admin-gray-900"
              >
                Keep editing
              </button>
              <button
                type="button"
                onClick={() => {
                  const fn = discardAction;
                  setDiscardAction(null);
                  setFormDirty(false);
                  fn();
                }}
                className="min-h-[44px] rounded-lg bg-error px-3 text-xs font-semibold text-white"
              >
                Discard
              </button>
            </div>
          </div>
        )}

        {current.mode === 'create' ? (
          <LocationForm
            key={`create-${stack.length}`}
            mode="create"
            initialName={current.initialName}
            getToken={getToken}
            adminId={adminId}
            onSaved={handleFormSaved}
            onCancel={handleFormCancel}
            onOpenDuplicate={(id) => pushEntry({ mode: 'view', id })}
            onDirtyChange={setFormDirty}
          />
        ) : current.mode === 'edit' ? (
          isLoading ? (
            <div aria-busy="true" className="flex-1 p-6 text-sm text-admin-gray-500">
              Loading place…
            </div>
          ) : detail ? (
            <LocationForm
              key={`edit-${detail.id}-${detail.updatedAt}`}
              mode="edit"
              initialDetail={detail}
              getToken={getToken}
              adminId={adminId}
              onSaved={handleFormSaved}
              onCancel={handleFormCancel}
              onOpenDuplicate={(id) => pushEntry({ mode: 'view', id })}
              onDirtyChange={setFormDirty}
            />
          ) : (
            <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
              <p role="alert" className="text-sm text-error">
                {error ?? 'Place could not be loaded.'}
              </p>
              {current.id && (
                <button
                  type="button"
                  onClick={() => void loadDetail(current.id!)}
                  className="min-h-[44px] rounded-lg bg-admin-green-700 px-4 text-sm font-semibold text-white"
                >
                  Retry
                </button>
              )}
            </div>
          )
        ) : isLoading ? (
          <div aria-busy="true" className="flex-1 p-6 text-sm text-admin-gray-500">
            Loading place details…
          </div>
        ) : error && !detail ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
            <p role="alert" className="text-sm text-error">
              {error}
            </p>
            {current.id && (
              <button
                type="button"
                onClick={() => void loadDetail(current.id!)}
                className="min-h-[44px] rounded-lg bg-admin-green-700 px-4 text-sm font-semibold text-white"
              >
                Retry
              </button>
            )}
          </div>
        ) : detail ? (
          <>
            <div className="flex-1 space-y-6 overflow-y-auto px-4 py-4 sm:px-6">
              {actionNotice && (
                <p
                  role="status"
                  className="rounded-xl border border-admin-green-700/30 bg-admin-green-50 px-3 py-2 text-sm text-admin-green-800"
                >
                  {actionNotice}
                </p>
              )}
              {error && (
                <p
                  role="alert"
                  className="rounded-xl border border-error/40 bg-error-container/40 px-3 py-2 text-sm text-error"
                >
                  {error}
                </p>
              )}

              {/* Facts */}
              <section aria-label="Place facts" className="space-y-3">
                <dl className="grid grid-cols-1 gap-3 rounded-xl border border-admin-gray-200 bg-admin-gray-50 p-3.5 text-sm sm:grid-cols-2">
                  <div>
                    <dt className="font-mono text-[11px] uppercase tracking-[0.06em] text-admin-gray-500">
                      Types
                    </dt>
                    <dd className="mt-0.5 text-admin-gray-900">
                      {detail.types.map((t) => LOCATION_TYPE_LABELS[t] ?? t).join(', ')}
                    </dd>
                  </div>
                  <div>
                    <dt className="font-mono text-[11px] uppercase tracking-[0.06em] text-admin-gray-500">
                      Area
                    </dt>
                    <dd className="mt-0.5 text-admin-gray-900">
                      {[detail.town, detail.region, formatLocationArea(detail)]
                        .filter(Boolean)
                        .join(', ') || '—'}
                    </dd>
                  </div>
                  {detail.countryCode && (
                    <div>
                      <dt className="font-mono text-[11px] uppercase tracking-[0.06em] text-admin-gray-500">
                        Country code
                      </dt>
                      <dd className="mt-0.5 font-mono text-admin-gray-900">
                        {detail.countryCode}
                      </dd>
                    </div>
                  )}
                  <div>
                    <dt className="font-mono text-[11px] uppercase tracking-[0.06em] text-admin-gray-500">
                      Elevation
                    </dt>
                    <dd className="mt-0.5 font-mono tabular-nums text-admin-gray-900">
                      {elevMText !== null ? `${elevMText} (${elevFtText})` : '—'}
                    </dd>
                  </div>
                  <div>
                    <dt className="font-mono text-[11px] uppercase tracking-[0.06em] text-admin-gray-500">
                      Coordinates
                    </dt>
                    <dd className="mt-0.5 font-mono tabular-nums text-admin-gray-900">
                      {coordsText ?? '—'}
                    </dd>
                  </div>
                  {detail.timezone && (
                    <div>
                      <dt className="font-mono text-[11px] uppercase tracking-[0.06em] text-admin-gray-500">
                        Timezone
                      </dt>
                      <dd className="mt-0.5 text-admin-gray-900">{detail.timezone}</dd>
                    </div>
                  )}
                  {detail.altNames.length > 0 && (
                    <div className="sm:col-span-2">
                      <dt className="font-mono text-[11px] uppercase tracking-[0.06em] text-admin-gray-500">
                        Other names
                      </dt>
                      <dd className="mt-0.5 text-admin-gray-900">
                        {detail.altNames.join(', ')}
                      </dd>
                    </div>
                  )}
                </dl>

                {detail.mapUrl && (
                  <a
                    href={detail.mapUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-admin-gray-300 bg-white px-3 text-sm font-semibold text-admin-green-800 hover:border-admin-green-700"
                  >
                    <MapPin className="h-4 w-4" aria-hidden="true" />
                    Open in Google Maps
                    <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                  </a>
                )}
              </section>

              {detail.description && (
                <section aria-label="Description" className="space-y-1">
                  <h3 className="font-mono text-[11px] font-semibold uppercase tracking-[0.06em] text-admin-gray-500">
                    Description
                  </h3>
                  <p className="whitespace-pre-line text-sm text-admin-gray-800">
                    {detail.description}
                  </p>
                </section>
              )}

              {/* Source & Verification */}
              <section aria-label="Source and verification" className="space-y-2">
                <h3 className="font-mono text-[11px] font-semibold uppercase tracking-[0.06em] text-admin-gray-500">
                  Source &amp; verification
                </h3>
                <div className="rounded-xl border border-admin-gray-200 bg-white p-3.5 text-sm">
                  <p className="text-admin-gray-900">
                    <span className="font-medium">Source: </span>
                    {detail.source || 'Not added yet'}
                  </p>
                  {detail.sourceReference && (
                    <p className="mt-1 break-words text-xs text-admin-gray-600">
                      Reference: {detail.sourceReference}
                    </p>
                  )}
                  {detail.status === 'VERIFIED' && detail.verifiedAt && (
                    <p className="mt-2 inline-flex items-center gap-1.5 text-xs text-admin-green-800">
                      <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                      Verified
                      {detail.verifiedByName ? ` by ${detail.verifiedByName}` : ''} on{' '}
                      {formatDateTimeIst(detail.verifiedAt)}
                    </p>
                  )}
                </div>
              </section>

              {/* Missing information */}
              <section aria-label="Missing information" className="space-y-1.5">
                <h3 className="font-mono text-[11px] font-semibold uppercase tracking-[0.06em] text-admin-gray-500">
                  Missing information
                </h3>
                {detail.missing.length === 0 ? (
                  <p className="text-sm text-admin-green-800">Nothing missing</p>
                ) : (
                  <ul className="flex flex-wrap gap-1.5">
                    {detail.missing.map((item) => (
                      <li
                        key={item}
                        className="rounded-full bg-warning-container px-2.5 py-0.5 text-xs font-medium text-warning"
                      >
                        {item}
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              {/* Parent */}
              {detail.parentId && detail.parentName && (
                <section aria-label="Parent place" className="space-y-1.5">
                  <h3 className="font-mono text-[11px] font-semibold uppercase tracking-[0.06em] text-admin-gray-500">
                    Inside
                  </h3>
                  <button
                    type="button"
                    onClick={() => pushEntry({ mode: 'view', id: detail.parentId })}
                    className="min-h-[44px] rounded-lg border border-admin-gray-200 bg-white px-3 text-left text-sm font-semibold text-admin-green-800 hover:border-admin-green-700"
                  >
                    {detail.parentName}
                  </button>
                </section>
              )}

              {/* Children */}
              {detail.children.length > 0 && (
                <section aria-label="Places inside" className="space-y-2">
                  <h3 className="font-mono text-[11px] font-semibold uppercase tracking-[0.06em] text-admin-gray-500">
                    Places inside ({detail.children.length})
                  </h3>
                  <ul className="space-y-1.5">
                    {detail.children.map((child) => (
                      <li key={child.id}>
                        <button
                          type="button"
                          onClick={() => pushEntry({ mode: 'view', id: child.id })}
                          className="flex min-h-[44px] w-full items-center justify-between gap-2 rounded-lg border border-admin-gray-200 bg-white px-3 py-2 text-left text-sm hover:border-admin-green-700"
                        >
                          <span className="font-medium text-admin-gray-900">{child.name}</span>
                          <span className="flex items-center gap-1.5 text-xs text-admin-gray-500">
                            {child.types.map((t) => LOCATION_TYPE_LABELS[t] ?? t).join(', ')}
                            {child.isArchived && (
                              <span className="rounded-full bg-warning-container px-2 py-0.5 font-mono text-[10px] uppercase text-warning">
                                Archived
                              </span>
                            )}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </section>
              )}

              {/* Related */}
              {detail.related.length > 0 && (
                <section aria-label="Related places" className="space-y-2">
                  <h3 className="font-mono text-[11px] font-semibold uppercase tracking-[0.06em] text-admin-gray-500">
                    Related places ({detail.related.length})
                  </h3>
                  <ul className="space-y-1.5">
                    {detail.related.map((rel) => (
                      <li key={`${rel.direction}-${rel.relation}-${rel.id}`}>
                        <button
                          type="button"
                          onClick={() => pushEntry({ mode: 'view', id: rel.id })}
                          className="flex min-h-[44px] w-full items-center justify-between gap-2 rounded-lg border border-admin-gray-200 bg-white px-3 py-2 text-left text-sm hover:border-admin-green-700"
                        >
                          <span className="min-w-0">
                            <span className="font-medium text-admin-gray-900">{rel.name}</span>
                            <span className="ml-2 text-xs text-admin-gray-600">
                              {LOCATION_RELATION_LABELS[rel.relation] ?? rel.relation} (
                              {rel.direction === 'out' ? 'links to' : 'linked from'})
                            </span>
                          </span>
                          {rel.isArchived && (
                            <span className="shrink-0 rounded-full bg-warning-container px-2 py-0.5 font-mono text-[10px] uppercase text-warning">
                              Archived
                            </span>
                          )}
                        </button>
                      </li>
                    ))}
                  </ul>
                </section>
              )}

              {/* Usage */}
              <section aria-label="Treks using this place" className="space-y-2">
                <h3 className="font-mono text-[11px] font-semibold uppercase tracking-[0.06em] text-admin-gray-500">
                  Treks using this place ({detail.tripCount})
                </h3>
                {usageTrips.length === 0 ? (
                  <p className="text-sm text-admin-gray-500">
                    No treks are linked to this place.
                  </p>
                ) : (
                  <ul className="space-y-1.5">
                    {usageTrips.map((trip) => (
                      <li
                        key={trip.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-admin-gray-200 bg-white px-3 py-2 text-sm"
                      >
                        <span className="font-medium text-admin-gray-900">{trip.title}</span>
                        <span className="rounded-full bg-admin-gray-100 px-2 py-0.5 font-mono text-[11px] uppercase text-admin-gray-700">
                          {trip.isPublished ? 'Published' : 'Draft'}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              {/* Inline Archive Confirm */}
              {confirmArchive && (
                <div
                  role="alert"
                  className="space-y-3 rounded-xl border border-warning/50 bg-warning-container/60 p-3.5"
                >
                  <p className="text-sm text-admin-gray-900">{archiveImpactText}</p>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={actionBusy}
                      onClick={() => void handleArchive()}
                      className="min-h-[44px] rounded-lg bg-error px-4 text-sm font-semibold text-white disabled:opacity-60"
                    >
                      Confirm archive
                    </button>
                    <button
                      type="button"
                      disabled={actionBusy}
                      onClick={() => setConfirmArchive(false)}
                      className="min-h-[44px] rounded-lg border border-admin-gray-300 bg-white px-4 text-sm font-semibold text-admin-gray-900"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}
            </div>

            <footer className="sticky bottom-0 flex flex-col gap-2 border-t border-admin-gray-200 bg-white px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-6">
              {canVerify && !detail.isArchived && detail.status !== 'VERIFIED' && !hasSource && (
                <p className="text-xs text-warning">Add a source before verifying.</p>
              )}
              <div className="flex flex-wrap items-center justify-end gap-2">
                {onUse && !detail.isArchived && (
                  <button
                    type="button"
                    disabled={actionBusy}
                    onClick={() => onUse(detail)}
                    className="min-h-[44px] rounded-lg bg-admin-green-700 px-4 text-sm font-semibold text-white hover:bg-admin-green-800 disabled:opacity-50"
                  >
                    Use this place
                  </button>
                )}
                {canManage && !detail.isArchived && (
                  <button
                    type="button"
                    disabled={actionBusy}
                    onClick={() => pushEntry({ mode: 'edit', id: detail.id })}
                    className="min-h-[44px] rounded-lg border border-admin-gray-300 bg-white px-4 text-sm font-semibold text-admin-gray-900 hover:border-admin-green-700"
                  >
                    Edit
                  </button>
                )}
                {canVerify && !detail.isArchived && detail.status !== 'VERIFIED' && (
                  <button
                    type="button"
                    disabled={actionBusy || !hasSource}
                    onClick={() => void handleVerify()}
                    className="min-h-[44px] rounded-lg bg-admin-green-700 px-4 text-sm font-semibold text-white hover:bg-admin-green-800 disabled:opacity-50"
                  >
                    Verify
                  </button>
                )}
                {canManage && !detail.isArchived && (
                  <button
                    type="button"
                    disabled={actionBusy}
                    onClick={() => setConfirmArchive(true)}
                    className="min-h-[44px] rounded-lg border border-error/40 bg-white px-4 text-sm font-semibold text-error hover:bg-error-container/40"
                  >
                    Archive
                  </button>
                )}
                {canManage && detail.isArchived && (
                  <button
                    type="button"
                    disabled={actionBusy}
                    onClick={() => void handleRestore()}
                    className="min-h-[44px] rounded-lg bg-admin-green-700 px-4 text-sm font-semibold text-white hover:bg-admin-green-800 disabled:opacity-60"
                  >
                    Restore
                  </button>
                )}
              </div>
            </footer>
          </>
        ) : null}
      </div>
    </div>,
    document.body,
  );
}
