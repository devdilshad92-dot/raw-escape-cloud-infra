import { useCallback, useEffect, useState } from 'react';
import {
  createAdminFinanceEntry,
  deleteAdminFinanceEntry,
  fetchAdminBatchFinance,
  fetchAdminFinancePnl,
  updateAdminFinanceEntry,
} from '../../services/adminCmsApi';
import type {
  AdminBatchFinanceResponse,
  AdminBatchPnlRow,
  AdminFinanceEntry,
  AdminFinancePnlResponse,
  AdminMonthlyPnlSummary,
} from '../../types/admin';
import { categoryLabel, formatPaise } from '../../utils/financeLedger';
import { AdminFinanceEntryForm, type FinanceEntryDraft } from './AdminFinanceEntryForm';

type GetToken = () => Promise<string | null>;

interface AdminFinancePnlPanelProps {
  getToken: GetToken;
  /** summary: month cards only (Overview & Health). full: plus overheads and batch ledgers. */
  mode?: 'full' | 'summary';
}

function currentYearMonth(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split('-').map(Number);
  const index = y * 12 + (m - 1) + delta;
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}`;
}

function monthLabel(month: string): string {
  const [y, m] = month.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
}

function errorMessage(err: unknown, fallback: string): string {
  return err instanceof Error ? err.message : fallback;
}

function isAbort(err: unknown): boolean {
  return (err as { name?: string })?.name === 'AbortError';
}

async function requireToken(getToken: GetToken): Promise<string> {
  const token = await getToken();
  if (!token) throw new Error('Administrator session expired. Sign in again.');
  return token;
}

function SummaryCard({
  label,
  value,
  hint,
  tone = 'plain',
}: {
  label: string;
  value: string;
  hint?: string;
  tone?: 'plain' | 'profit' | 'loss';
}) {
  const toneClass =
    tone === 'profit'
      ? 'bg-pine-gradient text-white border-transparent'
      : tone === 'loss'
        ? 'bg-red-50 text-red-900 border-red-200'
        : 'bg-white text-on-surface border-champagne/40';
  return (
    <div className={`rounded-2xl border p-4 ${toneClass}`}>
      <p className={`text-xs font-semibold uppercase tracking-wide ${tone === 'profit' ? 'text-white/80' : 'text-[#1E4635]'}`}>
        {label}
      </p>
      <p className="mt-1 font-display text-2xl font-semibold tabular-nums">{value}</p>
      {hint && <p className={`mt-1 text-xs ${tone === 'profit' ? 'text-white/80' : 'text-on-surface-variant'}`}>{hint}</p>}
    </div>
  );
}

function MonthCards({ summary, previous }: { summary: AdminMonthlyPnlSummary; previous: AdminMonthlyPnlSummary }) {
  const netCollected = summary.collectedPaise - summary.refundedPaise;
  const delta = summary.netProfitPaise - previous.netProfitPaise;
  const comparison = previous.hasActivity
    ? `${formatPaise(delta, true)} vs ${monthLabel(previous.month)}`
    : 'No data for previous month';
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4" data-testid="pnl-summary-cards">
      <SummaryCard
        label="Collected"
        value={formatPaise(netCollected)}
        hint={`${formatPaise(summary.collectedPaise)} in − ${formatPaise(summary.refundedPaise)} refunds${
          summary.marginPaise ? ` · +${formatPaise(summary.marginPaise)} margin` : ''
        }`}
      />
      <SummaryCard label="Trip expenses" value={formatPaise(summary.expensePaise)} />
      <SummaryCard
        label="Overheads"
        value={formatPaise(summary.overheadPaise)}
        hint={Object.entries(summary.overheadByCategoryPaise)
          .map(([cat, v]) => `${categoryLabel('OVERHEAD', cat)} ${formatPaise(v)}`)
          .join(' · ') || undefined}
      />
      <SummaryCard
        label="Net profit"
        value={formatPaise(summary.netProfitPaise)}
        hint={comparison}
        tone={summary.netProfitPaise < 0 ? 'loss' : 'profit'}
      />
    </div>
  );
}

function EntryList({
  entries,
  onEdit,
  onDelete,
  busyId,
}: {
  entries: AdminFinanceEntry[];
  onEdit: (entry: AdminFinanceEntry) => void;
  onDelete: (entry: AdminFinanceEntry) => void;
  busyId: string | null;
}) {
  if (entries.length === 0) {
    return <p className="rounded-xl bg-[#FAF8F5] p-4 text-sm text-on-surface-variant">No entries yet.</p>;
  }
  return (
    <ul className="divide-y divide-outline-variant rounded-xl border border-outline-variant bg-white">
      {entries.map((entry) => (
        <li key={entry.id} className="flex items-center gap-2 p-3">
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold text-on-surface">
              {categoryLabel(entry.kind, entry.category)}
              {entry.kind === 'MARGIN' && (
                <span className="ml-2 rounded-full bg-secondary-container px-2 py-0.5 text-xs text-secondary">margin</span>
              )}
            </p>
            <p className="truncate text-xs text-on-surface-variant">
              {new Date(`${entry.entryDate}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}
              {entry.note ? ` · ${entry.note}` : ''}
              {entry.updatedAt !== entry.createdAt ? ' · edited' : ''}
            </p>
          </div>
          <p className={`text-sm font-semibold tabular-nums ${entry.kind === 'MARGIN' ? 'text-secondary' : 'text-on-surface'}`}>
            {entry.kind === 'MARGIN' ? '+' : '−'}
            {formatPaise(entry.amountPaise)}
          </p>
          <button
            type="button"
            onClick={() => onEdit(entry)}
            className="min-h-[44px] min-w-[44px] rounded-lg text-sm font-semibold text-secondary"
            aria-label={`Edit ${categoryLabel(entry.kind, entry.category)} entry`}
          >
            Edit
          </button>
          <button
            type="button"
            disabled={busyId === entry.id}
            onClick={() => onDelete(entry)}
            className="min-h-[44px] min-w-[44px] rounded-lg text-sm font-semibold text-red-700 disabled:opacity-50"
            aria-label={`Delete ${categoryLabel(entry.kind, entry.category)} entry`}
          >
            Delete
          </button>
        </li>
      ))}
    </ul>
  );
}

