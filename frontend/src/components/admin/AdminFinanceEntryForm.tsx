import { useEffect, useState, type FormEvent } from 'react';
import { fetchReimbursementStaff } from '../../services/staffOpsApi';
import type { AdminFinanceEntry, FinanceEntryKind } from '../../types/admin';
import type { ReimbursementStaffOption } from '../../types/staffOps';
import { FINANCE_CATEGORY_LABELS, todayIso } from '../../utils/financeLedger';
import { S3UploadField } from './S3UploadField';

function paiseToInput(paise: number): string {
  return paise % 100 === 0 ? String(paise / 100) : (paise / 100).toFixed(2);
}

const AMOUNT_RE = /^\d{1,8}(\.\d{1,2})?$/;

export interface FinanceEntryDraft {
  kind: FinanceEntryKind;
  category: string;
  amountInr: string;
  entryDate: string;
  note: string | null;
  receiptObjectKey?: string | null;
  paidByAdminId?: string | null;
}

interface AdminFinanceEntryFormProps {
  /** Kinds this form may log; more than one shows the Expense / Margin toggle. */
  kinds: FinanceEntryKind[];
  editing?: AdminFinanceEntry | null;
  isSaving: boolean;
  onSubmit: (draft: FinanceEntryDraft) => Promise<boolean>;
  onCancelEdit?: () => void;
  /** When provided, enables optional private expense receipt upload. */
  getToken?: () => Promise<string | null>;
  allowReceipt?: boolean;
}

const CHIP =
  'min-h-[44px] rounded-full border px-4 text-sm font-semibold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-admin-green-600';
const INPUT =
  'min-h-[44px] w-full rounded-xl border border-admin-gray-300 bg-white px-3 text-base text-admin-gray-900 placeholder:text-admin-gray-400 focus:border-admin-green-600 focus:outline-none focus:ring-2 focus:ring-admin-green-500/30';

