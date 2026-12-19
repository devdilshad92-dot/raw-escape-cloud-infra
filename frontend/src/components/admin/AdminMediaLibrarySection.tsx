import { ImageOff, Search, Trash2, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  deleteAdminMedia,
  fetchAdminMedia,
  fetchAdminMediaUsage,
  updateAdminMedia,
} from '../../services/cmsDepthApi';
import type { MediaAsset, MediaUsageResponse } from '../../types/cmsDepth';
import { formatDateTimeIst } from '../../utils/batchLifecycle';
import { formatBytes } from '../../utils/cmsDepthHelpers';
import type { FocalPoint } from '../../types/brochure';
import { FocalPointEditor } from './FocalPointEditor';
import { ADMIN_FIELD_INPUT, ADMIN_FIELD_LABEL } from './AdminFormPrimitives';

interface AdminMediaLibrarySectionProps {
  getToken: () => Promise<string | null>;
  refreshKey?: number;
}

function savedFocal(asset: MediaAsset): FocalPoint | null {
  return typeof asset.focalX === 'number' && typeof asset.focalY === 'number'
    ? { x: asset.focalX, y: asset.focalY }
    : null;
}

/**
 * Media Library grid: search, tag filter, alt text & tag editing, usage lookup,
 * and safe deletion (disabled with a reason while an asset is in use).
 */
