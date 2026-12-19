import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { errorText, SESSION_EXPIRED, useAdminResource } from '../../../hooks/useAdminResource';
import { fetchCostPlan, saveCostPlan } from '../../../services/insightsApi';
import type { CostBasis, CostEstimateLine } from '../../../types/insights';
import { categoryLabel, FINANCE_CATEGORY_LABELS, formatPaise } from '../../../utils/financeLedger';
import { describeBreakEven } from '../../../utils/insightText';
import {
  Alert,
  Done,
  Empty,
  Figure,
  INSIGHT_BTN,
  INSIGHT_INPUT,
  INSIGHT_LABEL,
  INSIGHT_PRIMARY,
} from './InsightParts';

const BASIS: Array<[CostBasis, string]> = [
  ['FIXED', 'Fixed amount'],
  ['PER_TRAVELLER', 'Per traveller'],
  ['PER_VEHICLE', 'Per vehicle'],
];
const SCENARIO = { now: 'With today’s travellers', break_even: 'At break-even', full: 'When full' };

interface Row {
  category: string;
  basis: CostBasis;
  amount: string;
  seats: string;
  note: string;
  isComplete: boolean;
}

const toRow = (line: CostEstimateLine): Row => ({
  category: line.category,
  basis: line.basis,
  amount: String(line.amountInr),
  seats: line.seatsPerVehicle ? String(line.seatsPerVehicle) : '',
  note: line.note ?? '',
  isComplete: line.isComplete,
});

interface CostPlanPanelProps {
  batchId: string;
  getToken: () => Promise<string | null>;
  /** Reloads the plan when the departure's real money changes. */
  refreshKey?: unknown;
  onDirtyChange?: (dirty: boolean) => void;
}