/** Tap-chip ledger entry form: category chip, amount, date (defaults to today), optional note. */
export function AdminFinanceEntryForm({
  kinds,
  editing = null,
  isSaving,
  onSubmit,
  onCancelEdit,
  getToken,
  allowReceipt = true,
}: AdminFinanceEntryFormProps) {
  const [kind, setKind] = useState<FinanceEntryKind>(kinds[0]);
  const [category, setCategory] = useState<string>(
    Object.keys(FINANCE_CATEGORY_LABELS[kinds[0]])[0],
  );
  const [amount, setAmount] = useState('');
  const [entryDate, setEntryDate] = useState(todayIso);
  const [note, setNote] = useState('');
  const [receiptObjectKey, setReceiptObjectKey] = useState<string | null>(null);
  const [paidByAdminId, setPaidByAdminId] = useState<string>('');
  const [staffOptions, setStaffOptions] = useState<ReimbursementStaffOption[]>([]);
  const [staffFailed, setStaffFailed] = useState(false);
  const [staffAttempt, setStaffAttempt] = useState(0);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!getToken) return;
    const controller = new AbortController();
    setStaffFailed(false);
    void (async () => {
      try {
        const token = await getToken();
        if (controller.signal.aborted) return;
        if (!token) throw new Error('Session expired.');
        const rows = await fetchReimbursementStaff(token, controller.signal);
        if (!controller.signal.aborted) setStaffOptions(rows);
      } catch {
        if (!controller.signal.aborted) setStaffFailed(true);
      }
    })();
    return () => controller.abort();
  }, [getToken, staffAttempt]);

  useEffect(() => {
    if (!editing) return;
    setKind(editing.kind);
    setCategory(editing.category);
    setAmount(paiseToInput(editing.amountPaise));
    setEntryDate(editing.entryDate);
    setNote(editing.note ?? '');
    setReceiptObjectKey(null);
    setPaidByAdminId(editing.paidByAdminId ?? '');
    setError(null);
  }, [editing]);

  const switchKind = (next: FinanceEntryKind) => {
    setKind(next);
    setCategory(Object.keys(FINANCE_CATEGORY_LABELS[next])[0]);
  };

  const reset = () => {
    setAmount('');
    setNote('');
    setReceiptObjectKey(null);
    setPaidByAdminId('');
    setEntryDate(todayIso());
    setError(null);
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const cleaned = amount.replace(/[,\s₹]/g, '');
    if (!AMOUNT_RE.test(cleaned) || Number(cleaned) <= 0) {
      setError('Enter an amount in ₹, e.g. 2500 or 2500.50.');
      return;
    }
    setError(null);
    const payerChanged = paidByAdminId !== (editing?.paidByAdminId ?? '');
    const ok = await onSubmit({
      kind,
      category,
      amountInr: cleaned,
      entryDate,
      note: note.trim() || null,
      ...(receiptObjectKey ? { receiptObjectKey } : {}),
      ...(kind !== 'MARGIN' && payerChanged ? { paidByAdminId: paidByAdminId || null } : {}),
    });
    if (ok) reset();
  };

  /** The saved payer is someone this person cannot pick (another user, or suspended staff). */
  const paidByOther = Boolean(
    editing?.paidByAdminId && !staffOptions.some((person) => person.id === editing.paidByAdminId),
  );

  const kindLabel: Record<FinanceEntryKind, string> = {
    EXPENSE: 'Expense',
    MARGIN: 'Ancillary Margin',
    OVERHEAD: 'Overhead',
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-3" aria-label="Log finance entry">
      {kinds.length > 1 && !editing && (
        <div role="radiogroup" aria-label="Entry type" className="grid grid-cols-2 gap-2">
          {kinds.map((k) => (
            <button
              key={k}
              type="button"
              role="radio"
              aria-checked={kind === k}
              onClick={() => switchKind(k)}
              className={`${CHIP} ${
                kind === k
                  ? 'border-admin-gray-900 bg-admin-gray-900 text-white'
                  : 'border-admin-gray-200 bg-white text-admin-gray-700'
              }`}
            >
              {kindLabel[k]}
            </button>
          ))}
        </div>
      )}

      <div role="radiogroup" aria-label="Category" className="flex flex-wrap gap-2">
        {Object.entries(FINANCE_CATEGORY_LABELS[kind]).map(([value, label]) => (
          <button
            key={value}
            type="button"
            role="radio"
            aria-checked={category === value}
            onClick={() => setCategory(value)}
            className={`${CHIP} ${
              category === value
                ? 'border-admin-green-700 bg-admin-green-800 text-white'
                : 'border-admin-gray-200/50 bg-admin-gray-50 text-admin-gray-900'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-2 gap-2">
        <label className="block text-xs font-semibold text-admin-gray-600">
          Amount (₹)
          <input
            className={`${INPUT} mt-1 tabular-nums`}
            inputMode="decimal"
            autoComplete="off"
            placeholder="0"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            aria-invalid={Boolean(error)}
            required
          />
        </label>
        <label className="block text-xs font-semibold text-admin-gray-600">
          Date
          <input
            type="date"
            className={`${INPUT} mt-1`}
            value={entryDate}
            onChange={(e) => setEntryDate(e.target.value || todayIso())}
            required
          />
        </label>
      </div>
      <label className="block text-xs font-semibold text-admin-gray-600">
        Note (optional)
        <input
          className={`${INPUT} mt-1`}
          maxLength={300}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="Bill no., vendor…"
        />
      </label>
      {getToken && allowReceipt && kind !== 'MARGIN' && (
        <S3UploadField
          category="expense_receipt"
          label={receiptObjectKey || editing?.hasReceipt ? 'Receipt attached (replace)' : 'Attach receipt (optional)'}
          accept="image/jpeg,image/png,image/webp,application/pdf"
          getToken={getToken}
          onUploaded={(res) => setReceiptObjectKey(res.objectKey)}
        />
      )}
      {getToken && kind !== 'MARGIN' && !editing?.reimbursedAt && (staffFailed || staffOptions.length > 0) && (
        <div className="space-y-2 rounded-xl border border-admin-gray-200 bg-admin-gray-50 p-3">
          {staffFailed ? (
            <div role="alert" className="flex items-center justify-between gap-2 text-xs text-danger-ink">
              <span>Staff list did not load, so you cannot mark who paid right now.</span>
              <button
                type="button"
                onClick={() => setStaffAttempt((n) => n + 1)}
                className="min-h-[44px] rounded-lg border border-danger-ink/30 bg-white px-3 font-semibold"
              >
                Retry
              </button>
            </div>
          ) : paidByOther && staffOptions.length === 1 ? (
            <p className="text-sm text-admin-gray-700">
              Paid personally by {editing?.paidByName ?? 'another staff member'}. Only finance can change this.
            </p>
          ) : staffOptions.length > 1 ? (
            <label className="flex flex-col gap-1 text-xs font-semibold text-admin-gray-700">
              Paid personally by (for reimbursement)
              <select
                value={paidByAdminId}
                onChange={(e) => setPaidByAdminId(e.target.value)}
                className="min-h-[44px] w-full rounded-xl border border-admin-gray-200 bg-white px-3 text-base text-admin-gray-900"
              >
                <option value="">Company / vendor</option>
                {paidByOther && editing?.paidByAdminId && (
                  <option value={editing.paidByAdminId}>{editing.paidByName ?? 'Former staff member'}</option>
                )}
                {staffOptions.map((person) => (
                  <option key={person.id} value={person.id}>
                    {person.fullName}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <label className="studio-raw flex min-h-[44px] cursor-pointer items-center gap-2 text-sm font-medium text-admin-gray-800">
              <input
                type="checkbox"
                checked={Boolean(paidByAdminId)}
                onChange={(e) => setPaidByAdminId(e.target.checked ? staffOptions[0].id : '')}
                className="h-5 w-5 rounded border-admin-gray-300 text-admin-green-700 focus:ring-admin-green-600"
              />
              <span>I paid this myself</span>
            </label>
          )}
        </div>
      )}
      {error && (
        <p role="alert" className="text-sm font-medium text-red-700">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <button
          type="submit"
          disabled={isSaving}
          className="min-h-[48px] flex-1 rounded-xl bg-admin-green-700 px-4 text-base font-semibold text-white shadow-sm transition hover:bg-admin-green-800 disabled:opacity-60"
        >
          {isSaving ? 'Saving…' : editing ? 'Update entry' : `Add ${kindLabel[kind]}`}
        </button>
        {editing && onCancelEdit && (
          <button
            type="button"
            onClick={() => {
              reset();
              onCancelEdit();
            }}
            className="min-h-[48px] rounded-xl border border-admin-gray-300 px-4 text-base font-semibold text-admin-gray-700"
          >
            Cancel
          </button>
        )}
      </div>
    </form>
  );
}
