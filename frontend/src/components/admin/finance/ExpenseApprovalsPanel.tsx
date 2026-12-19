import { CheckCircle2, Clock, FileText, X, XCircle } from 'lucide-react';
import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { useFocusTrap } from '../../../hooks/useFocusTrap';
import { decideFinanceEntry, fetchPendingApprovals } from '../../../services/financeOpsApi';
import { fetchFinanceEntryReceiptUrl } from '../../../services/productivityApi';
import type { AdminFinanceEntry } from '../../../types/admin';
import { formatIsoDate } from '../../../utils/batchLifecycle';
import { categoryLabel, formatPaise } from '../../../utils/financeLedger';

interface ExpenseApprovalsPanelProps {
  getToken: () => Promise<string | null>;
  currentAdminId?: string;
  isSuperAdmin?: boolean;
  onDecided?: () => void;
}

export function ExpenseApprovalsPanel({
  getToken,
  currentAdminId,
  isSuperAdmin = false,
  onDecided,
}: ExpenseApprovalsPanelProps) {
  const headingId = useId();
  const [items, setItems] = useState<AdminFinanceEntry[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [viewingReceiptId, setViewingReceiptId] = useState<string | null>(null);
  const [rejectTarget, setRejectTarget] = useState<AdminFinanceEntry | null>(null);

  const load = useCallback(
    async (signal?: AbortSignal) => {
      setIsLoading(true);
      setError(null);
      try {
        const token = await getToken();
        if (!token || signal?.aborted) return;
        const rows = await fetchPendingApprovals(token, signal);
        if (signal?.aborted) return;
        setItems(rows);
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setError(err instanceof Error ? err.message : 'Unable to load pending approvals.');
      } finally {
        if (!signal?.aborted) setIsLoading(false);
      }
    },
    [getToken],
  );

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  const handleViewReceipt = async (entry: AdminFinanceEntry) => {
    // Open window synchronously before await without 'noopener' so mobile browsers allow it.
    const tab = window.open('', '_blank');
    if (tab) tab.opener = null;
    setViewingReceiptId(entry.id);
    setError(null);
    try {
      const token = await getToken();
      if (!token) throw new Error('Session expired.');
      const { viewUrl } = await fetchFinanceEntryReceiptUrl(token, entry.id);
      if (tab) tab.location.href = viewUrl;
      else setError('Allow pop-ups for this site to view the receipt.');
    } catch (err) {
      tab?.close();
      setError(err instanceof Error ? err.message : 'Unable to open receipt.');
    } finally {
      setViewingReceiptId(null);
    }
  };

  const handleApprove = async (entry: AdminFinanceEntry) => {
    if (busyId) return;
    setBusyId(entry.id);
    setError(null);
    setNotice(null);
    try {
      const token = await getToken();
      if (!token) throw new Error('Session expired.');
      await decideFinanceEntry(token, entry.id, { decision: 'APPROVED' });
      setNotice(`Approved ${formatPaise(entry.amountPaise)} expense.`);
      await load();
      onDecided?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to approve expense.');
    } finally {
      setBusyId(null);
    }
  };

  const handleRejectConfirm = async (entry: AdminFinanceEntry, note: string) => {
    setBusyId(entry.id);
    setError(null);
    setNotice(null);
    try {
      const token = await getToken();
      if (!token) throw new Error('Session expired.');
      await decideFinanceEntry(token, entry.id, { decision: 'REJECTED', note });
      setRejectTarget(null);
      setNotice(`Rejected ${formatPaise(entry.amountPaise)} expense.`);
      await load();
      onDecided?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reject expense.');
      throw err;
    } finally {
      setBusyId(null);
    }
  };

  // Approvals are off until the owner sets a limit, so an empty queue takes no space.
  if (items.length === 0 && !error && !notice) return null;

  return (
    <section
      aria-labelledby={headingId}
      className="studio-card flex flex-col gap-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Clock className="h-4 w-4 text-warning" aria-hidden="true" />
          <h3 id={headingId} className="font-admin-sans text-base font-semibold text-admin-gray-900">
            Pending Expense Approvals
          </h3>
        </div>
        {!isLoading && !error && (
          <span className="rounded-full bg-warning-container px-2.5 py-0.5 font-mono text-[11px] font-semibold uppercase text-warning tabular-nums">
            {items.length} pending
          </span>
        )}
      </div>

      {notice && (
        <p role="status" className="rounded-xl border border-admin-green-200 bg-admin-green-50 p-3 text-sm text-admin-green-800">
          {notice}
        </p>
      )}
      {error && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-error-container bg-error-container/30 p-3 text-sm text-danger-ink"
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void load()}
            className="min-h-[44px] rounded-lg border border-danger-ink/30 bg-white px-3 text-xs font-semibold"
          >
            Retry
          </button>
        </div>
      )}

      {isLoading ? (
        <div
          aria-busy="true"
          aria-label="Loading pending approvals"
          className="h-16 rounded-xl bg-admin-gray-100 animate-pulse"
        />
      ) : items.length === 0 ? (
        <p className="rounded-xl border border-admin-gray-200 bg-admin-gray-50 px-4 py-3 text-sm text-admin-gray-600">
          No expenses waiting for approval.
        </p>
      ) : (
        <ul className="space-y-3">
          {items.map((entry) => {
            const isOwn = Boolean(currentAdminId && entry.createdByAdminId === currentAdminId);
            const selfBlocked = isOwn && !isSuperAdmin;
            const busy = busyId === entry.id;
            return (
              <li
                key={entry.id}
                className="flex flex-col gap-3 rounded-2xl border border-amber-200 bg-amber-50/30 p-4 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-admin-gray-900">
                      {categoryLabel(entry.kind as 'EXPENSE' | 'MARGIN' | 'OVERHEAD', entry.category)}
                    </span>
                    <span className="font-bold tabular-nums text-admin-gray-900">
                      {formatPaise(entry.amountPaise)}
                    </span>
                    <span className="inline-flex items-center gap-1 rounded-full bg-warning-container px-2 py-0.5 font-mono text-[10px] font-semibold uppercase text-warning">
                      <Clock className="h-3 w-3" aria-hidden="true" />
                      Pending
                    </span>
                  </div>
                  <p className="text-xs text-admin-gray-700">
                    Submitted by{' '}
                    <span className="font-semibold">
                      {entry.createdByName ?? 'Unknown staff'}
                    </span>
                    {' · '}
                    {formatIsoDate(entry.entryDate)}
                    {(entry.tripTitle || entry.batchCode) && (
                      <>
                        {' · '}
                        <span>
                          {[entry.tripTitle, entry.batchCode].filter(Boolean).join(' · ')}
                        </span>
                      </>
                    )}
                  </p>
                  {entry.note && (
                    <p className="text-xs text-admin-gray-600">Note: {entry.note}</p>
                  )}
                  {selfBlocked && (
                    <p className="text-xs font-medium text-warning">
                      Another finance manager or super admin must approve your own submission.
                    </p>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {entry.hasReceipt && (
                    <button
                      type="button"
                      disabled={viewingReceiptId === entry.id}
                      onClick={() => void handleViewReceipt(entry)}
                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-admin-gray-300 bg-white px-3 text-xs font-semibold text-admin-gray-800 hover:border-admin-green-700 disabled:opacity-50"
                    >
                      <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{viewingReceiptId === entry.id ? 'Opening…' : 'Receipt'}</span>
                    </button>
                  )}
                  {!selfBlocked && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleApprove(entry)}
                      className="inline-flex min-h-[44px] flex-1 sm:flex-none items-center justify-center gap-1.5 rounded-xl bg-admin-green-700 px-4 text-xs font-semibold text-white hover:bg-admin-green-800 disabled:opacity-50"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{busy ? 'Saving…' : 'Approve'}</span>
                    </button>
                  )}
                  {!selfBlocked && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => setRejectTarget(entry)}
                      className="inline-flex min-h-[44px] flex-1 sm:flex-none items-center justify-center gap-1.5 rounded-xl border border-rose-300 bg-white px-4 text-xs font-semibold text-danger-ink hover:bg-rose-50 disabled:opacity-50"
                    >
                      <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Reject</span>
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {rejectTarget && (
        <RejectExpenseDialog
          entry={rejectTarget}
          onClose={() => setRejectTarget(null)}
          onConfirm={(note) => handleRejectConfirm(rejectTarget, note)}
        />
      )}
    </section>
  );
}

function RejectExpenseDialog({
  entry,
  onClose,
  onConfirm,
}: {
  entry: AdminFinanceEntry;
  onClose: () => void;
  onConfirm: (note: string) => Promise<void>;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useFocusTrap(true, containerRef, onClose);

  const [note, setNote] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = note.trim();
    if (!trimmed) {
      setError('A note is required when rejecting an expense.');
      return;
    }
    setIsSaving(true);
    setError(null);
    try {
      await onConfirm(trimmed);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reject expense.');
    } finally {
      setIsSaving(false);
    }
  };

  return createPortal(
    <div
      className="admin-studio fixed inset-0 z-50 flex items-end justify-center bg-black/50 sm:items-center sm:p-4"
      role="presentation"
      onClick={(e) => {
        e.stopPropagation();
        if (!isSaving) onClose();
      }}
    >
      <div
        ref={containerRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-t-3xl bg-white p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] space-y-4 sm:rounded-3xl"
      >
        <div className="flex items-center justify-between gap-2">
          <h3 id={titleId} className="font-headline text-lg font-semibold text-admin-gray-900">
            Reject expense
          </h3>
          <button
            type="button"
            aria-label="Close"
            disabled={isSaving}
            onClick={onClose}
            className="inline-flex h-[44px] w-[44px] items-center justify-center rounded-full text-admin-gray-700 hover:bg-admin-gray-100"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>
        <p className="text-sm text-admin-gray-700">
          Rejecting <span className="font-semibold">{formatPaise(entry.amountPaise)}</span> (
          {entry.createdByName ?? 'staff'}). Please explain why so they can fix and resubmit.
        </p>
        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3">
          <label className="flex flex-col gap-1 text-sm font-semibold text-admin-gray-800">
            Rejection note (required)
            <textarea
              rows={3}
              required
              maxLength={300}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="e.g. Missing receipt or wrong batch"
              className="min-h-[88px] w-full rounded-xl border border-admin-gray-200 bg-white px-3 py-2 text-base text-admin-gray-900 focus:border-admin-green-700 focus:outline-none focus:ring-2 focus:ring-admin-green-600/30"
            />
          </label>
          {error && (
            <p role="alert" className="text-sm font-medium text-danger-ink">
              {error}
            </p>
          )}
          <div className="flex gap-2">
            <button
              type="submit"
              disabled={isSaving}
              className="min-h-[44px] flex-1 rounded-xl bg-danger-ink px-4 text-sm font-semibold text-white disabled:opacity-50"
            >
              {isSaving ? 'Rejecting…' : 'Confirm rejection'}
            </button>
            <button
              type="button"
              disabled={isSaving}
              onClick={onClose}
              className="min-h-[44px] rounded-xl border border-admin-gray-300 px-4 text-sm font-semibold text-admin-gray-700"
            >
              Cancel
            </button>
          </div>
        </form>
      </div>
    </div>,
    document.body,
  );
}
