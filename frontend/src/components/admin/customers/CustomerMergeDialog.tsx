import { AlertTriangle, GitMerge, X } from 'lucide-react';
import { useId, useRef, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { useFocusTrap } from '../../../hooks/useFocusTrap';
import { mergeCustomers } from '../../../services/customersApi';
import type {
  CustomerDetailResponse,
  CustomerMergeCandidate,
  CustomerMergeResponse,
} from '../../../types/customers';
import { formatDateTimeIst } from '../../../utils/batchLifecycle';

interface CustomerMergeDialogProps {
  survivor: CustomerDetailResponse;
  duplicate: CustomerMergeCandidate;
  getToken: () => Promise<string | null>;
  onClose: () => void;
  onMerged: (result: CustomerMergeResponse) => void;
}

const CONFIRM_WORD = 'MERGE';

/**
 * Side-by-side duplicate customer review and typed confirmation before merging.
 * The `survivor` record stays active; `duplicate` is marked merged into it.
 */
export function CustomerMergeDialog({
  survivor,
  duplicate,
  getToken,
  onClose,
  onMerged,
}: CustomerMergeDialogProps) {
  const titleId = useId();
  const reasonId = useId();
  const confirmId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  useFocusTrap(true, dialogRef, onClose);

  const [reason, setReason] = useState('');
  const [confirmText, setConfirmText] = useState('');
  const [isMerging, setIsMerging] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const canSubmit =
    !isMerging &&
    reason.trim().length > 0 &&
    confirmText.trim().toUpperCase() === CONFIRM_WORD;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;
    setIsMerging(true);
    setError(null);
    try {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired. Please sign in again.');
      const result = await mergeCustomers(token, survivor.id, {
        duplicateId: duplicate.id,
        reason: reason.trim(),
      });
      onMerged(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to merge customers.');
    } finally {
      setIsMerging(false);
    }
  };

  return createPortal(
    <div
      className="admin-studio fixed inset-0 z-[60] flex items-end justify-center bg-admin-gray-900/50 backdrop-blur-sm sm:items-center sm:p-4"
      role="presentation"
      onClick={(e) => {
        // React events bubble out of portals: do not also close the profile behind.
        e.stopPropagation();
        onClose();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[95dvh] w-full flex-col overflow-hidden bg-white shadow-2xl sm:max-w-2xl sm:rounded-2xl sm:border sm:border-admin-gray-200"
      >
        <header className="flex items-start justify-between gap-3 border-b border-admin-gray-200 px-4 py-3.5 sm:px-6">
          <div className="min-w-0">
            <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.06em] text-admin-gold-800">
              Duplicate review
            </p>
            <h3 id={titleId} className="font-headline text-title-lg text-admin-gray-900">
              Merge customer profiles
            </h3>
          </div>
          <button
            type="button"
            aria-label="Close merge dialog"
            onClick={onClose}
            className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-admin-gray-200 bg-white text-admin-gray-700 hover:bg-admin-gray-100"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </header>

        <form onSubmit={(e) => void handleSubmit(e)} className="flex min-h-0 flex-1 flex-col">
          <div className="flex-1 space-y-4 overflow-y-auto px-4 py-4 sm:px-6">
            <div className="flex items-start gap-2.5 rounded-xl border border-amber-300/80 bg-amber-50 p-3 text-sm text-amber-950">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
              <p>
                <strong>{survivor.fullName}</strong> ({survivor.phone}) stays active.{' '}
                <strong>{duplicate.fullName}</strong> ({duplicate.phone}) will be merged into it:
                bookings, leads, and quotations move over, tags are combined, notes are appended,
                and marketing consent stays on only if both profiles opted in. This cannot be
                undone from this screen.
              </p>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div
                data-testid="merge-survivor-card"
                className="rounded-xl border-2 border-admin-green-700 bg-admin-green-50/40 p-4"
              >
                <p className="mb-2 inline-flex items-center rounded-full bg-admin-green-700 px-2.5 py-0.5 font-mono text-[11px] font-semibold uppercase tracking-[0.04em] text-white">
                  Stays (kept)
                </p>
                <dl className="space-y-2 text-sm">
                  <div>
                    <dt className="text-xs font-medium text-admin-gray-500">Name</dt>
                    <dd className="font-semibold text-admin-gray-900">{survivor.fullName}</dd>
                  </div>
                  <div>
                    <dt className="text-xs font-medium text-admin-gray-500">Phone</dt>
                    <dd className="font-mono tabular-nums text-admin-gray-900">{survivor.phone}</dd>
                  </div>
                  <div>
                    <dt className="text-xs font-medium text-admin-gray-500">Email</dt>
                    <dd className="break-all text-admin-gray-800">{survivor.email ?? '—'}</dd>
                  </div>
                  <div>
                    <dt className="text-xs font-medium text-admin-gray-500">Created</dt>
                    <dd className="text-admin-gray-700">{formatDateTimeIst(survivor.createdAt)}</dd>
                  </div>
                </dl>
              </div>

              <div
                data-testid="merge-duplicate-card"
                className="rounded-xl border border-admin-gray-300 bg-admin-gray-50 p-4"
              >
                <p className="mb-2 inline-flex items-center rounded-full border border-admin-gray-300 bg-white px-2.5 py-0.5 font-mono text-[11px] font-semibold uppercase tracking-[0.04em] text-admin-gray-700">
                  Merged &amp; archived
                </p>
                <dl className="space-y-2 text-sm">
                  <div>
                    <dt className="text-xs font-medium text-admin-gray-500">Name</dt>
                    <dd className="font-semibold text-admin-gray-900">{duplicate.fullName}</dd>
                  </div>
                  <div>
                    <dt className="text-xs font-medium text-admin-gray-500">Phone</dt>
                    <dd className="font-mono tabular-nums text-admin-gray-900">{duplicate.phone}</dd>
                  </div>
                  <div>
                    <dt className="text-xs font-medium text-admin-gray-500">Email</dt>
                    <dd className="break-all text-admin-gray-800">{duplicate.email ?? '—'}</dd>
                  </div>
                  <div>
                    <dt className="text-xs font-medium text-admin-gray-500">Match reason</dt>
                    <dd className="text-admin-gray-700">{duplicate.matchReason}</dd>
                  </div>
                  <div>
                    <dt className="text-xs font-medium text-admin-gray-500">Created</dt>
                    <dd className="text-admin-gray-700">{formatDateTimeIst(duplicate.createdAt)}</dd>
                  </div>
                </dl>
              </div>
            </div>

            <div className="space-y-1.5">
              <label htmlFor={reasonId} className="block text-sm font-medium text-admin-gray-900">
                Reason for merging
              </label>
              <input
                id={reasonId}
                type="text"
                required
                maxLength={300}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="e.g. Same traveller used a second phone number"
                className="min-h-[44px] w-full rounded-lg border border-admin-gray-300 bg-white px-3 text-base text-admin-gray-900 focus:border-admin-green-700 focus:outline-none focus:ring-2 focus:ring-admin-green-700/20"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor={confirmId} className="block text-sm font-medium text-admin-gray-900">
                Type <span className="font-mono font-bold">{CONFIRM_WORD}</span> to confirm
              </label>
              <input
                id={confirmId}
                type="text"
                autoComplete="off"
                required
                value={confirmText}
                onChange={(e) => setConfirmText(e.target.value)}
                placeholder={CONFIRM_WORD}
                className="min-h-[44px] w-full rounded-lg border border-admin-gray-300 bg-white px-3 font-mono text-base uppercase text-admin-gray-900 focus:border-admin-green-700 focus:outline-none focus:ring-2 focus:ring-admin-green-700/20"
              />
            </div>

            {error && (
              <p role="alert" className="rounded-lg border border-error/40 bg-error-container/40 px-3 py-2 text-sm text-error">
                {error}
              </p>
            )}
          </div>

          <footer className="flex flex-col-reverse gap-2 border-t border-admin-gray-200 bg-white px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:flex-row sm:justify-end sm:px-6">
            <button
              type="button"
              onClick={onClose}
              disabled={isMerging}
              className="min-h-[44px] rounded-lg border border-admin-gray-300 bg-white px-4 font-label text-label-md text-admin-gray-900 hover:bg-admin-gray-100 disabled:opacity-60"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!canSubmit}
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg bg-admin-green-700 px-5 font-label text-label-md text-white hover:bg-admin-green-800 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <GitMerge className="h-4 w-4" aria-hidden="true" />
              {isMerging ? 'Merging…' : `Merge into ${survivor.fullName}`}
            </button>
          </footer>
        </form>
      </div>
    </div>,
    document.body,
  );
}