/** Planned costs, forecast profit and break-even for one departure. */
export function CostPlanPanel({
  batchId,
  getToken,
  refreshKey,
  onDirtyChange,
}: CostPlanPanelProps) {
  const load = useCallback(
    (token: string, signal?: AbortSignal) => fetchCostPlan(token, batchId, signal),
    // A new refreshKey must fetch again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [batchId, refreshKey],
  );
  const { data, setData, error, isLoading } = useAdminResource(getToken, load);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => onDirtyChange?.(rows !== null), [rows, onDirtyChange]);

  const change = (index: number, patch: Partial<Row>) =>
    setRows((prev) => prev && prev.map((row, i) => (i === index ? { ...row, ...patch } : row)));

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (!rows || busy) return;
    setBusy(true);
    setSaveError(null);
    try {
      const token = await getToken();
      if (!token) throw new Error(SESSION_EXPIRED);
      setData(
        await saveCostPlan(
          token,
          batchId,
          rows.map((row) => ({
            category: row.category,
            basis: row.basis,
            amountInr: Number(row.amount),
            seatsPerVehicle: row.basis === 'PER_VEHICLE' ? Number(row.seats) : null,
            note: row.note.trim() || null,
            isComplete: row.isComplete,
          })),
        ),
      );
      setRows(null);
      setSaved(true);
    } catch (err) {
      setSaveError(errorText(err, 'Unable to save the cost plan.'));
    } finally {
      setBusy(false);
    }
  };

  const p = data?.projection;
  return (
    <section aria-label="Forecast and cost plan" className="studio-card flex flex-col gap-4">
      <div>
        <h3 className="font-semibold text-admin-gray-900">Forecast and cost plan</h3>
        <p className="text-sm text-admin-gray-600">
          Planned costs fill the gap until the real bills arrive. Nothing is counted twice.
        </p>
      </div>
      {error && <Alert>{error}</Alert>}
      {isLoading && !data && <p className="text-sm text-admin-gray-500">Loading the forecast…</p>}
      {saved && !rows && <Done>Cost plan saved.</Done>}
      {p && (
        <>
          <dl className="grid grid-cols-2 gap-3 text-sm lg:grid-cols-4">
            <Figure label="Expected income" value={formatPaise(p.projectedIncomePaise)} />
            <Figure label="Expected cost" value={formatPaise(p.projectedCostPaise)} />
            <Figure
              label="Forecast profit"
              value={formatPaise(p.projectedProfitPaise)}
              bad={p.projectedProfitPaise < 0}
            />
            <Figure label="Break-even" value={describeBreakEven(p)} />
          </dl>
          {p.missingCategories.length > 0 && (
            <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
              Not planned yet:{' '}
              {p.missingCategories.map((c) => categoryLabel('EXPENSE', c)).join(', ')}. Enter 0 for a
              cost that does not apply.
            </p>
          )}
          <ul className="flex flex-col gap-2 text-sm">
            {p.scenarios.map((s) => (
              <li
                key={s.key}
                className="flex flex-wrap justify-between gap-x-3 rounded-xl bg-admin-gray-50 px-3 py-2"
              >
                <span className="text-admin-gray-700">
                  {SCENARIO[s.key]} ({s.seats})
                </span>
                <span
                  className={`font-semibold tabular-nums ${s.profitPaise < 0 ? 'text-danger-ink' : 'text-admin-green-700'}`}
                >
                  {formatPaise(s.profitPaise)} {s.profitPaise < 0 ? 'loss' : 'profit'}
                </span>
              </li>
            ))}
          </ul>
          {p.categories.length > 0 && (
            <details>
              <summary className="cursor-pointer py-2 text-sm font-semibold text-admin-gray-800">
                How the cost is worked out
              </summary>
              <ul className="divide-y divide-admin-gray-100 text-sm">
                {p.categories.map((c) => (
                  <li key={c.category} className="py-2">
                    <p className="font-semibold text-admin-gray-900">
                      {categoryLabel('EXPENSE', c.category)}
                      {c.complete && ' (finished)'}
                    </p>
                    <p className="text-admin-gray-600 tabular-nums">
                      Planned {formatPaise(c.plannedPaise)}, paid {formatPaise(c.actualPaise)},
                      waiting {formatPaise(c.committedPaise)}, still expected{' '}
                      {formatPaise(c.stillExpectedPaise)}
                    </p>
                  </li>
                ))}
              </ul>
              <p className="mt-2 text-xs text-admin-gray-500">
                New seats are counted at {formatPaise(p.seatPriceInr * 100)}, the lowest price on
                sale.
                {p.creditUsedPaise > 0 &&
                  ` ${formatPaise(p.creditUsedPaise)} was paid with travel credit and is not new income.`}
              </p>
            </details>
          )}
        </>
      )}
      {data && !rows && (
        <button
          type="button"
          onClick={() => {
            setSaved(false);
            setRows(data.lines.map(toRow));
          }}
          className={`${INSIGHT_BTN} w-full sm:w-fit`}
        >
          {data.lines.length ? 'Edit cost plan' : 'Plan the costs'}
        </button>
      )}
      {rows && (
        <form
          onSubmit={(e) => void save(e)}
          aria-label="Cost plan"
          className="flex flex-col gap-3 border-t border-admin-gray-100 pt-4"
        >
          {rows.length === 0 && <Empty>Add the first cost, for example food per traveller.</Empty>}
          {rows.map((row, i) => (
            <div
              key={i}
              className="grid grid-cols-2 gap-3 rounded-2xl border border-admin-gray-200 bg-admin-gray-50 p-3 lg:grid-cols-4"
            >
              <label className="col-span-2 flex flex-col gap-1 lg:col-span-1">
                <span className={INSIGHT_LABEL}>Cost</span>
                <select
                  value={row.category}
                  onChange={(e) => change(i, { category: e.target.value })}
                  className={INSIGHT_INPUT}
                >
                  {Object.entries(FINANCE_CATEGORY_LABELS.EXPENSE).map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1">
                <span className={INSIGHT_LABEL}>Charged</span>
                <select
                  value={row.basis}
                  onChange={(e) => change(i, { basis: e.target.value as CostBasis })}
                  className={INSIGHT_INPUT}
                >
                  {BASIS.map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1">
                <span className={INSIGHT_LABEL}>Amount (₹)</span>
                <input
                  type="number"
                  inputMode="numeric"
                  required
                  min={0}
                  max={100_000_000}
                  value={row.amount}
                  onChange={(e) => change(i, { amount: e.target.value })}
                  className={INSIGHT_INPUT}
                />
              </label>
              {row.basis === 'PER_VEHICLE' && (
                <label className="flex flex-col gap-1">
                  <span className={INSIGHT_LABEL}>Seats per vehicle</span>
                  <input
                    type="number"
                    inputMode="numeric"
                    required
                    min={1}
                    max={100}
                    value={row.seats}
                    onChange={(e) => change(i, { seats: e.target.value })}
                    className={INSIGHT_INPUT}
                  />
                </label>
              )}
              <label className="col-span-2 flex flex-col gap-1 lg:col-span-2">
                <span className={INSIGHT_LABEL}>Note (optional)</span>
                <input
                  maxLength={200}
                  value={row.note}
                  onChange={(e) => change(i, { note: e.target.value })}
                  className={INSIGHT_INPUT}
                />
              </label>
              <label className="col-span-2 flex min-h-[44px] items-center gap-3 text-sm text-admin-gray-800 lg:col-span-1">
                <input
                  type="checkbox"
                  checked={row.isComplete}
                  onChange={(e) => change(i, { isComplete: e.target.checked })}
                  className="h-5 w-5 rounded border-admin-gray-300 text-admin-green-700"
                />
                All bills are in
              </label>
              <button
                type="button"
                aria-label={`Remove cost ${i + 1}`}
                onClick={() => setRows(rows.filter((_, n) => n !== i))}
                className={`${INSIGHT_BTN} col-span-2 lg:col-span-1`}
              >
                Remove
              </button>
            </div>
          ))}
          <button
            type="button"
            disabled={rows.length >= 40}
            onClick={() =>
              setRows([
                ...rows,
                {
                  category:
                    Object.keys(FINANCE_CATEGORY_LABELS.EXPENSE).find(
                      (c) => !rows.some((r) => r.category === c),
                    ) ?? 'OTHER',
                  basis: 'FIXED',
                  amount: '',
                  seats: '',
                  note: '',
                  isComplete: false,
                },
              ])
            }
            className={INSIGHT_BTN}
          >
            Add a cost
          </button>
          {saveError && <Alert>{saveError}</Alert>}
          <div className="flex flex-wrap gap-2">
            <button type="submit" disabled={busy} className={INSIGHT_PRIMARY}>
              {busy ? 'Saving…' : 'Save cost plan'}
            </button>
            <button type="button" onClick={() => setRows(null)} className={INSIGHT_BTN}>
              Discard
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
