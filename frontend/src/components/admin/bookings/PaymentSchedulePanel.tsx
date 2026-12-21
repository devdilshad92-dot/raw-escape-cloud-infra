import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { ApiError } from '../../../services/apiError';
import {
  getPaymentSchedule,
  savePaymentSchedule,
  type PaymentMilestone,
  type PaymentSchedule,
} from '../../../services/paymentScheduleApi';
import { formatIsoDate } from '../../../utils/batchLifecycle';
import { formatInr } from '../../../utils/tripPackages';

const INPUT =
  'min-h-[44px] w-full rounded-xl border border-admin-gray-300 bg-white px-3 text-base text-admin-gray-900';
const BTN =
  'min-h-[44px] rounded-xl border border-admin-gray-300 bg-white px-3 text-sm font-semibold text-admin-gray-900 disabled:opacity-50';
const BTN_PRIMARY =
  'min-h-[44px] rounded-xl bg-admin-green-700 px-4 text-sm font-semibold text-white disabled:opacity-50';
const MAX_ROWS = 6;

interface DraftRow {
  key: number;
  label: string;
  dueOn: string;
  amount: string;
}

interface PaymentSchedulePanelProps {
  bookingId: string;
  getToken: () => Promise<string | null>;
  /** Changes when the booking's money changes, so the figures are fetched again. */
  refreshKey?: string;
  canEdit: boolean;
}

const STATUS_LABEL: Record<NonNullable<PaymentMilestone['paymentStatus']>, string> = {
  PAID: 'Paid',
  PARTIAL: 'Part paid',
  UNPAID: 'Unpaid',
};

