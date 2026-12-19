import { History, RotateCcw, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useFocusTrap } from '../../hooks/useFocusTrap';
import {
  fetchContentVersionDetail,
  fetchContentVersions,
  restoreContentVersion,
} from '../../services/cmsDepthApi';
import type {
  ContentVersionDetail,
  ContentVersionResource,
  ContentVersionSummary,
} from '../../types/cmsDepth';
import { formatDateTimeIst } from '../../utils/batchLifecycle';
import { formatFieldLabel } from '../../utils/cmsDepthHelpers';

export interface ContentVersionDrawerProps {
  isOpen: boolean;
  resourceType: ContentVersionResource;
  resourceId: string;
  title: string;
  getToken: () => Promise<string | null>;
  onClose: () => void;
  onRestored: () => void;
}

const RESTORE_CONFIRM_TEXT: Record<ContentVersionResource, string> = {
  TRIP:
    'Restore this saved version? Restoring a version never changes prices, packages, gear, address, slug, or visibility. Unsaved edits in this form are lost.',
  SETTINGS:
    'Restore this saved version? Restoring keeps current referral discount, add-on prices, and Google Sheets settings. Unsaved edits in this form are lost.',
};

export function ContentVersionDrawer({
  isOpen,
  resourceType,
  resourceId,
  title,
  getToken,
  onClose,
  onRestored,
}: ContentVersionDrawerProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  useFocusTrap(isOpen, panelRef, onClose);

  const [versions, setVersions] = useState<ContentVersionSummary[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedDetail, setSelectedDetail] = useState<ContentVersionDetail | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [isDetailLoading, setIsDetailLoading] = useState(false);
  const [isRestoring, setIsRestoring] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [restoreError, setRestoreError] = useState<string | null>(null);
  const requestSeqRef = useRef(0);
  const detailSeqRef = useRef(0);

  const loadVersions = useCallback(async () => {
    const seq = ++requestSeqRef.current;
    setIsLoading(true);
    setError(null);
    try {
      const token = await getToken();
      if (!token || seq !== requestSeqRef.current) return;
      const list = await fetchContentVersions(token, {
        resourceType,
        resourceId,
        limit: 30,
      });
      if (seq !== requestSeqRef.current) return;
      setVersions(list);
      setSelectedId((prev) =>
        prev && list.some((v) => v.id === prev) ? prev : list[0]?.id ?? null,
      );
    } catch (err) {
      if (seq !== requestSeqRef.current) return;
      setError(err instanceof Error ? err.message : 'Unable to load version history.');
    } finally {
      if (seq === requestSeqRef.current) setIsLoading(false);
    }
  }, [getToken, resourceType, resourceId]);

  useEffect(() => {
    if (!isOpen) return;
    setRestoreError(null);
    setDetailError(null);
    setSelectedDetail(null);
    void loadVersions();
  }, [isOpen, loadVersions]);

  const loadDetail = useCallback(
    async (versionId: string) => {
      const seq = ++detailSeqRef.current;
      setIsDetailLoading(true);
      setDetailError(null);
      try {
        const token = await getToken();
        if (!token || seq !== detailSeqRef.current) return;
        const detail = await fetchContentVersionDetail(token, versionId);
        if (seq !== detailSeqRef.current) return;
        setSelectedDetail(detail);
      } catch (err) {
        if (seq !== detailSeqRef.current) return;
        setSelectedDetail(null);
        setDetailError(err instanceof Error ? err.message : 'Unable to load version details.');
      } finally {
        if (seq === detailSeqRef.current) setIsDetailLoading(false);
      }
    },
    [getToken],
  );

  useEffect(() => {
    if (!isOpen || !selectedId) {
      setSelectedDetail(null);
      return;
    }
    void loadDetail(selectedId);
  }, [isOpen, selectedId, loadDetail]);

  const handleRestore = async (versionId: string) => {
    if (!window.confirm(RESTORE_CONFIRM_TEXT[resourceType])) return;
    setIsRestoring(true);
    setRestoreError(null);
    try {
      const token = await getToken();
      if (!token) return;
      await restoreContentVersion(token, versionId);
      onRestored();
      onClose();
    } catch (err) {
      setRestoreError(err instanceof Error ? err.message : 'Unable to restore this version.');
    } finally {
      setIsRestoring(false);
    }
  };

  if (!isOpen) return null;

  const changedFields = selectedDetail?.changedFields ?? [];

  return createPortal(
    <div
      className="admin-studio fixed inset-0 z-50 flex justify-end bg-black/45"
      onClick={(e) => {
        e.stopPropagation();
        if (e.target === e.currentTarget && !isRestoring) onClose();
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="version-history-title"
        tabIndex={-1}
        className="flex h-full w-full flex-col bg-white shadow-2xl outline-none sm:max-w-xl"
      >
        <div className="flex items-center justify-between gap-3 border-b border-admin-gray-200 px-4 py-3 sm:px-6">
          <div className="flex min-w-0 items-center gap-2.5">
            <History className="h-5 w-5 shrink-0 text-admin-green-800" aria-hidden="true" />
            <div className="min-w-0">
              <h2
                id="version-history-title"
                className="truncate font-headline text-lg font-semibold text-admin-gray-900"
              >
                Version history
              </h2>
              <p className="truncate font-body text-xs text-admin-gray-500">{title}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isRestoring}
            aria-label="Close version history"
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-admin-gray-200 text-admin-gray-700 hover:bg-admin-gray-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-admin-green-800 disabled:opacity-50"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-4 py-4 sm:px-6">
          <p className="mb-4 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
            {resourceType === 'TRIP'
              ? 'Restoring a version never changes prices, packages, gear, address, slug, or visibility.'
              : 'Restoring keeps current referral discount, add-on prices, and Google Sheets settings.'}
          </p>

          {restoreError && (
            <p
              role="alert"
              className="mb-4 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800"
            >
              {restoreError}
            </p>
          )}

          {isLoading ? (
            <div role="status" className="space-y-3 py-4">
              <div className="h-14 animate-pulse rounded-xl bg-admin-gray-100" />
              <div className="h-14 animate-pulse rounded-xl bg-admin-gray-100" />
            </div>
          ) : error ? (
            <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
              <p className="mb-3">{error}</p>
              <button
                type="button"
                onClick={() => void loadVersions()}
                className="min-h-[44px] rounded-lg border border-red-300 bg-white px-4 text-sm font-medium text-red-800 hover:bg-red-50"
              >
                Retry
              </button>
            </div>
          ) : versions.length === 0 ? (
            <div className="rounded-xl border border-dashed border-admin-gray-300 p-6 text-center text-sm text-admin-gray-500">
              No previous versions saved yet. Changes are recorded automatically on each save.
            </div>
          ) : (
            <div className="flex flex-col gap-4">
              <ul className="flex flex-col gap-2" aria-label="Saved versions">
                {versions.map((ver) => {
                  const active = ver.id === selectedId;
                  return (
                    <li key={ver.id}>
                      <button
                        type="button"
                        onClick={() => setSelectedId(ver.id)}
                        className={`flex min-h-[44px] w-full flex-col gap-0.5 rounded-xl border px-3.5 py-2.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-admin-green-800 ${
                          active
                            ? 'border-admin-green-800 bg-admin-green-50/60'
                            : 'border-admin-gray-200 bg-white hover:bg-admin-gray-50'
                        }`}
                      >
                        <span className="flex w-full items-center justify-between gap-2 text-sm font-medium text-admin-gray-900">
                          <span>{formatDateTimeIst(ver.createdAt)}</span>
                          {active && (
                            <span className="rounded-full bg-admin-green-800 px-2 py-0.5 text-[11px] font-medium text-white">
                              Selected
                            </span>
                          )}
                        </span>
                        <span className="text-xs text-admin-gray-600">
                          By {ver.createdByName || 'Staff'}
                          {ver.label ? ` · ${ver.label}` : ''}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>

              {selectedId && (
                <div className="rounded-xl border border-admin-gray-200 bg-admin-gray-50 p-4">
                  <h3 className="mb-2 text-sm font-semibold text-admin-gray-900">
                    What restoring would change
                  </h3>
                  {isDetailLoading ? (
                    <p role="status" className="text-sm text-admin-gray-500">
                      Comparing snapshot...
                    </p>
                  ) : detailError ? (
                    <div className="space-y-2 text-sm text-red-700">
                      <p>{detailError}</p>
                      <button
                        type="button"
                        onClick={() => void loadDetail(selectedId)}
                        className="min-h-[44px] rounded-lg border border-red-300 bg-white px-3 text-sm font-medium"
                      >
                        Retry
                      </button>
                    </div>
                  ) : changedFields.length === 0 ? (
                    <p className="text-sm text-admin-gray-600">
                      Nothing: this version matches what is saved now.
                    </p>
                  ) : (
                    <ul className="flex flex-wrap gap-1.5" aria-label="Fields that would change">
                      {changedFields.map((field) => (
                        <li
                          key={field}
                          className="rounded-full border border-admin-gray-200 bg-white px-2.5 py-1 text-xs font-medium text-admin-gray-800"
                        >
                          {formatFieldLabel(field)}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {selectedId && (
          <div className="border-t border-admin-gray-200 bg-white px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-6">
            <button
              type="button"
              disabled={isRestoring || isDetailLoading}
              onClick={() => void handleRestore(selectedId)}
              className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-admin-green-800 px-4 text-sm font-semibold text-white hover:bg-admin-green-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-admin-green-800 focus-visible:ring-offset-2 disabled:opacity-50"
            >
              <RotateCcw className="h-4 w-4" aria-hidden="true" />
              {isRestoring ? 'Restoring...' : 'Restore this version'}
            </button>
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}
