import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  createAdminFinanceEntry,
  deleteAdminFinanceEntry,
  fetchAdminBatchFinance,
  fetchAdminFinancePnl,
  updateAdminFinanceEntry,
} from '../../services/adminCmsApi';
import { fetchFinanceEntryReceiptUrl } from '../../services/productivityApi';
import type {
  AdminBatchFinanceResponse,
  AdminBatchPnlRow,
  AdminFinanceEntry,
  AdminFinancePnlResponse,
  AdminMonthlyPnlSummary,
} from '../../types/admin';
import {
  categoryLabel,
  FINANCE_CATEGORY_LABELS,
  formatPaise,
  todayIso,
} from '../../utils/financeLedger';
import { AdminFinanceEntryForm, type FinanceEntryDraft } from './AdminFinanceEntryForm';

type GetToken = () => Promise<string | null>;

interface AdminFinancePnlPanelProps {
  getToken: GetToken;
  /** summary: month cards only (Overview & Health). full: plus overheads and batch ledgers. */
  mode?: 'full' | 'summary';
  /** Monthly overheads (salaries etc.) and ancillary margins: finance and super admin only. */
  canManageOverheads?: boolean;
  /** Batch ledgers are editable (`can_manage_expenses`). */
  canManageExpenses?: boolean;
  /** Super admin: jump to Team & Roles payroll. */
  onOpenPayroll?: () => void;
  /** Change it to reload the figures for the month on screen. */
  refreshKey?: number;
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

type Tone = 'in' | 'trip' | 'overhead' | 'profit' | 'loss';

/** One colour per money flow so the cards, split bar and lists read the same way. */
const NEUTRAL_CARD = {
  card: 'border-admin-gray-200 bg-white text-admin-gray-900',
  label: 'text-admin-gray-700',
  dot: 'bg-admin-gray-300',
  hint: 'text-admin-gray-500',
};
const TONES: Record<Tone, { card: string; label: string; dot: string; hint: string }> = {
  in: { ...NEUTRAL_CARD, dot: 'bg-admin-green-500' },
  trip: { ...NEUTRAL_CARD, dot: 'bg-amber-500' },
  overhead: { ...NEUTRAL_CARD, dot: 'bg-admin-gray-400' },
  profit: {
    card: 'border-transparent bg-admin-green-700 text-white shadow-sm',
    label: 'text-admin-green-200',
    dot: 'bg-admin-green-200',
    hint: 'text-admin-green-200',
  },
  loss: {
    card: 'border-rose-200 bg-rose-50 text-rose-950',
    label: 'text-rose-800',
    dot: 'bg-rose-500',
    hint: 'text-rose-800',
  },
};

function SummaryCard({
  label,
  caption,
  value,
  hint,
  tone,
  operator,
}: {
  label: string;
  caption: string;
  value: string;
  hint?: string;
  tone: Tone;
  operator?: '−' | '=';
}) {
  const t = TONES[tone];
  return (
    <div className="relative">
      {operator && (
        <span
          aria-hidden
          className="absolute -left-[13px] top-1/2 z-10 hidden h-6 w-6 -translate-y-1/2 items-center justify-center rounded-full border border-admin-gray-200 bg-white text-sm font-bold text-admin-gray-500 shadow-sm lg:flex"
        >
          {operator}
        </span>
      )}
      <div className={`h-full rounded-2xl border p-4 ${t.card}`}>
        <p className={`flex items-center gap-1.5 font-mono text-[11px] font-medium uppercase tracking-[0.06em] ${t.label}`}>
          <span aria-hidden className={`h-2 w-2 rounded-full ${t.dot}`} />
          {label}
        </p>
        <p className="mt-1.5 font-admin-sans text-2xl font-bold tabular-nums tracking-tight sm:text-[1.7rem]">{value}</p>
        <p className={`mt-1 font-mono text-[11px] ${t.hint}`}>{hint ?? caption}</p>
      </div>
    </div>
  );
}

function MonthCards({ summary, previous }: { summary: AdminMonthlyPnlSummary; previous: AdminMonthlyPnlSummary }) {
  const netCollected = summary.collectedPaise - summary.refundedPaise;
  const delta = summary.netProfitPaise - previous.netProfitPaise;
  const income = netCollected + summary.marginPaise;
  const marginPct = income > 0 ? Math.round((summary.netProfitPaise / income) * 1000) / 10 : null;
  const comparison = previous.hasActivity
    ? `${formatPaise(delta, true)} vs ${monthLabel(previous.month)}`
    : 'No data for previous month';
  const overheadHint =
    Object.entries(summary.overheadByCategoryPaise)
      .map(([cat, v]) => `${categoryLabel('OVERHEAD', cat)} ${formatPaise(v)}`)
      .join(' · ') || undefined;
  const taxCollected = summary.taxCollectedPaise ?? 0;
  return (
    <div className="space-y-2.5">
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-4" data-testid="pnl-summary-cards">
      <SummaryCard
        tone="in"
        label="Collected"
        caption="Money in, after refunds"
        value={formatPaise(netCollected)}
        hint={`${formatPaise(summary.collectedPaise)} in − ${formatPaise(summary.refundedPaise)} refunds${
          summary.marginPaise ? ` · +${formatPaise(summary.marginPaise)} margin` : ''
        }`}
      />
      <SummaryCard
        tone="trip"
        operator="−"
        label="Trip expenses"
        caption="Food, stay, transport, guides"
        value={formatPaise(summary.expensePaise)}
      />
      <SummaryCard
        tone="overhead"
        operator="−"
        label="Overheads"
        caption="Salary, marketing, other"
        value={formatPaise(summary.overheadPaise)}
        hint={overheadHint}
      />
      <SummaryCard
        tone={summary.netProfitPaise < 0 ? 'loss' : 'profit'}
        operator="="
        label={summary.netProfitPaise < 0 ? 'Net loss' : 'Net profit'}
        caption="What is left"
        value={formatPaise(summary.netProfitPaise)}
        hint={marginPct === null ? comparison : `${marginPct}% margin · ${comparison}`}
      />
    </div>
    {taxCollected !== 0 && (
      <div className="flex items-center justify-between gap-2 rounded-xl border border-admin-gray-200 bg-white px-4 py-2.5 text-sm">
        <span className="text-admin-gray-700">GST collected</span>
        <span className="font-mono font-semibold tabular-nums text-admin-gray-900">
          {formatPaise(taxCollected)}
        </span>
      </div>
    )}
    </div>
  );
}

/** Stacked bar: how each rupee collected this month was used. */
function MoneySplitBar({ summary }: { summary: AdminMonthlyPnlSummary }) {
  const income = summary.collectedPaise - summary.refundedPaise + summary.marginPaise;
  const spent = summary.expensePaise + summary.overheadPaise;
  const base = Math.max(income, spent);
  if (base <= 0) return null;
  const profit = Math.max(income - spent, 0);
  const parts = [
    { key: 'trip', label: 'Trip expenses', value: summary.expensePaise, bar: 'bg-amber-500' },
    { key: 'overhead', label: 'Overheads', value: summary.overheadPaise, bar: 'bg-admin-gray-400' },
    { key: 'profit', label: 'Profit', value: profit, bar: 'bg-admin-green-500' },
  ].filter((part) => part.value > 0);
  const pct = (value: number) => Math.round((value / base) * 100);
  return (
    <div className="rounded-2xl border border-admin-gray-200 bg-white p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-sm font-semibold text-admin-gray-800">Where the money went</p>
        {spent > income && (
          <p className="text-xs font-semibold text-rose-700">
            Spending is {formatPaise(spent - income)} more than income
          </p>
        )}
      </div>
      <div
        className="mt-3 flex h-3 w-full overflow-hidden rounded-full bg-admin-gray-100"
        role="img"
        aria-label={parts.map((part) => `${part.label} ${pct(part.value)}%`).join(', ')}
      >
        {parts.map((part) => (
          <span key={part.key} className={`${part.bar} h-full`} style={{ width: `${(part.value / base) * 100}%` }} />
        ))}
      </div>
      <ul className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-xs text-admin-gray-600">
        {parts.map((part) => (
          <li key={part.key} className="flex items-center gap-1.5">
            <span aria-hidden className={`h-2.5 w-2.5 rounded-sm ${part.bar}`} />
            {part.label} <span className="font-semibold tabular-nums text-admin-gray-800">{pct(part.value)}%</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

const QUICK_AMOUNT_RE = /^\d{1,8}(\.\d{1,2})?$/;

/**
 * Quick tap-chip expense logger (Stitch Money & P&L): pick a trip-expense chip, an amount
 * and the departing batch, then log it to that batch's ledger in one tap.
 */
function QuickExpenseLogger({
  getToken,
  batches,
  onLogged,
}: {
  getToken: GetToken;
  batches: AdminBatchPnlRow[];
  onLogged: () => Promise<void>;
}) {
  const categories = Object.entries(FINANCE_CATEGORY_LABELS.EXPENSE);
  const [category, setCategory] = useState(categories[0][0]);
  const [amount, setAmount] = useState('');
  const [batchId, setBatchId] = useState('');
  const [note, setNote] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    if (!batches.some((b) => b.batchId === batchId)) setBatchId(batches[0]?.batchId ?? '');
  }, [batches, batchId]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const cleaned = amount.replace(/[,\s₹]/g, '');
    if (!QUICK_AMOUNT_RE.test(cleaned) || Number(cleaned) <= 0) {
      setMessage({ ok: false, text: 'Enter an amount in ₹, e.g. 1200.' });
      return;
    }
    if (!batchId) {
      setMessage({ ok: false, text: 'Pick the batch this expense belongs to.' });
      return;
    }
    setIsSaving(true);
    setMessage(null);
    try {
      await createAdminFinanceEntry(await requireToken(getToken), {
        kind: 'EXPENSE',
        category,
        batchId,
        amountInr: cleaned,
        entryDate: todayIso(),
        note: note.trim() || null,
      });
      setAmount('');
      setNote('');
      setMessage({ ok: true, text: `Logged ${categoryLabel('EXPENSE', category)} ₹${cleaned}.` });
      await onLogged();
    } catch (err) {
      setMessage({ ok: false, text: errorMessage(err, 'Unable to log expense.') });
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <section
      aria-labelledby="quick-expense-heading"
      className="rounded-2xl border border-admin-gray-200 bg-white p-4 sm:p-6 shadow-sm flex flex-col gap-4"
    >
      <div>
        <h3 id="quick-expense-heading" className="font-admin-display text-lg font-semibold text-admin-gray-900">
          Quick Tap-Chip Expense Logger
        </h3>
        <p className="text-sm text-admin-gray-600">
          Select a category chip, enter the amount, and log directly to the batch ledger.
        </p>
      </div>
      <div role="radiogroup" aria-label="Expense category" className="flex flex-wrap gap-2">
        {categories.map(([value, label]) => (
          <button
            key={value}
            type="button"
            role="radio"
            aria-checked={category === value}
            onClick={() => setCategory(value)}
            className={`min-h-[44px] md:min-h-[40px] rounded-full px-4 text-sm font-semibold transition-colors ${
              category === value
                ? 'bg-admin-green-700 text-white'
                : 'border border-admin-gray-200 bg-admin-gray-50 text-admin-gray-900 hover:bg-admin-gray-100'
            }`}
          >
            {label}
          </button>
        ))}
      </div>
      {batches.length === 0 ? (
        <p className="rounded-xl border border-dashed border-admin-gray-300 p-3 text-sm text-admin-gray-500">
          No batches depart this month, so there is no batch ledger to log to.
        </p>
      ) : (
        <form
          onSubmit={(e) => void submit(e)}
          className="grid gap-3 sm:grid-cols-[minmax(0,10rem)_minmax(0,1fr)_minmax(0,1fr)_auto] sm:items-end"
        >
          <label className="flex flex-col gap-1">
            <span className="text-xs font-semibold text-admin-gray-800">Amount (₹)</span>
            <input
              inputMode="decimal"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="1200"
              className="tabular-nums"
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-xs font-semibold text-admin-gray-800">Batch</span>
            <select value={batchId} onChange={(e) => setBatchId(e.target.value)}>
              {batches.map((b) => (
                <option key={b.batchId} value={b.batchId}>
                  {b.tripTitle} · {b.batchCode}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-xs font-semibold text-admin-gray-800">Vendor note</span>
            <input
              value={note}
              maxLength={200}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Optional"
            />
          </label>
          <button
            type="submit"
            disabled={isSaving}
            className="min-h-[44px] rounded-xl bg-admin-green-700 px-5 text-sm font-semibold text-white disabled:opacity-60"
          >
            {isSaving ? 'Logging…' : 'Log Expense'}
          </button>
        </form>
      )}
      {message && (
        <p
          role={message.ok ? 'status' : 'alert'}
          className={`text-sm ${message.ok ? 'text-admin-green-600' : 'text-rose-700'}`}
        >
          {message.text}
        </p>
      )}
    </section>
  );
}

function EntryList({
  entries,
  onEdit,
  onDelete,
  busyId,
  canModify = () => true,
  onViewReceipt,
  viewingReceiptId = null,
}: {
  entries: AdminFinanceEntry[];
  onEdit: (entry: AdminFinanceEntry) => void;
  onDelete: (entry: AdminFinanceEntry) => void;
  busyId: string | null;
  /** Hide edit/delete on lines this role may not change (the API enforces it too). */
  canModify?: (entry: AdminFinanceEntry) => boolean;
  onViewReceipt?: (entry: AdminFinanceEntry) => void;
  viewingReceiptId?: string | null;
}) {
  if (entries.length === 0) {
    return (
      <p className="rounded-xl border border-dashed border-admin-gray-300 bg-white p-4 text-center text-sm text-admin-gray-500">
        No entries yet. Add one with the form.
      </p>
    );
  }
  return (
    <ul className="divide-y divide-admin-gray-100 overflow-hidden rounded-xl border border-admin-gray-200 bg-white">
      {entries.map((entry) => (
        <li key={entry.id} className="flex flex-wrap items-center gap-2 p-3">
          <div className="min-w-0 flex-1">
            <p className="flex flex-wrap items-center gap-1.5 text-sm font-semibold text-admin-gray-900">
              <span>{categoryLabel(entry.kind, entry.category)}</span>
              {entry.kind === 'MARGIN' && (
                <span className="rounded-full bg-admin-green-50 px-2 py-0.5 text-xs text-admin-green-700">margin</span>
              )}
              {entry.approvalStatus === 'PENDING' && (
                <span className="rounded-full bg-warning-container px-2 py-0.5 font-mono text-[10px] font-semibold uppercase text-warning">
                  Pending
                </span>
              )}
              {entry.approvalStatus === 'REJECTED' && (
                <span className="rounded-full bg-error-container px-2 py-0.5 font-mono text-[10px] font-semibold uppercase text-danger-ink">
                  Rejected
                </span>
              )}
            </p>
            <p className="truncate text-xs text-admin-gray-500">
              {new Date(`${entry.entryDate}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}
              {entry.note ? ` · ${entry.note}` : ''}
              {entry.updatedAt !== entry.createdAt ? ' · edited' : ''}
            </p>
            {entry.approvalStatus === 'REJECTED' && entry.decisionNote && (
              <p className="mt-0.5 text-xs text-danger-ink">Rejected: {entry.decisionNote}</p>
            )}
          </div>
          <p className={`text-sm font-semibold tabular-nums ${entry.kind === 'MARGIN' ? 'text-admin-green-700' : 'text-admin-gray-900'}`}>
            {entry.kind === 'MARGIN' ? '+' : '−'}
            {formatPaise(entry.amountPaise)}
          </p>
          {entry.hasReceipt && onViewReceipt && (
            <button
              type="button"
              disabled={viewingReceiptId === entry.id}
              onClick={() => onViewReceipt(entry)}
              className="min-h-[44px] rounded-lg border border-admin-green-700/40 px-2.5 text-xs font-semibold text-admin-green-800 disabled:opacity-50"
            >
              {viewingReceiptId === entry.id ? 'Opening…' : 'View receipt'}
            </button>
          )}
          {canModify(entry) && (
          <>
          <button
            type="button"
            onClick={() => onEdit(entry)}
            className="min-h-[44px] min-w-[44px] rounded-lg text-sm font-semibold text-admin-green-700"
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
          </>
          )}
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
  const [viewingReceiptId, setViewingReceiptId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const viewReceipt = async (entry: AdminFinanceEntry) => {
    // Open the tab during the tap or phones block it. With 'noopener' window.open returns null,
    // so cut the link back to this page by hand before navigating.
    const tab = window.open('', '_blank');
    if (tab) tab.opener = null;
    setViewingReceiptId(entry.id);
    setError(null);
    try {
      const token = await requireToken(getToken);
      const { viewUrl } = await fetchFinanceEntryReceiptUrl(token, entry.id);
      if (tab) tab.location.href = viewUrl;
      else setError('Allow pop-ups for this site to view the receipt.');
    } catch (err) {
      tab?.close();
      setError(errorMessage(err, 'Unable to open receipt.'));
    } finally {
      setViewingReceiptId(null);
    }
  };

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
          ...(draft.receiptObjectKey ? { receiptObjectKey: draft.receiptObjectKey } : {}),
          ...('paidByAdminId' in draft ? { paidByAdminId: draft.paidByAdminId } : {}),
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

  return { editing, setEditing, isSaving, busyId, viewingReceiptId, error, save, remove, viewReceipt };
}

/** Bottom sheet (full screen on phones) with one batch's P&L and itemized ledger. */
export function AdminBatchLedgerDrawer({
  getToken,
  batchId,
  title,
  onClose,
  onChanged,
  canManageMargins = true,
  canEditLedger = true,
}: {
  getToken: GetToken;
  batchId: string;
  title: string;
  onClose: () => void;
  onChanged?: () => void;
  /** Operations managers log batch expenses only; margins are finance work. */
  canManageMargins?: boolean;
  /** False when `can_manage_expenses` is revoked: the ledger is read-only. */
  canEditLedger?: boolean;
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
        className="flex max-h-[100dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-3xl bg-white sm:max-h-[90vh] sm:rounded-3xl"
      >
        <header className="flex items-center gap-3 border-b border-admin-gray-200/40 bg-white px-4 py-3">
          <div className="min-w-0 flex-1">
            <p className="text-xs font-semibold uppercase tracking-wide text-admin-green-800">Profit & Expenses</p>
            <h3 className="truncate font-display text-lg font-semibold text-admin-gray-900">{title}</h3>
          </div>
          <button type="button" onClick={onClose} className="min-h-[44px] min-w-[44px] rounded-full text-2xl text-admin-gray-900" aria-label="Close">
            ×
          </button>
        </header>
        <div className="flex-1 space-y-4 overflow-y-auto p-4">
          {loadError && <p role="alert" className="text-sm text-red-700">{loadError}</p>}
          {!data && !loadError && <p className="text-sm text-admin-gray-500">Loading ledger…</p>}
          {pnl && (
            <dl className="grid grid-cols-2 gap-2 text-sm" data-testid="batch-pnl">
              <div className="rounded-xl bg-white p-3">
                <dt className="text-xs text-admin-gray-500">Collected − refunds</dt>
                <dd className="font-semibold tabular-nums">{formatPaise(pnl.collectedPaise - pnl.refundedPaise)}</dd>
              </div>
              <div className="rounded-xl bg-white p-3">
                <dt className="text-xs text-admin-gray-500">Ancillary margin</dt>
                <dd className="font-semibold tabular-nums text-admin-green-700">+{formatPaise(pnl.marginPaise)}</dd>
              </div>
              <div className="rounded-xl bg-white p-3">
                <dt className="text-xs text-admin-gray-500">Expenses</dt>
                <dd className="font-semibold tabular-nums">−{formatPaise(pnl.expensePaise)}</dd>
                {(pnl.pendingExpensesPaise ?? 0) > 0 && (
                  <dd className="mt-0.5 text-[11px] font-medium text-warning tabular-nums">
                    Pending, not counted: {formatPaise(pnl.pendingExpensesPaise ?? 0)}
                  </dd>
                )}
              </div>
              <div className={`rounded-xl p-3 ${pnl.netProfitPaise < 0 ? 'bg-red-50 text-red-900' : 'bg-gradient-to-br from-admin-green-800 to-admin-green-950 text-white'}`}>
                <dt className="text-xs opacity-80">Net batch profit</dt>
                <dd className="font-display text-lg font-semibold tabular-nums">{formatPaise(pnl.netProfitPaise)}</dd>
              </div>
              {(
                [
                  ['Payments moved with seats', pnl.movedPaise],
                  ['Travel credit used here (not in profit)', pnl.creditUsedPaise],
                  ['Travel credit given (not in profit)', pnl.creditGivenPaise],
                ] as const
              ).map(
                ([label, paise]) =>
                  Boolean(paise) && (
                    <div
                      key={label}
                      className="col-span-2 flex items-center justify-between gap-3 rounded-xl border border-admin-gray-200 bg-white p-3"
                    >
                      <dt className="text-xs text-admin-gray-600">{label}</dt>
                      <dd className="font-semibold tabular-nums">{formatPaise(paise ?? 0)}</dd>
                    </div>
                  ),
              )}
              {(pnl.taxCollectedPaise ?? 0) !== 0 && (
                <div className="col-span-2 flex items-center justify-between rounded-xl border border-admin-gray-200 bg-white p-3">
                  <dt className="text-xs text-admin-gray-600">GST collected</dt>
                  <dd className="font-mono font-semibold tabular-nums text-admin-gray-900">
                    {formatPaise(pnl.taxCollectedPaise ?? 0)}
                  </dd>
                </div>
              )}
            </dl>
          )}
          {canEditLedger && (
          <section className="rounded-2xl border border-admin-gray-200/40 bg-white p-4">
            <AdminFinanceEntryForm
              kinds={canManageMargins ? ['EXPENSE', 'MARGIN'] : ['EXPENSE']}
              editing={ledger.editing}
              isSaving={ledger.isSaving}
              onSubmit={(draft) => ledger.save(draft, batchId)}
              onCancelEdit={() => ledger.setEditing(null)}
              getToken={getToken}
            />
            {ledger.error && <p role="alert" className="mt-2 text-sm text-red-700">{ledger.error}</p>}
          </section>
          )}
          {data && (
            <EntryList
              entries={data.entries}
              onEdit={ledger.setEditing}
              onDelete={(e) => void ledger.remove(e)}
              busyId={ledger.busyId}
              canModify={(entry) => canEditLedger && (canManageMargins || entry.kind === 'EXPENSE')}
              onViewReceipt={(e) => void ledger.viewReceipt(e)}
              viewingReceiptId={ledger.viewingReceiptId}
            />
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
export function AdminFinancePnlPanel({
  getToken,
  mode = 'full',
  canManageOverheads = true,
  canManageExpenses = true,
  onOpenPayroll,
  refreshKey = 0,
}: AdminFinancePnlPanelProps) {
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
  }, [load, refreshKey]);

  const overheadLedger = useLedgerActions(getToken, () => load());

  const total = pnl ? pnl.overheads.reduce((sum, entry) => sum + entry.amountPaise, 0) : 0;

  return (
    <section
      className={
        mode === 'full'
          ? 'space-y-5'
          : 'space-y-5 rounded-3xl border border-admin-gray-200 bg-admin-gray-100 p-4 sm:p-6'
      }
      aria-labelledby="pnl-heading"
    >
      <div className="flex flex-wrap items-center gap-3">
        <div className="mr-auto">
          <h2
            id="pnl-heading"
            className={`font-display font-semibold text-admin-gray-900 ${mode === 'full' ? 'text-[22px] leading-7' : 'text-xl'}`}
          >
            {mode === 'full' ? 'Financial Command & Profit & Loss' : 'Profit & Loss'}
          </h2>
          <p className="text-sm text-admin-gray-600">
            {mode === 'full'
              ? 'Track batch revenue, field expenses, overheads, and net margin in real time.'
              : `Money in, money out, and what is left for ${monthLabel(month)}.`}
          </p>
        </div>
        <div className="flex items-center rounded-full border border-admin-gray-200 bg-white p-1 shadow-sm">
          <button
            type="button"
            onClick={() => setMonth((m) => shiftMonth(m, -1))}
            className="min-h-[44px] min-w-[44px] md:min-h-[40px] md:min-w-[40px] rounded-full text-lg text-admin-gray-600 hover:bg-admin-gray-100"
            aria-label="Previous month"
          >
            ‹
          </button>
          <input
            type="month"
            aria-label="Month"
            value={month}
            onChange={(e) => e.target.value && setMonth(e.target.value)}
            className="studio-raw min-h-[44px] md:min-h-[40px] rounded-full border-0 bg-transparent px-2 font-mono text-sm font-medium text-admin-gray-800 focus:outline-none focus:ring-2 focus:ring-admin-green-500/40"
          />
          <button
            type="button"
            onClick={() => setMonth((m) => shiftMonth(m, 1))}
            className="min-h-[44px] min-w-[44px] md:min-h-[40px] md:min-w-[40px] rounded-full text-lg text-admin-gray-600 hover:bg-admin-gray-100"
            aria-label="Next month"
          >
            ›
          </button>
        </div>
      </div>

      {error && <p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm text-rose-800">{error}</p>}
      {isLoading && !pnl && <p className="text-sm text-admin-gray-500">Loading {monthLabel(month)}…</p>}
      {pnl && <MonthCards summary={pnl.summary} previous={pnl.previous} />}
      {pnl && pnl.summary.hasActivity && <MoneySplitBar summary={pnl.summary} />}
      {pnl && !pnl.summary.hasActivity && (
        <p className="text-sm text-admin-gray-500">No payments, refunds or ledger entries in {monthLabel(month)} yet.</p>
      )}

      {mode === 'full' && pnl && (
        <>
          <QuickExpenseLogger getToken={getToken} batches={pnl.batches} onLogged={() => load()} />
          <div>
            <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
              <h3 className="font-display text-lg font-semibold text-admin-gray-900">Batches departing {monthLabel(month)}</h3>
              {pnl.batches.length > 0 && (
                <p className="text-xs text-admin-gray-500">Tap a batch to log its trip expenses.</p>
              )}
            </div>
            {pnl.batches.length === 0 ? (
              <p className="rounded-xl border border-dashed border-admin-gray-300 bg-white p-4 text-sm text-admin-gray-500">
                No batches depart this month.
              </p>
            ) : (
              <ul className="grid gap-2 md:grid-cols-2">
                {pnl.batches.map((row) => {
                  const fill = row.totalSeats > 0 ? Math.min(row.bookedSeats / row.totalSeats, 1) : 0;
                  const net = row.netProfitPaise;
                  return (
                    <li key={row.batchId}>
                      <button
                        type="button"
                        onClick={() => setOpenBatch(row)}
                        className="group flex min-h-[72px] w-full items-center gap-3 rounded-2xl border border-admin-gray-200 bg-white p-3 text-left transition hover:border-admin-green-300 hover:shadow-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-admin-green-600"
                      >
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-semibold text-admin-gray-900">{row.tripTitle}</span>
                          <span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 font-mono text-[11px] text-admin-gray-500">
                            <span>{row.batchCode}</span>
                            <span aria-hidden>·</span>
                            <span className="tabular-nums">
                              {row.bookedSeats}/{row.totalSeats} seats
                            </span>
                            {row.expensePaise === 0 ? (
                              <span className="rounded-full bg-amber-100 px-2 py-0.5 font-semibold text-amber-800">
                                No expenses logged
                              </span>
                            ) : (
                              <span className="tabular-nums text-amber-800">exp {formatPaise(row.expensePaise)}</span>
                            )}
                            {(row.pendingExpensesPaise ?? 0) > 0 && (
                              <span className="tabular-nums font-medium text-warning">
                                Pending, not counted: {formatPaise(row.pendingExpensesPaise ?? 0)}
                              </span>
                            )}
                            {(row.taxCollectedPaise ?? 0) !== 0 && (
                              <span className="tabular-nums font-medium text-admin-gray-700">
                                GST collected {formatPaise(row.taxCollectedPaise ?? 0)}
                              </span>
                            )}
                          </span>
                          <span className="mt-2 block h-1.5 w-full overflow-hidden rounded-full bg-admin-gray-100" aria-hidden>
                            <span className="block h-full rounded-full bg-admin-green-500" style={{ width: `${fill * 100}%` }} />
                          </span>
                        </span>
                        <span className="text-right">
                          <span
                            className={`block text-sm font-semibold tabular-nums ${
                              net < 0 ? 'text-rose-700' : net === 0 ? 'text-admin-gray-400' : 'text-admin-green-700'
                            }`}
                          >
                            {formatPaise(net)}
                          </span>
                          <span className="block text-[11px] text-admin-gray-400">net</span>
                        </span>
                        <span aria-hidden className="text-admin-gray-400 transition group-hover:translate-x-0.5 group-hover:text-admin-green-700">
                          ›
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          <div>
            <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
              <h3 className="font-display text-lg font-semibold text-admin-gray-900">Monthly overheads</h3>
              {onOpenPayroll && (
                <button
                  type="button"
                  onClick={onOpenPayroll}
                  className="inline-flex min-h-[44px] items-center rounded-xl border border-champagne bg-admin-gold-50 px-3 text-sm font-semibold text-admin-gold-800"
                >
                  Run payroll
                </button>
              )}
              <p className="text-xs text-admin-gray-500">
                Total this month <span className="font-semibold tabular-nums text-admin-gray-900">{formatPaise(total)}</span>
              </p>
            </div>
            <div
              className={
                canManageOverheads ? 'grid gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]' : 'grid gap-3'
              }
            >
              {canManageOverheads && (
              <div className="rounded-2xl border border-admin-gray-200 bg-white p-4">
                <AdminFinanceEntryForm
                  kinds={['OVERHEAD']}
                  editing={overheadLedger.editing}
                  isSaving={overheadLedger.isSaving}
                  onSubmit={(draft) => overheadLedger.save(draft, null)}
                  onCancelEdit={() => overheadLedger.setEditing(null)}
                  getToken={getToken}
                  allowReceipt={false}
                />
                {overheadLedger.error && (
                  <p role="alert" className="mt-2 rounded-lg bg-rose-50 p-2 text-sm text-rose-800">
                    {overheadLedger.error}
                  </p>
                )}
              </div>
              )}
              <EntryList
                entries={pnl.overheads}
                onEdit={overheadLedger.setEditing}
                onDelete={(e) => void overheadLedger.remove(e)}
                busyId={overheadLedger.busyId}
                canModify={() => canManageOverheads}
              />
            </div>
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
          canManageMargins={canManageOverheads}
          canEditLedger={canManageExpenses}
        />
      )}
    </section>
  );
}