/** Shared create / edit / delete handling for a list of ledger entries. */
function useLedgerActions(getToken: GetToken, onChanged: () => Promise<void>) {
  const [editing, setEditing] = useState<AdminFinanceEntry | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const save = async (draft: FinanceEntryDraft, batchId: string | null): Promise<boolean> => {
    setIsSaving(true);
    setError(null);
    try {
      const token = await requireToken(getToken);
      if (editing) {
        await updateAdminFinanceEntry(token, editing.id, {
          category: draft.category,
          amountInr: draft.amountInr,
          entryDate: draft.entryDate,
          note: draft.note,
        });
        setEditing(null);
      } else {
        await createAdminFinanceEntry(token, { ...draft, batchId: draft.kind === 'OVERHEAD' ? null : batchId });
      }
      await onChanged();
      return true;
    } catch (err) {
      setError(errorMessage(err, 'Unable to save entry.'));
      return false;
    } finally {
      setIsSaving(false);
    }
  };

  const remove = async (entry: AdminFinanceEntry) => {
    if (!window.confirm(`Delete ${categoryLabel(entry.kind, entry.category)} ${formatPaise(entry.amountPaise)}?`)) return;
    setBusyId(entry.id);
    setError(null);
    try {
      await deleteAdminFinanceEntry(await requireToken(getToken), entry.id);
      if (editing?.id === entry.id) setEditing(null);
      await onChanged();
    } catch (err) {
      setError(errorMessage(err, 'Unable to delete entry.'));
    } finally {
      setBusyId(null);
    }
  };

  return { editing, setEditing, isSaving, busyId, error, save, remove };
}

