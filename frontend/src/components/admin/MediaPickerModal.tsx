import { ImageOff, Search, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useFocusTrap } from '../../hooks/useFocusTrap';
import { fetchAdminMedia } from '../../services/cmsDepthApi';
import type { MediaAsset } from '../../types/cmsDepth';
import { formatBytes } from '../../utils/cmsDepthHelpers';
import { ADMIN_FIELD_INPUT } from './AdminFormPrimitives';

export interface MediaPickerModalProps {
  isOpen: boolean;
  getToken: () => Promise<string | null>;
  onSelect: (asset: MediaAsset) => void;
  onClose: () => void;
  title?: string;
}

/**
 * Reusable modal to pick an already-uploaded public image from the Media Library.
 */
export function MediaPickerModal({
  isOpen,
  getToken,
  onSelect,
  onClose,
  title = 'Choose from media library',
}: MediaPickerModalProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  useFocusTrap(isOpen, dialogRef, onClose);

  const [assets, setAssets] = useState<MediaAsset[]>([]);
  const [search, setSearch] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [brokenIds, setBrokenIds] = useState<Record<string, boolean>>({});
  const reqSeqRef = useRef(0);

  const loadAssets = useCallback(
    async (query: string) => {
      const seq = ++reqSeqRef.current;
      setIsLoading(true);
      setError(null);
      try {
        const token = await getToken();
        if (!token || seq !== reqSeqRef.current) return;
        const list = await fetchAdminMedia(token, {
          search: query.trim() || undefined,
          limit: 60,
        });
        if (seq !== reqSeqRef.current) return;
        setAssets(list);
      } catch (err) {
        if (seq !== reqSeqRef.current) return;
        setError(err instanceof Error ? err.message : 'Unable to load media library.');
      } finally {
        if (seq === reqSeqRef.current) setIsLoading(false);
      }
    },
    [getToken],
  );

  useEffect(() => {
    if (!isOpen) return;
    const timer = window.setTimeout(() => {
      void loadAssets(search);
    }, 150);
    return () => window.clearTimeout(timer);
  }, [isOpen, search, loadAssets]);

  if (!isOpen) return null;

  return createPortal(
    <div
      className="admin-studio fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-0 sm:p-4"
      onClick={(e) => {
        e.stopPropagation();
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="media-picker-title"
        tabIndex={-1}
        className="flex h-full w-full flex-col bg-white shadow-2xl outline-none sm:h-auto sm:max-h-[85vh] sm:max-w-3xl sm:rounded-2xl"
      >
        <div className="flex items-center justify-between gap-3 border-b border-admin-gray-200 px-4 py-3 sm:px-5">
          <h2 id="media-picker-title" className="text-lg font-semibold text-admin-gray-900">
            {title}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close media library picker"
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-admin-gray-200 text-admin-gray-700 hover:bg-admin-gray-50"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <div className="border-b border-admin-gray-100 px-4 py-3 sm:px-5">
          <div className="relative">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-admin-gray-400"
              aria-hidden="true"
            />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search by alt text, file name, or key..."
              aria-label="Search media library"
              className={`studio-raw ${ADMIN_FIELD_INPUT} min-h-[44px] w-full pl-9 text-base`}
            />
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-4 sm:p-5">
          {isLoading ? (
            <div role="status" className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {[1, 2, 3, 4, 5, 6].map((i) => (
                <div key={i} className="h-36 animate-pulse rounded-xl bg-admin-gray-100" />
              ))}
            </div>
          ) : error ? (
            <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
              <p className="mb-2">{error}</p>
              <button
                type="button"
                onClick={() => void loadAssets(search)}
                className="min-h-[44px] rounded-lg border border-red-300 bg-white px-4 text-sm font-medium"
              >
                Retry
              </button>
            </div>
          ) : assets.length === 0 ? (
            <p className="rounded-xl border border-dashed border-admin-gray-300 p-8 text-center text-sm text-admin-gray-500">
              No matching images found in the library.
            </p>
          ) : (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {assets.map((asset) => {
                const broken = Boolean(brokenIds[asset.id]);
                return (
                  <button
                    key={asset.id}
                    type="button"
                    onClick={() => {
                      onSelect(asset);
                      onClose();
                    }}
                    className="group flex flex-col overflow-hidden rounded-xl border border-admin-gray-200 bg-white text-left transition-colors hover:border-admin-green-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-admin-green-800"
                  >
                    <div className="flex h-28 w-full items-center justify-center overflow-hidden bg-admin-gray-100">
                      {broken ? (
                        <div className="flex flex-col items-center gap-1 text-xs text-admin-gray-500">
                          <ImageOff className="h-5 w-5" aria-hidden="true" />
                          <span>No preview</span>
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
                    <div className="p-2.5">
                      <p className="truncate text-xs font-medium text-admin-gray-900">
                        {asset.altText || asset.objectKey.split('/').pop() || asset.objectKey}
                      </p>
                      <p className="text-[11px] text-admin-gray-500">{formatBytes(asset.size)}</p>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