function chip(text: string, tone: 'green' | 'amber' | 'red' | 'gray') {
  const tones = {
    green: 'bg-admin-green-50 text-admin-green-800',
    amber: 'bg-amber-50 text-amber-900',
    red: 'bg-rose-50 text-rose-800',
    gray: 'bg-admin-gray-100 text-admin-gray-700',
  };
  return (
    <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${tones[tone]}`}>{text}</span>
  );
}

/**
 * The agreed instalments for a group booking. Payments are recorded as usual; this panel
 * shows how far they cover each instalment and which ones are late.
 */
export function PaymentSchedulePanel({
  bookingId,
  getToken,
  refreshKey,
  canEdit,
}: PaymentSchedulePanelProps) {
  const [schedule, setSchedule] = useState<PaymentSchedule | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [rows, setRows] = useState<DraftRow[]>([]);
  const [baseRevision, setBaseRevision] = useState(0);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [stale, setStale] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const inFlight = useRef(false);
  const nextKey = useRef(1);

  const load = useCallback(
    async (signal?: AbortSignal) => {
      try {
        const token = await getToken();
        if (!token) return;
        const data = await getPaymentSchedule(token, bookingId, signal);
        if (signal?.aborted) return;
        setSchedule(data);
        setLoadError(null);
      } catch (err) {
        if (!signal?.aborted) {
          setLoadError(err instanceof Error ? err.message : 'Could not load the payment schedule.');
        }
      }
    },
    [bookingId, getToken],
  );

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load, refreshKey]);

  const toDraft = (items: PaymentMilestone[]): DraftRow[] =>
    items.map((m) => ({
      key: nextKey.current++,
      label: m.label,
      dueOn: m.dueOn ?? '',
      amount: String(m.amountInr),
    }));

  const startEditing = (from: PaymentMilestone[]) => {
    if (!schedule) return;
    setRows(from.length ? toDraft(from) : [{ key: nextKey.current++, label: 'Deposit', dueOn: '', amount: '' }]);
    setBaseRevision(schedule.revision);
    setReason('');
    setError(null);
    setStale(false);
    setNotice(null);
    setEditing(true);
  };

  const updateRow = (key: number, patch: Partial<DraftRow>) =>
    setRows((prev) => prev.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  const amounts = rows.map((r) => Number.parseInt(r.amount, 10));
  const scheduled = amounts.reduce((sum, n) => sum + (Number.isFinite(n) ? n : 0), 0);
  const total = schedule?.totalInr ?? 0;
  const datesSet = rows.every((r) => r.dueOn);
  const datesOrdered = rows.every((r, i) => i === 0 || !r.dueOn || !rows[i - 1].dueOn || rows[i - 1].dueOn <= r.dueOn);
  const amountsValid = amounts.every((n) => Number.isFinite(n) && n > 0);
  const labelsSet = rows.every((r) => r.label.trim());
  const canSave =
    rows.length > 0 &&
    scheduled === total &&
    datesSet &&
    datesOrdered &&
    amountsValid &&
    labelsSet &&
    reason.trim().length >= 3;

  const submit = async (milestones: DraftRow[]) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setSaving(true);
    setError(null);
    setStale(false);
    setNotice(null);
    try {
      const token = await getToken();
      if (!token) throw new Error('Your session has ended. Sign in again.');
      const saved = await savePaymentSchedule(token, bookingId, {
        milestones: milestones.map((r) => ({
          label: r.label.trim(),
          dueOn: r.dueOn,
          amountInr: Number.parseInt(r.amount, 10),
        })),
        expectedRevision: baseRevision,
        reason: reason.trim(),
      });
      setSchedule(saved);
      setEditing(false);
      setNotice(milestones.length ? 'Payment schedule saved.' : 'Payment schedule removed.');
    } catch (err) {
      if (err instanceof ApiError && err.status === 409 && err.code === 'payment_schedule_stale') {
        setStale(true);
      }
      setError(err instanceof Error ? err.message : 'Could not save the payment schedule.');
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (canSave) void submit(rows);
  };

  const reloadLatest = async () => {
    await load();
    setEditing(false);
    setStale(false);
    setError(null);
  };

  if (loadError && !schedule) {
    return (
      <section className="studio-card">
        <p role="alert" className="text-sm text-rose-800">
          {loadError}
        </p>
      </section>
    );
  }
  if (!schedule) {
    return (
      <section className="studio-card">
        <p role="status" className="text-sm text-admin-gray-600">
          Loading payment schedule…
        </p>
      </section>
    );
  }

  return (
    <section aria-labelledby="schedule-heading" className="studio-card space-y-3">
      <div>
        <h3 id="schedule-heading" className="text-sm font-semibold text-admin-gray-900">
          Payment schedule
        </h3>
        <p className="text-xs text-admin-gray-600">
          Agreed instalments. Record payments as usual; they count towards the earliest
          instalment first.
        </p>
      </div>

      <dl className="grid grid-cols-3 gap-2 text-center">
        <div>
          <dt className="text-xs text-admin-gray-600">Total</dt>
          <dd className="text-sm font-semibold tabular-nums">{formatInr(schedule.totalInr)}</dd>
        </div>
        <div>
          <dt className="text-xs text-admin-gray-600">Paid so far</dt>
          <dd className="text-sm font-semibold tabular-nums">{formatInr(schedule.coveredInr)}</dd>
        </div>
        <div>
          <dt className="text-xs text-admin-gray-600">Balance</dt>
          <dd className="text-sm font-semibold tabular-nums">{formatInr(schedule.balanceDueInr)}</dd>
        </div>
      </dl>

      {schedule.state === 'NEEDS_REVIEW' && (
        <div role="alert" className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
          <p className="font-semibold">This schedule needs a review.</p>
          <ul className="list-disc pl-5">
            {schedule.reviewReasons.map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
          <p>Until it is fixed, use the booking balance above.</p>
        </div>
      )}
      {schedule.state === 'NOT_ELIGIBLE' && (
        <p className="text-sm text-admin-gray-700">
          This booking is no longer confirmed, so its schedule is not tracked.
        </p>
      )}

      {!editing && schedule.milestones.length > 0 && (
        <ol aria-label="Instalments" className="space-y-2">
          {schedule.milestones.map((m) => (
            <li key={m.id ?? m.sequence} className="rounded-xl border border-admin-gray-200 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm font-medium text-admin-gray-900">{m.label}</span>
                <span className="text-sm font-semibold tabular-nums">{formatInr(m.amountInr)}</span>
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-admin-gray-600">
                <span>Due {m.dueOn ? formatIsoDate(m.dueOn) : '—'}</span>
                {schedule.state === 'OK' &&
                  m.paymentStatus &&
                  chip(
                    STATUS_LABEL[m.paymentStatus],
                    m.paymentStatus === 'PAID' ? 'green' : m.paymentStatus === 'PARTIAL' ? 'amber' : 'gray',
                  )}
                {schedule.state === 'OK' && m.isOverdue && chip('Overdue', 'red')}
                {schedule.state === 'OK' && m.dueToday && chip('Due today', 'amber')}
                {m.afterDeparture && chip('After departure', 'gray')}
                {schedule.state === 'OK' && m.paymentStatus === 'PARTIAL' && (
                  <span className="tabular-nums">{formatInr(m.remainingInr ?? 0)} left</span>
                )}
              </div>
            </li>
          ))}
        </ol>
      )}

      {!editing && schedule.state === 'NONE' && (
        <p className="text-sm text-admin-gray-600">No payment schedule for this booking.</p>
      )}

      {!editing && canEdit && schedule.state !== 'NOT_ELIGIBLE' && (
        <div className="flex flex-wrap gap-2">
          {schedule.milestones.length > 0 ? (
            <button type="button" className={BTN} onClick={() => startEditing(schedule.milestones)}>
              Change schedule
            </button>
          ) : (
            <>
              {schedule.quotationSuggestion.length > 0 && (
                <button
                  type="button"
                  className={BTN}
                  onClick={() => startEditing(schedule.quotationSuggestion)}
                >
                  Start from the quotation terms
                </button>
              )}
              <button type="button" className={BTN} onClick={() => startEditing([])}>
                Add a payment schedule
              </button>
            </>
          )}
        </div>
      )}

      {editing && (
        <form onSubmit={onSubmit} className="space-y-3">
          {rows.map((r, index) => (
            <fieldset key={r.key} className="space-y-2 rounded-xl border border-admin-gray-200 p-3">
              <legend className="px-1 text-xs font-semibold text-admin-gray-700">
                Instalment {index + 1}
              </legend>
              <label className="block space-y-1">
                <span className="text-xs font-medium text-admin-gray-700">Name</span>
                <input
                  value={r.label}
                  maxLength={80}
                  onChange={(e) => updateRow(r.key, { label: e.target.value })}
                  className={INPUT}
                  aria-label={`Instalment ${index + 1} name`}
                />
              </label>
              <div className="grid grid-cols-2 gap-2">
                <label className="block space-y-1">
                  <span className="text-xs font-medium text-admin-gray-700">Due on</span>
                  <input
                    type="date"
                    value={r.dueOn}
                    onChange={(e) => updateRow(r.key, { dueOn: e.target.value })}
                    className={INPUT}
                    aria-label={`Instalment ${index + 1} due date`}
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs font-medium text-admin-gray-700">Amount (₹)</span>
                  <input
                    inputMode="numeric"
                    value={r.amount}
                    onChange={(e) => updateRow(r.key, { amount: e.target.value.replace(/\D/g, '') })}
                    className={`${INPUT} tabular-nums`}
                    aria-label={`Instalment ${index + 1} amount`}
                  />
                </label>
              </div>
              {rows.length > 1 && (
                <button
                  type="button"
                  className="min-h-[44px] text-xs font-semibold text-admin-gray-700 underline"
                  onClick={() => setRows((prev) => prev.filter((x) => x.key !== r.key))}
                >
                  Remove instalment {index + 1}
                </button>
              )}
            </fieldset>
          ))}
          {rows.length < MAX_ROWS && (
            <button
              type="button"
              className={BTN}
              onClick={() =>
                setRows((prev) => [
                  ...prev,
                  {
                    key: nextKey.current++,
                    label: `Instalment ${prev.length + 1}`,
                    dueOn: '',
                    amount: String(Math.max(0, total - scheduled) || ''),
                  },
                ])
              }
            >
              Add an instalment
            </button>
          )}
          <p
            role="status"
            className={`text-sm tabular-nums ${scheduled === total ? 'text-admin-green-800' : 'text-amber-900'}`}
          >
            Scheduled {formatInr(scheduled)} of {formatInr(total)}
            {scheduled !== total &&
              ` — ${formatInr(Math.abs(total - scheduled))} ${scheduled < total ? 'still to place' : 'too much'}`}
          </p>
          {!datesSet && <p className="text-xs text-amber-900">Give every instalment a due date.</p>}
          {!datesOrdered && (
            <p className="text-xs text-amber-900">List the instalments in due-date order.</p>
          )}
          <label className="block space-y-1">
            <span className="text-xs font-medium text-admin-gray-700">Reason for this change</span>
            <input
              value={reason}
              maxLength={200}
              onChange={(e) => setReason(e.target.value)}
              className={INPUT}
              placeholder="For example: agreed with the college on WhatsApp"
            />
          </label>
          {error && (
            <div role="alert" className="space-y-2 text-sm text-rose-800">
              <p>{error}</p>
              {stale && (
                <button type="button" className={BTN} onClick={() => void reloadLatest()}>
                  Reload latest
                </button>
              )}
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            <button type="submit" className={BTN_PRIMARY} disabled={!canSave || saving}>
              {saving ? 'Saving…' : 'Save schedule'}
            </button>
            {schedule.milestones.length > 0 && (
              <button
                type="button"
                className={BTN}
                disabled={saving || reason.trim().length < 3}
                onClick={() => void submit([])}
              >
                Remove schedule
              </button>
            )}
            <button type="button" className={BTN} onClick={() => setEditing(false)}>
              Cancel
            </button>
          </div>
        </form>
      )}

      {notice && (
        <p role="status" className="text-sm font-medium text-admin-green-800">
          {notice}
        </p>
      )}
    </section>
  );
}