/** Bottom sheet (full screen on phones) with one batch's P&L and itemized ledger. */
export function AdminBatchLedgerDrawer({
  getToken,
  batchId,
  title,
  onClose,
  onChanged,
}: {
  getToken: GetToken;
  batchId: string;
  title: string;
  onClose: () => void;
  onChanged?: () => void;
}) {
  const [data, setData] = useState<AdminBatchFinanceResponse | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const load = useCallback(
    async (signal?: AbortSignal) => {
      try {
        const token = await requireToken(getToken);
        const result = await fetchAdminBatchFinance(token, batchId, signal);
        if (!result?.pnl || !Array.isArray(result.entries)) {
          throw new Error('Unexpected batch ledger response.');
        }
        setData(result);
        setLoadError(null);
      } catch (err) {
        if (!isAbort(err)) setLoadError(errorMessage(err, 'Unable to load batch ledger.'));
      }
    },
    [batchId, getToken],
  );

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const ledger = useLedgerActions(getToken, async () => {
    await load();
    onChanged?.();
  });
  const pnl: AdminBatchPnlRow | undefined = data?.pnl;

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-scrim/60 sm:items-center" role="presentation" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Profit & expenses for ${title}`}
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[100dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-3xl bg-surface sm:max-h-[90vh] sm:rounded-3xl"
      >
        <header className="flex items-center gap-3 border-b border-champagne/40 bg-white px-4 py-3">
          <div className="min-w-0 flex-1">
            <p className="text-xs font-semibold uppercase tracking-wide text-[#1E4635]">Profit & Expenses</p>
            <h3 className="truncate font-display text-lg font-semibold text-primary">{title}</h3>
          </div>
          <button type="button" onClick={onClose} className="min-h-[44px] min-w-[44px] rounded-full text-2xl text-on-surface" aria-label="Close">
            ×
          </button>
        </header>
        <div className="flex-1 space-y-4 overflow-y-auto p-4">
          {loadError && <p role="alert" className="text-sm text-red-700">{loadError}</p>}
          {!data && !loadError && <p className="text-sm text-on-surface-variant">Loading ledger…</p>}
          {pnl && (
            <dl className="grid grid-cols-2 gap-2 text-sm" data-testid="batch-pnl">
              <div className="rounded-xl bg-white p-3">
                <dt className="text-xs text-on-surface-variant">Collected − refunds</dt>
                <dd className="font-semibold tabular-nums">{formatPaise(pnl.collectedPaise - pnl.refundedPaise)}</dd>
              </div>
              <div className="rounded-xl bg-white p-3">
                <dt className="text-xs text-on-surface-variant">Ancillary margin</dt>
                <dd className="font-semibold tabular-nums text-secondary">+{formatPaise(pnl.marginPaise)}</dd>
              </div>
              <div className="rounded-xl bg-white p-3">
                <dt className="text-xs text-on-surface-variant">Expenses</dt>
                <dd className="font-semibold tabular-nums">−{formatPaise(pnl.expensePaise)}</dd>
              </div>
              <div className={`rounded-xl p-3 ${pnl.netProfitPaise < 0 ? 'bg-red-50 text-red-900' : 'bg-pine-gradient text-white'}`}>
                <dt className="text-xs opacity-80">Net batch profit</dt>
                <dd className="font-display text-lg font-semibold tabular-nums">{formatPaise(pnl.netProfitPaise)}</dd>
              </div>
            </dl>
          )}
          <section className="rounded-2xl border border-champagne/40 bg-white p-4">
            <AdminFinanceEntryForm
              kinds={['EXPENSE', 'MARGIN']}
              editing={ledger.editing}
              isSaving={ledger.isSaving}
              onSubmit={(draft) => ledger.save(draft, batchId)}
              onCancelEdit={() => ledger.setEditing(null)}
            />
            {ledger.error && <p role="alert" className="mt-2 text-sm text-red-700">{ledger.error}</p>}
          </section>
          {data && (
            <EntryList entries={data.entries} onEdit={ledger.setEditing} onDelete={(e) => void ledger.remove(e)} busyId={ledger.busyId} />
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * Monthly P&L (Overview & Health) and, in full mode, monthly overheads plus a
 * per-batch Profit & Expenses ledger (Batches & Capacity). All totals come from the API.
 */
export function AdminFinancePnlPanel({ getToken, mode = 'full' }: AdminFinancePnlPanelProps) {
  const [month, setMonth] = useState<string>(currentYearMonth);
  const [pnl, setPnl] = useState<AdminFinancePnlResponse | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [openBatch, setOpenBatch] = useState<AdminBatchPnlRow | null>(null);

  const load = useCallback(
    async (signal?: AbortSignal) => {
      setIsLoading(true);
      try {
        const token = await requireToken(getToken);
        const data = await fetchAdminFinancePnl(token, month, signal);
        if (!data?.summary || !data.previous) throw new Error('Unexpected P&L response.');
        setPnl(data);
        setError(null);
      } catch (err) {
        if (!isAbort(err)) setError(errorMessage(err, 'Unable to load P&L.'));
      } finally {
        setIsLoading(false);
      }
    },
    [getToken, month],
  );

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  const overheadLedger = useLedgerActions(getToken, () => load());

  return (
    <section className="space-y-4 rounded-3xl border border-champagne/40 bg-[#FAF8F5] p-4 sm:p-6" aria-labelledby="pnl-heading">
      <div className="flex flex-wrap items-center gap-2">
        <h2 id="pnl-heading" className="mr-auto font-display text-xl font-semibold text-primary">
          Profit & Loss
        </h2>
        <div className="flex items-center gap-1">
          <button type="button" onClick={() => setMonth((m) => shiftMonth(m, -1))} className="min-h-[44px] min-w-[44px] rounded-full border border-outline-variant bg-white" aria-label="Previous month">
            ‹
          </button>
          <input
            type="month"
            aria-label="Month"
            value={month}
            onChange={(e) => e.target.value && setMonth(e.target.value)}
            className="min-h-[44px] rounded-xl border border-outline-variant bg-white px-3 text-base"
          />
          <button type="button" onClick={() => setMonth((m) => shiftMonth(m, 1))} className="min-h-[44px] min-w-[44px] rounded-full border border-outline-variant bg-white" aria-label="Next month">
            ›
          </button>
        </div>
      </div>

      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      {isLoading && !pnl && <p className="text-sm text-on-surface-variant">Loading {monthLabel(month)}…</p>}
      {pnl && <MonthCards summary={pnl.summary} previous={pnl.previous} />}
      {pnl && !pnl.summary.hasActivity && (
        <p className="text-sm text-on-surface-variant">No payments, refunds or ledger entries in {monthLabel(month)} yet.</p>
      )}

      {mode === 'full' && pnl && (
        <>
          <div>
            <h3 className="mb-2 font-display text-lg font-semibold text-primary">Batches departing {monthLabel(month)}</h3>
            {pnl.batches.length === 0 ? (
              <p className="rounded-xl bg-white p-4 text-sm text-on-surface-variant">No batches depart this month.</p>
            ) : (
              <ul className="space-y-2">
                {pnl.batches.map((row) => (
                  <li key={row.batchId}>
                    <button
                      type="button"
                      onClick={() => setOpenBatch(row)}
                      className="flex min-h-[64px] w-full items-center gap-3 rounded-2xl border border-champagne/40 bg-white p-3 text-left"
                    >
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-semibold text-on-surface">{row.tripTitle}</span>
                        <span className="block text-xs text-on-surface-variant">
                          {row.batchCode} · {row.bookedSeats}/{row.totalSeats} seats · exp {formatPaise(row.expensePaise)}
                        </span>
                      </span>
                      <span className={`text-sm font-semibold tabular-nums ${row.netProfitPaise < 0 ? 'text-red-700' : 'text-secondary'}`}>
                        {formatPaise(row.netProfitPaise)}
                      </span>
                      <span aria-hidden className="text-[#1E4635]">›</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="space-y-3">
            <h3 className="font-display text-lg font-semibold text-primary">Monthly overheads</h3>
            <div className="rounded-2xl border border-champagne/40 bg-white p-4">
              <AdminFinanceEntryForm
                kinds={['OVERHEAD']}
                editing={overheadLedger.editing}
                isSaving={overheadLedger.isSaving}
                onSubmit={(draft) => overheadLedger.save(draft, null)}
                onCancelEdit={() => overheadLedger.setEditing(null)}
              />
              {overheadLedger.error && <p role="alert" className="mt-2 text-sm text-red-700">{overheadLedger.error}</p>}
            </div>
            <EntryList
              entries={pnl.overheads}
              onEdit={overheadLedger.setEditing}
              onDelete={(e) => void overheadLedger.remove(e)}
              busyId={overheadLedger.busyId}
            />
          </div>
        </>
      )}

      {openBatch && (
        <AdminBatchLedgerDrawer
          getToken={getToken}
          batchId={openBatch.batchId}
          title={`${openBatch.tripTitle} · ${openBatch.batchCode}`}
          onClose={() => setOpenBatch(null)}
          onChanged={() => void load()}
        />
      )}
    </section>
  );
}
