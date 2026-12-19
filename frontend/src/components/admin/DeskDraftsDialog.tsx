import { Trash2, X } from 'lucide-react';
import { useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useFocusTrap } from '../../hooks/useFocusTrap';
import type { AdminBatch, AdminTrip } from '../../types/admin';
import type { DeskDraft } from '../../types/desk';

interface DeskDraftsDialogProps {
  drafts: DeskDraft[];
  batchesById: Map<string, AdminBatch>;
  tripsById: Map<string, AdminTrip>;
  loading: boolean;
  error: string | null;
  deletingId: string | null;
  onClose: () => void;
  onRetry: () => void;
  onOpenDraft: (draft: DeskDraft) => void;
  onDeleteDraft: (draft: DeskDraft) => void;
}

function formatAge(iso: string): string {
  const ms = Date.now() - new Date(iso).getTime();
  if (!Number.isFinite(ms) || ms < 60_000) return 'just now';
  const mins = Math.floor(ms / 60_000);
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

/**
 * Dialog listing the current admin's server-saved WhatsApp Desk drafts.
 * Portals to document.body with `admin-studio` and uses `useFocusTrap`.
 */
export function DeskDraftsDialog({
  drafts,
  batchesById,
  tripsById,
  loading,
  error,
  deletingId,
  onClose,
  onRetry,
  onOpenDraft,
  onDeleteDraft,
}: DeskDraftsDialogProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const headingId = useId();
  useFocusTrap(true, dialogRef, onClose);

  return createPortal(
    <div
      className="admin-studio fixed inset-0 z-50 flex items-end justify-center bg-admin-gray-900/40 backdrop-blur-sm sm:items-center sm:p-4"
      role="presentation"
      onClick={(e) => {
        e.stopPropagation();
        onClose();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={headingId}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[85dvh] w-full flex-col rounded-t-2xl bg-white shadow-2xl sm:max-w-lg sm:rounded-2xl"
      >
        <header className="flex items-center justify-between gap-3 border-b border-admin-gray-200 px-4 py-3">
          <div>
            <h2 id={headingId} className="font-admin-display text-lg font-semibold text-admin-gray-900">
              Saved Drafts ({drafts.length})
            </h2>
            <p className="text-xs text-admin-gray-600">
              Drafts hold no seats and expire 7 days after last save.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close drafts"
            className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-admin-gray-200 bg-white text-admin-gray-700 hover:bg-admin-gray-100"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </header>

        <div className="flex-1 overflow-y-auto p-4">
          {loading && (
            <p aria-busy="true" className="text-sm text-admin-gray-500">
              Loading drafts…
            </p>
          )}
          {error && (
            <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-rose-50 p-3 text-sm text-rose-800">
              <span>{error}</span>
              <button
                type="button"
                onClick={onRetry}
                className="min-h-[44px] rounded-lg border border-rose-300 bg-white px-3 text-xs font-semibold"
              >
                Retry
              </button>
            </div>
          )}
          {!loading && !error && drafts.length === 0 && (
            <p className="rounded-xl border border-dashed border-admin-gray-300 p-4 text-center text-sm text-admin-gray-600">
              No saved drafts yet.
            </p>
          )}
          {!loading && !error && drafts.length > 0 && (
            <ul className="space-y-2">
              {drafts.map((draft) => {
                const batch = draft.batchId ? batchesById.get(draft.batchId) : undefined;
                const trip = batch ? tripsById.get(batch.tripId) : undefined;
                const batchLabel = !draft.batchId
                  ? 'No batch selected'
                  : batch
                    ? `${trip?.title ?? 'Trip'} · ${batch.batchCode}`
                    : 'Batch removed';
                return (
                  <li
                    key={draft.id}
                    className="rounded-xl border border-admin-gray-200 bg-admin-gray-50 p-3"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-semibold text-admin-gray-900">
                          {draft.label}
                        </p>
                        <p className="mt-0.5 text-xs text-admin-gray-600">
                          {batchLabel} · {formatAge(draft.updatedAt)}
                        </p>
                      </div>
                    </div>
                    <div className="mt-2.5 flex items-center gap-2">
                      <button
                        type="button"
                        disabled={deletingId === draft.id}
                        onClick={() => onOpenDraft(draft)}
                        className="min-h-[44px] flex-1 rounded-xl bg-admin-green-700 px-3 text-sm font-semibold text-white disabled:opacity-50"
                      >
                        Open
                      </button>
                      <button
                        type="button"
                        disabled={deletingId === draft.id}
                        onClick={() => onDeleteDraft(draft)}
                        aria-label={`Delete draft ${draft.label}`}
                        className="inline-flex min-h-[44px] items-center justify-center gap-1 rounded-xl border border-rose-200 bg-white px-3 text-sm font-semibold text-rose-700 disabled:opacity-50"
                      >
                        <Trash2 className="h-4 w-4" aria-hidden="true" />
                        <span>{deletingId === draft.id ? 'Deleting…' : 'Delete'}</span>
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