export function AdminMediaLibrarySection({
  getToken,
  refreshKey = 0,
}: AdminMediaLibrarySectionProps) {
  const [assets, setAssets] = useState<MediaAsset[]>([]);
  const [search, setSearch] = useState('');
  const [tagFilter, setTagFilter] = useState('');
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [brokenIds, setBrokenIds] = useState<Record<string, boolean>>({});

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editAlt, setEditAlt] = useState('');
  const [editTags, setEditTags] = useState('');
  const [editFocal, setEditFocal] = useState<FocalPoint | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [usage, setUsage] = useState<MediaUsageResponse | null>(null);
  const [isUsageLoading, setIsUsageLoading] = useState(false);
  const [usageNonce, setUsageNonce] = useState(0);
  const [knownTags, setKnownTags] = useState<string[]>([]);
  const detailsRef = useRef<HTMLElement>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const listSeqRef = useRef(0);
  const usageSeqRef = useRef(0);

  const loadAssets = useCallback(async () => {
    const seq = ++listSeqRef.current;
    setIsLoading(true);
    setError(null);
    try {
      const token = await getToken();
      if (!token || seq !== listSeqRef.current) return;
      const list = await fetchAdminMedia(token, {
        search: search.trim() || undefined,
        tag: tagFilter.trim() || undefined,
        limit: 100,
      });
      if (seq !== listSeqRef.current) return;
      setAssets(list);
      // Filtering by one tag must not empty the tag menu.
      setKnownTags((prev) =>
        Array.from(new Set([...prev, ...list.flatMap((a) => a.tags)])).sort(),
      );
    } catch (err) {
      if (seq !== listSeqRef.current) return;
      setError(err instanceof Error ? err.message : 'Unable to load media library.');
    } finally {
      if (seq === listSeqRef.current) setIsLoading(false);
    }
  }, [getToken, search, tagFilter]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadAssets();
    }, 150);
    return () => window.clearTimeout(timer);
  }, [loadAssets, refreshKey]);

  const selectedAsset = assets.find((a) => a.id === selectedId) ?? null;

  useEffect(() => {
    if (!selectedAsset) {
      setUsage(null);
      return;
    }
    setEditAlt(selectedAsset.altText);
    setEditTags(selectedAsset.tags.join(', '));
    setEditFocal(savedFocal(selectedAsset));
    setSaveError(null);
    const seq = ++usageSeqRef.current;
    setIsUsageLoading(true);
    setUsage(null);
    void (async () => {
      try {
        const token = await getToken();
        if (!token || seq !== usageSeqRef.current) return;
        const result = await fetchAdminMediaUsage(token, selectedAsset.id);
        if (seq !== usageSeqRef.current) return;
        setUsage(result);
      } catch {
        if (seq === usageSeqRef.current) setUsage(null);
      } finally {
        if (seq === usageSeqRef.current) setIsUsageLoading(false);
      }
    })();
  }, [selectedAsset, getToken, usageNonce]);

  // On a phone the details open above the grid, out of view of the photo just tapped.
  useEffect(() => {
    if (selectedId) detailsRef.current?.scrollIntoView?.({ block: 'nearest' });
  }, [selectedId]);

  const handleSaveMeta = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedAsset) return;
    setSaveError(null);
    setStatusMessage(null);
    setIsSaving(true);
    try {
      const token = await getToken();
      if (!token) return;
      const tags = editTags
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean);
      const updated = await updateAdminMedia(token, selectedAsset.id, {
        altText: editAlt.trim(),
        tags,
        focalX: editFocal?.x ?? null,
        focalY: editFocal?.y ?? null,
      });
      setAssets((prev) => prev.map((a) => (a.id === updated.id ? updated : a)));
      setStatusMessage('Media details updated.');
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Unable to save media details.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleDelete = async (asset: MediaAsset) => {
    if (!window.confirm('Delete this media asset permanently?')) return;
    setSaveError(null);
    setStatusMessage(null);
    setIsDeleting(true);
    try {
      const token = await getToken();
      if (!token) return;
      await deleteAdminMedia(token, asset.id);
      setAssets((prev) => prev.filter((a) => a.id !== asset.id));
      setSelectedId(null);
      setStatusMessage('Media asset deleted.');
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Unable to delete media asset.');
    } finally {
      setIsDeleting(false);
    }
  };

  const inUseCount = usage?.usages.length ?? 0;

  return (
    <div className="flex flex-col gap-5">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="relative sm:col-span-2">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-admin-gray-400"
            aria-hidden="true"
          />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by alt text or file key..."
            aria-label="Search media assets"
            className={`studio-raw ${ADMIN_FIELD_INPUT} min-h-[44px] w-full pl-9 text-base`}
          />
        </div>
        <select
          aria-label="Filter media by tag"
          value={tagFilter}
          onChange={(e) => setTagFilter(e.target.value)}
          className={`${ADMIN_FIELD_INPUT} min-h-[44px] text-base`}
        >
          <option value="">All tags</option>
          {knownTags.map((tag) => (
            <option key={tag} value={tag}>
              {tag}
            </option>
          ))}
        </select>
      </div>

      {statusMessage && (
        <p role="status" className="rounded-xl bg-admin-green-50 px-4 py-2.5 text-sm text-admin-green-800">
          {statusMessage}
        </p>
      )}

      {isLoading ? (
        <div role="status" className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-44 animate-pulse rounded-xl bg-admin-gray-100" />
          ))}
        </div>
      ) : error ? (
        <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
          <p className="mb-3">{error}</p>
          <button
            type="button"
            onClick={() => void loadAssets()}
            className="min-h-[44px] rounded-lg border border-red-300 bg-white px-4 text-sm font-medium"
          >
            Retry
          </button>
        </div>
      ) : assets.length === 0 ? (
        <div className="rounded-xl border border-dashed border-admin-gray-300 p-8 text-center text-sm text-admin-gray-500">
          No media assets found. Upload a public image above to add it to the library.
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {assets.map((asset) => {
              const selected = asset.id === selectedId;
              const broken = Boolean(brokenIds[asset.id]);
              return (
                <button
                  key={asset.id}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => setSelectedId(asset.id)}
                  className={`flex flex-col overflow-hidden rounded-xl border text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-admin-green-800 ${
                    selected
                      ? 'border-admin-green-800 ring-1 ring-admin-green-800 bg-admin-green-50/40'
                      : 'border-admin-gray-200 bg-white hover:border-admin-gray-400'
                  }`}
                >
                  <div className="flex h-32 w-full items-center justify-center overflow-hidden bg-admin-gray-100">
                    {broken ? (
                      <div className="flex flex-col items-center gap-1 px-2 text-center text-xs text-admin-gray-500">
                        <ImageOff className="h-5 w-5" aria-hidden="true" />
                        <span>File unavailable</span>
                      </div>
                    ) : (
                      <img
                        src={asset.url}
                        alt={asset.altText || asset.objectKey}
                        loading="lazy"
                        onError={() =>
                          setBrokenIds((prev) => ({ ...prev, [asset.id]: true }))
                        }
                        className="h-full w-full object-cover"
                      />
                    )}
                  </div>
                  <div className="space-y-0.5 p-2.5">
                    <p className="truncate text-xs font-medium text-admin-gray-900">
                      {asset.altText || asset.objectKey.split('/').pop() || asset.objectKey}
                    </p>
                    <p className="text-[11px] text-admin-gray-500">{formatBytes(asset.size)}</p>
                  </div>
                </button>
              );
            })}
          </div>

          {selectedAsset ? (
            <aside
              ref={detailsRef}
              aria-label="Asset details"
              className="order-first h-fit scroll-mt-28 space-y-4 rounded-2xl border border-admin-gray-200 bg-white p-4 lg:order-none"
            >
              <div className="space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-admin-gray-900">Asset details</h3>
                  <button
                    type="button"
                    onClick={() => setSelectedId(null)}
                    aria-label="Close asset details"
                    className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-admin-gray-600 hover:bg-admin-gray-100"
                  >
                    <X className="h-5 w-5" aria-hidden="true" />
                  </button>
                </div>
                <p className="break-all font-mono text-[11px] text-admin-gray-500">
                  {selectedAsset.objectKey}
                </p>
                <p className="text-xs text-admin-gray-500">
                  {formatBytes(selectedAsset.size)} · {formatDateTimeIst(selectedAsset.createdAt)}
                </p>
              </div>

              <form onSubmit={handleSaveMeta} className="space-y-3">
                <label className="flex flex-col gap-1">
                  <span className={ADMIN_FIELD_LABEL}>Alt text</span>
                  <input
                    type="text"
                    maxLength={300}
                    value={editAlt}
                    onChange={(e) => setEditAlt(e.target.value)}
                    placeholder="Describe this image for accessibility"
                    className={`${ADMIN_FIELD_INPUT} min-h-[44px] text-base`}
                  />
                </label>

                <label className="flex flex-col gap-1">
                  <span className={ADMIN_FIELD_LABEL}>Tags (comma separated)</span>
                  <input
                    type="text"
                    value={editTags}
                    onChange={(e) => setEditTags(e.target.value)}
                    placeholder="e.g. hero, winter, kedarkantha"
                    className={`${ADMIN_FIELD_INPUT} min-h-[44px] text-base`}
                  />
                </label>

                {selectedAsset.contentType.startsWith('image/') && !brokenIds[selectedAsset.id] && (
                  <div className="flex flex-col gap-1">
                    <span className={ADMIN_FIELD_LABEL}>Focal point</span>
                    <p className="text-xs text-admin-gray-500">
                      Brochures keep this part of the photo in view when they crop it.
                    </p>
                    <FocalPointEditor
                      src={selectedAsset.url}
                      value={editFocal}
                      onChange={setEditFocal}
                    />
                  </div>
                )}

                {saveError && (
                  <p role="alert" className="text-xs text-red-700">
                    {saveError}
                  </p>
                )}

                <button
                  type="submit"
                  disabled={isSaving}
                  className="min-h-[44px] w-full rounded-xl bg-admin-green-800 px-4 text-sm font-semibold text-white hover:bg-admin-green-900 disabled:opacity-50"
                >
                  {isSaving ? 'Saving...' : 'Save details'}
                </button>
              </form>

              <div className="border-t border-admin-gray-100 pt-3 space-y-2">
                <h4 className="text-xs font-semibold uppercase tracking-wide text-admin-gray-600">
                  Where it is used
                </h4>
                {isUsageLoading ? (
                  <p role="status" className="text-xs text-admin-gray-500">
                    Checking references...
                  </p>
                ) : !usage ? (
                  <div className="space-y-2 text-xs text-red-700">
                    <p role="alert">Could not check where this image is used.</p>
                    <button
                      type="button"
                      onClick={() => setUsageNonce((n) => n + 1)}
                      className="min-h-[44px] rounded-lg border border-red-300 bg-white px-3 text-sm font-medium"
                    >
                      Check again
                    </button>
                  </div>
                ) : inUseCount === 0 ? (
                  <p className="text-xs text-admin-gray-600">Not currently used on any page or trip.</p>
                ) : (
                  <ul className="space-y-1.5 text-xs text-admin-gray-800">
                    {usage?.usages.map((u, i) => (
                      <li
                        key={`${u.resourceType}-${u.resourceId}-${u.field}-${i}`}
                        className="rounded-lg bg-admin-gray-50 px-2.5 py-1.5"
                      >
                        <span className="font-medium">{u.label}</span>
                        <span className="text-admin-gray-500"> · {u.field}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="border-t border-admin-gray-100 pt-3 space-y-1.5">
                <button
                  type="button"
                  disabled={isDeleting || !usage || inUseCount > 0}
                  onClick={() => void handleDelete(selectedAsset)}
                  className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-red-200 bg-red-50 px-4 text-sm font-semibold text-red-700 hover:bg-red-100 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                  {isDeleting ? 'Deleting...' : 'Delete asset'}
                </button>
                {inUseCount > 0 && (
                  <p className="text-xs text-amber-800">
                    Cannot delete while in use ({inUseCount}{' '}
                    {inUseCount === 1 ? 'reference' : 'references'}).
                  </p>
                )}
              </div>
            </aside>
          ) : (
            <aside className="hidden lg:flex items-center justify-center rounded-2xl border border-dashed border-admin-gray-300 p-6 text-center text-sm text-admin-gray-500">
              Select an image to edit alt text, tags, view usage, or delete.
            </aside>
          )}
        </div>
      )}
    </div>
  );
}
