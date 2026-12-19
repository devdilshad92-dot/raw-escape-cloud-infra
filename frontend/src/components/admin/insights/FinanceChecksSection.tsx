import { useState } from 'react';
import { useAdminResource } from '../../../hooks/useAdminResource';
import { fetchCashFlow, fetchFinanceReview } from '../../../services/insightsApi';
import type { CashFlowLine, ReviewItem } from '../../../types/insights';
import { formatIsoDate } from '../../../utils/batchLifecycle';
import { formatPaise } from '../../../utils/financeLedger';
import { Alert, Empty, Figure, INSIGHT_BTN, InsightSection } from './InsightParts';

interface FinanceChecksSectionProps {
  getToken: () => Promise<string | null>;
  onOpen: (tab: string, batchId: string | null) => void;
}

const FIRST = 12;

function Lines({ rows }: { rows: CashFlowLine[] }) {
  return (
    <ul className="divide-y divide-admin-gray-100 rounded-2xl border border-admin-gray-200 bg-white px-4">
      {rows.map((line, i) => (
        <li
          key={`${line.kind}-${line.label}-${i}`}
          className="flex items-start justify-between gap-3 py-2.5 text-sm"
        >
          <span className="min-w-0 break-words text-admin-gray-800">
            {line.label}
            {line.onDate && (
              <span className="block font-mono text-xs text-admin-gray-500">
                {formatIsoDate(line.onDate)}
              </span>
            )}
          </span>
          <span
            className={`shrink-0 font-semibold tabular-nums ${line.amountPaise < 0 ? 'text-danger-ink' : 'text-admin-green-700'}`}
          >
            {formatPaise(line.amountPaise, true)}
          </span>
        </li>
      ))}
    </ul>
  );
}

export function FinanceChecksSection({ getToken, onOpen }: FinanceChecksSectionProps) {
  const review = useAdminResource(getToken, fetchFinanceReview);
  const cash = useAdminResource(getToken, fetchCashFlow);
  const [showAll, setShowAll] = useState(false);
  const items = review.data?.items ?? [];
  const shown = showAll ? items : items.slice(0, FIRST);
  const open = (item: ReviewItem) =>
    item.batchId ? onOpen('departures', item.batchId) : onOpen(item.tab, null);

  return (
    <InsightSection
      title="Money checks"
      description="Records worth a second look, and the cash you can expect. A check is a reminder, not a finding."
      calculatedAt={review.data?.calculatedAt}
      isLoading={review.isLoading || cash.isLoading}
      hasData={review.data !== null || cash.data !== null}
      error={review.error}
      onRefresh={() => {
        void review.reload();
        void cash.reload();
      }}
    >
      {cash.error && <Alert>{cash.error}</Alert>}
      {cash.data && (
        <div className="flex flex-col gap-3">
          <h3 className="text-sm font-semibold text-admin-gray-900">Expected cash</h3>
          <ul className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            {cash.data.periods.map((p) => (
              <li key={p.days} className="rounded-2xl border border-admin-gray-200 bg-white p-4">
                <p className="font-semibold text-admin-gray-900">Next {p.days} days</p>
                <dl className="mt-2 grid grid-cols-3 gap-2 text-sm sm:grid-cols-1 lg:grid-cols-3">
                  <Figure label="In" value={formatPaise(p.inPaise)} />
                  <Figure label="Out" value={formatPaise(p.outPaise)} />
                  <Figure
                    label="Difference"
                    value={formatPaise(p.netPaise)}
                    bad={p.netPaise < 0}
                  />
                </dl>
              </li>
            ))}
          </ul>
          <p className="text-sm text-admin-gray-600">
            Monthly overheads are usually {formatPaise(cash.data.usualMonthlyOverheadsPaise)}. They
            are not in these figures.
          </p>
          <details className="rounded-2xl border border-admin-gray-200 bg-white p-4">
            <summary className="min-h-[28px] cursor-pointer text-sm font-semibold text-admin-gray-900">
              What these figures include
            </summary>
            <ul className="my-3 list-disc space-y-1 pl-5 text-sm text-admin-gray-600">
              {cash.data.notes.map((note) => (
                <li key={note}>{note}</li>
              ))}
            </ul>
            {cash.data.dated.length > 0 ? (
              <Lines rows={cash.data.dated} />
            ) : (
              <Empty>No dated money is expected.</Empty>
            )}
            {cash.data.undated.length > 0 && (
              <div className="mt-3">
                <p className="mb-2 text-sm font-semibold text-admin-gray-900">
                  Bills without a due date, not counted above
                </p>
                <Lines rows={cash.data.undated} />
              </div>
            )}
          </details>
        </div>
      )}
      {review.data && (
        <div className="flex flex-col gap-2">
          <h3 className="text-sm font-semibold text-admin-gray-900">
            Records to check ({items.length})
          </h3>
          {items.length === 0 ? (
            <Empty>Nothing stands out.</Empty>
          ) : (
            <ul className="flex flex-col gap-2">
              {shown.map((item) => (
                <li
                  key={item.key}
                  className="flex flex-col gap-3 rounded-2xl border border-admin-gray-200 bg-white p-4 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0">
                    <p className="break-words font-semibold text-admin-gray-900">{item.title}</p>
                    <p className="break-words text-sm text-admin-gray-600">{item.why}</p>
                    <p className="font-mono text-xs text-admin-gray-500 tabular-nums">
                      {formatPaise(item.amountPaise)}
                      {item.onDate ? ` · ${formatIsoDate(item.onDate)}` : ''}
                    </p>
                  </div>
                  <button
                    type="button"
                    aria-label={`Open: ${item.title}`}
                    onClick={() => open(item)}
                    className={INSIGHT_BTN}
                  >
                    Open
                  </button>
                </li>
              ))}
            </ul>
          )}
          {items.length > FIRST && (
            <button type="button" onClick={() => setShowAll((v) => !v)} className={INSIGHT_BTN}>
              {showAll ? 'Show fewer' : `Show all ${items.length}`}
            </button>
          )}
        </div>
      )}
    </InsightSection>
  );
}
