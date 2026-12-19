import { CheckCircle2, Wallet, X } from 'lucide-react';
import { useCallback, useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { useFocusTrap } from '../../../hooks/useFocusTrap';
import { fetchReimbursements, payReimbursements } from '../../../services/staffOpsApi';
import type {
  ReimbursementEntry,
  ReimbursementMethod,
  ReimbursementsListResponse,
  ReimbursementStateFilter,
} from '../../../types/staffOps';
import { formatDateTimeIst, formatIsoDate } from '../../../utils/batchLifecycle';
import { categoryLabel, formatPaise } from '../../../utils/financeLedger';

interface ReimbursementsPanelProps {
  getToken: () => Promise<string | null>;
  currentAdminId?: string;
  isSuperAdmin?: boolean;
  /** False when rendered for non-finance staff ("What I am owed"). */
  canManageAll?: boolean;
  refreshKey?: number;
  onPaid?: () => void;
}

const METHOD_LABELS: Record<ReimbursementMethod, string> = {
  UPI: 'UPI',
  BANK_TRANSFER: 'Bank transfer',
  CASH: 'Cash',
};

const STATE_OPTIONS: Array<{ value: ReimbursementStateFilter; label: string }> = [
  { value: 'open', label: 'Open' },
  { value: 'paid', label: 'Paid' },
  { value: 'all', label: 'All' },
];

export function ReimbursementsPanel({
  getToken,
  currentAdminId,
  isSuperAdmin = false,
  canManageAll = false,
  refreshKey = 0,
  onPaid,
}: ReimbursementsPanelProps) {
  const headingId = useId();
  const [stateFilter, setStateFilter] = useState<ReimbursementStateFilter>('open');
  const [data, setData] = useState<ReimbursementsListResponse | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [payDialogOpen, setPayDialogOpen] = useState(false);

  const reqSeq = useRef(0);

  const load = useCallback(
    async (filter: ReimbursementStateFilter, signal?: AbortSignal) => {
      const seq = ++reqSeq.current;
      setIsLoading(true);
      setError(null);
      try {
        const token = await getToken();
        if (!token || signal?.aborted || seq !== reqSeq.current) return;
        const result = await fetchReimbursements(token, filter, signal);
        if (signal?.aborted || seq !== reqSeq.current) return;
        setData(result);
        setSelectedIds((prev) =>
          prev.filter((id) =>
            result.items.some(
              (item) =>
                item.id === id &&
                !item.reimbursedAt &&
                item.approvalStatus === 'APPROVED',
            ),
          ),
        );
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        if (seq !== reqSeq.current) return;
        setError(err instanceof Error ? err.message : 'Unable to load reimbursements.');
      } finally {
        if (!signal?.aborted && seq === reqSeq.current) setIsLoading(false);
      }
    },
    [getToken],
  );

  useEffect(() => {
    const controller = new AbortController();
    void load(stateFilter, controller.signal);
    return () => controller.abort();
  }, [load, stateFilter, refreshKey]);

  // Rows of another filter never show under the chosen one.
  const items = useMemo(() => (data?.state === stateFilter ? data.items : []), [data, stateFilter]);
  const totals = data?.totalsByPerson ?? [];

  const selectedEntries = useMemo(
    () => items.filter((item) => selectedIds.includes(item.id)),
    [items, selectedIds],
  );
  const selectedTotalPaise = useMemo(
    () => selectedEntries.reduce((sum, item) => sum + item.amountPaise, 0),
    [selectedEntries],
  );
  const selectedOwnerId = selectedEntries[0]?.paidByAdminId ?? null;
  const selectedOwnerName = selectedEntries[0]?.paidByName ?? 'staff member';

  const toggleSelect = (entry: ReimbursementEntry) => {
    setNotice(null);
    setError(null);
    const isSelected = selectedIds.includes(entry.id);
    if (!isSelected && selectedOwnerId && selectedOwnerId !== entry.paidByAdminId) {
      setNotice('Select entries for one staff member at a time.');
      return;
    }
    setSelectedIds((prev) =>
      isSelected ? prev.filter((id) => id !== entry.id) : [...prev, entry.id],
    );
  };

  const handleConfirmPay = async (method: ReimbursementMethod, reference: string) => {
    const token = await getToken();
    if (!token) throw new Error('Session expired.');
    const res = await payReimbursements(token, {
      entryIds: selectedIds,
      method,
      reference: reference.trim() || null,
    });
    setPayDialogOpen(false);
    setSelectedIds([]);
    setNotice(
      `Marked ${res.paidCount} ${res.paidCount === 1 ? 'expense' : 'expenses'} (${formatPaise(
        res.totalPaise,
      )}) as paid via ${METHOD_LABELS[method]}.`,
    );
    // The parent bumps refreshKey, which reloads this list too.
    if (onPaid) onPaid();
    else await load(stateFilter);
  };

  const isManagerView = canManageAll && Boolean(data?.canManageAll ?? canManageAll);

  return (
    <section aria-labelledby={headingId} className="studio-card flex flex-col gap-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-2">
          <Wallet className="h-4 w-4 text-admin-green-700" aria-hidden="true" />
          <h3 id={headingId} className="font-admin-sans text-base font-semibold text-admin-gray-900">
            {isManagerView ? 'Staff Reimbursements' : 'What I am owed'}
          </h3>
        </div>
        <div role="group" aria-label="Reimbursement status filter" className="flex gap-1.5">
          {STATE_OPTIONS.map((opt) => {
            const active = stateFilter === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                aria-pressed={active}
                onClick={() => setStateFilter(opt.value)}
                className={`min-h-[44px] rounded-full border px-3.5 text-xs font-semibold transition-colors md:min-h-[36px] ${
                  active
                    ? 'border-admin-green-700 bg-admin-green-700 text-white'
                    : 'border-admin-gray-200 bg-white text-admin-gray-700 hover:bg-admin-gray-100'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </div>

      {notice && (
        <p
          role="status"
          className="rounded-xl border border-admin-green-200 bg-admin-green-50 p-3 text-sm text-admin-green-800"
        >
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
            onClick={() => void load(stateFilter)}
            className="min-h-[44px] rounded-lg border border-danger-ink/30 bg-white px-3 text-xs font-semibold"
          >
            Retry
          </button>
        </div>
      )}

      {!isLoading && totals.length > 0 && (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {totals.map((person) => (
            <div
              key={person.adminUserId}
              className="rounded-xl border border-admin-gray-200 bg-admin-gray-50 p-3"
            >
              <p className="text-sm font-semibold text-admin-gray-900">{person.fullName}</p>
              <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs text-admin-gray-600 tabular-nums">
                <span>
                  Owed:{' '}
                  <strong className="text-admin-gray-900">{formatPaise(person.openPaise)}</strong>{' '}
                  ({person.openCount})
                </span>
                {person.pendingPaise > 0 && (
                  <span className="text-warning">
                    Pending approval: {formatPaise(person.pendingPaise)} ({person.pendingCount})
                  </span>
                )}
                <span>
                  Paid: {formatPaise(person.paidPaise)} ({person.paidCount})
                </span>
              </div>
            </div>
          ))}
        </div>
      )}

      {isLoading ? (
        <div
          aria-busy="true"
          aria-label="Loading reimbursements"
          className="h-20 rounded-xl bg-admin-gray-100 animate-pulse"
        />
      ) : error && items.length === 0 ? null : items.length === 0 ? (
        <p className="rounded-xl border border-admin-gray-200 bg-admin-gray-50 px-4 py-4 text-sm text-admin-gray-600">
          {stateFilter === 'open'
            ? 'No open reimbursements right now.'
            : stateFilter === 'paid'
              ? 'No paid reimbursements yet.'
              : 'No personal expenses logged yet.'}
        </p>
      ) : (
        <ul className="space-y-2.5">
          {items.map((entry) => {
            const isPaid = Boolean(entry.reimbursedAt);
            const isApproved = entry.approvalStatus === 'APPROVED';
            const isOwn = Boolean(currentAdminId && entry.paidByAdminId === currentAdminId);
            const selfBlocked = isOwn && !isSuperAdmin;
            const canSelect = isManagerView && !isPaid && isApproved && !selfBlocked;
            const checked = selectedIds.includes(entry.id);
            return (
              <li
                key={entry.id}
                className={`rounded-2xl border p-3.5 ${
                  checked
                    ? 'border-admin-green-600 bg-admin-green-50/40'
                    : 'border-admin-gray-200 bg-white'
                }`}
              >
                <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                  <div className="flex items-start gap-2.5 min-w-0">
                    {canSelect && (
                      <label className="studio-raw inline-flex min-h-[44px] min-w-[44px] shrink-0 cursor-pointer items-center justify-center">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleSelect(entry)}
                          aria-label={`Select ${categoryLabel(entry.kind as 'EXPENSE' | 'MARGIN' | 'OVERHEAD', entry.category)} ${formatPaise(entry.amountPaise)} for ${entry.paidByName ?? 'staff'}`}
                          className="h-5 w-5 rounded border-admin-gray-300 text-admin-green-700 focus:ring-admin-green-600"
                        />
                      </label>
                    )}
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-admin-gray-900">
                          {categoryLabel(entry.kind as 'EXPENSE' | 'MARGIN' | 'OVERHEAD', entry.category)}
                        </span>
                        <span className="font-bold tabular-nums text-admin-gray-900">
                          {formatPaise(entry.amountPaise)}
                        </span>
                        {isPaid ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-admin-green-100 px-2 py-0.5 text-[11px] font-semibold text-admin-green-800">
                            <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                            Paid
                          </span>
                        ) : isApproved ? (
                          <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-800">
                            Owed
                          </span>
                        ) : (
                          <span className="rounded-full bg-warning-container px-2 py-0.5 text-[11px] font-semibold text-warning">
                            Waiting approval
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-admin-gray-600">
                        {entry.paidByName ?? 'Staff'} · {formatIsoDate(entry.entryDate)}
                        {(entry.tripTitle || entry.batchCode) && (
                          <> · {[entry.tripTitle, entry.batchCode].filter(Boolean).join(' · ')}</>
                        )}
                      </p>
                      {entry.note && <p className="text-xs text-admin-gray-600">{entry.note}</p>}
                      {isPaid && entry.reimbursedAt && (
                        <p className="text-xs text-admin-green-800">
                          Paid on {formatDateTimeIst(entry.reimbursedAt)}
                          {entry.reimbursementMethod
                            ? ` via ${METHOD_LABELS[entry.reimbursementMethod as ReimbursementMethod] ?? entry.reimbursementMethod}`
                            : ''}
                          {entry.reimbursementReference ? ` · Ref: ${entry.reimbursementReference}` : ''}
                        </p>
                      )}
                      {isManagerView && !isPaid && isApproved && selfBlocked && (
                        <p className="text-xs text-warning">
                          A super admin must mark your own reimbursement as paid.
                        </p>
                      )}
                    </div>
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {isManagerView && selectedIds.length > 0 && (
        <div className="sticky bottom-3 z-20 flex flex-col gap-2 rounded-2xl border border-admin-green-700 bg-admin-green-900 p-3.5 text-white shadow-lg sm:flex-row sm:items-center sm:justify-between">
          <div className="text-sm">
            <strong>
              {selectedIds.length} selected for {selectedOwnerName}
            </strong>{' '}
            · <span className="tabular-nums">{formatPaise(selectedTotalPaise)}</span>
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setPayDialogOpen(true)}
              className="min-h-[44px] flex-1 rounded-xl bg-white px-4 text-sm font-semibold text-admin-green-900 hover:bg-admin-gray-100 sm:flex-none"
            >
              Mark {selectedIds.length} as paid
            </button>
            <button
              type="button"
              onClick={() => setSelectedIds([])}
              className="min-h-[44px] rounded-xl border border-admin-green-300 px-3 text-xs font-semibold text-white hover:bg-admin-green-800"
            >
              Clear
            </button>
          </div>
        </div>
      )}

      {payDialogOpen && (
        <PayReimbursementDialog
          count={selectedIds.length}
          ownerName={selectedOwnerName}
          totalPaise={selectedTotalPaise}
          onClose={() => setPayDialogOpen(false)}
          onConfirm={handleConfirmPay}
        />
      )}
    </section>
  );
}

function PayReimbursementDialog({
  count,
  ownerName,
  totalPaise,
  onClose,
  onConfirm,
}: {
  count: number;
  ownerName: string;
  totalPaise: number;
  onClose: () => void;
  onConfirm: (method: ReimbursementMethod, reference: string) => Promise<void>;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useFocusTrap(true, containerRef, onClose);

  const [method, setMethod] = useState<ReimbursementMethod>('UPI');
  const [reference, setReference] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (isSaving) return;
    setIsSaving(true);
    setError(null);
    try {
      await onConfirm(method, reference);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to mark as paid.');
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
        className="w-full max-w-md space-y-4 rounded-t-3xl bg-white p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] sm:rounded-3xl"
      >
        <div className="flex items-center justify-between gap-2">
          <h3 id={titleId} className="font-admin-display text-lg font-semibold text-admin-gray-900">
            Mark {count} as paid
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
          Reimbursing <strong>{ownerName}</strong> for{' '}
          <strong className="tabular-nums">{formatPaise(totalPaise)}</strong> ({count}{' '}
          {count === 1 ? 'expense' : 'expenses'}). This cannot be undone.
        </p>
        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3">
          <label className="flex flex-col gap-1 text-sm font-semibold text-admin-gray-800">
            Payment method
            <select
              value={method}
              onChange={(e) => setMethod(e.target.value as ReimbursementMethod)}
              className="min-h-[44px] w-full rounded-xl border border-admin-gray-200 bg-white px-3 text-base text-admin-gray-900"
            >
              <option value="UPI">UPI</option>
              <option value="BANK_TRANSFER">Bank transfer</option>
              <option value="CASH">Cash</option>
            </select>
          </label>
          <label className="flex flex-col gap-1 text-sm font-semibold text-admin-gray-800">
            Reference (optional)
            <input
              type="text"
              maxLength={120}
              value={reference}
              onChange={(e) => setReference(e.target.value)}
              placeholder="UTR, cheque or receipt number"
              className="min-h-[44px] w-full rounded-xl border border-admin-gray-200 bg-white px-3 text-base text-admin-gray-900"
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
              className="min-h-[44px] flex-1 rounded-xl bg-admin-green-700 px-4 text-sm font-semibold text-white hover:bg-admin-green-800 disabled:opacity-50"
            >
              {isSaving ? 'Saving…' : 'Confirm paid'}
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
