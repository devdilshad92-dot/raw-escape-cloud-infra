import { useAdminResource } from '../../../hooks/useAdminResource';
import { fetchDemand, fetchProjections } from '../../../services/insightsApi';
import type { DepartureDemand, DepartureProjection } from '../../../types/insights';
import { formatIsoDate } from '../../../utils/batchLifecycle';
import { formatPaise } from '../../../utils/financeLedger';
import { describeBreakEven, monthName } from '../../../utils/insightText';
import { Alert, Badge, Empty, Figure, INSIGHT_BTN, InsightSection } from './InsightParts';

interface DemandSectionProps {
  getToken: () => Promise<string | null>;
  /** Profit forecasts need the expense permission. */
  canSeeMoney: boolean;
  onOpenDeparture: (batchId: string) => void;
}

const PACE = {
  FAST: { tone: 'good', label: 'Selling fast' },
  SLOW: { tone: 'warn', label: 'Selling slowly' },
  NORMAL: { tone: 'plain', label: 'Normal' },
} as const;

function DemandCard({
  row,
  forecast,
  onOpen,
}: {
  row: DepartureDemand;
  forecast?: DepartureProjection;
  onOpen: () => void;
}) {
  const pace = PACE[row.pace];
  return (
    <li className="flex flex-col gap-3 rounded-2xl border border-admin-gray-200 bg-white p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="break-words font-semibold text-admin-gray-900">{row.tripTitle}</h3>
          <p className="font-mono text-xs text-admin-gray-500">
            {row.batchCode} · {formatIsoDate(row.startDate)} · {row.daysToStart === 1 ? '1 day' : `${row.daysToStart} days`}
          </p>
        </div>
        <Badge tone={pace.tone}>{pace.label}</Badge>
      </div>
      <div>
        <div
          role="meter"
          aria-label={`${row.tripTitle} ${row.batchCode} seats filled`}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.min(100, row.occupancyPercent)}
          className="h-2 overflow-hidden rounded-full bg-admin-gray-100"
        >
          <div
            className="h-full w-full origin-left rounded-full bg-admin-green-700"
            style={{ transform: `scaleX(${Math.min(100, row.occupancyPercent) / 100})` }}
          />
        </div>
        <p className="mt-1.5 text-sm text-admin-gray-700 tabular-nums">
          {row.travellingSeats} of {row.sellableSeats} seats filled, {row.seatsLeft} left
        </p>
      </div>
      <dl className="grid grid-cols-3 gap-3 text-sm">
        <Figure label="New in 7 days" value={row.newSeats7D} />
        <Figure label="Cancelled" value={row.lostSeats7D} />
        <Figure label="Waiting" value={row.waitlistSeats} />
      </dl>
      <p className="text-sm text-admin-gray-600">{row.paceReason}</p>
      {row.sellOut ? (
        <p className="text-sm text-admin-gray-700">
          May sell out between {formatIsoDate(row.sellOut.earliest)} and{' '}
          {formatIsoDate(row.sellOut.latest)}. {row.sellOut.evidence}
        </p>
      ) : (
        row.historyNote && <p className="text-xs text-admin-gray-500">{row.historyNote}</p>
      )}
      {row.usualOccupancyPercent !== null && (
        <p className="text-xs text-admin-gray-500">
          Past departures finished {row.usualOccupancyPercent}% full on average.
        </p>
      )}
      {forecast && (
        <div className="border-t border-admin-gray-100 pt-3">
          <dl className="grid grid-cols-2 gap-3 text-sm">
            <Figure
              label="Forecast profit"
              value={formatPaise(forecast.projectedProfitPaise)}
              bad={forecast.projectedProfitPaise < 0}
            />
            <Figure label="Break-even" value={describeBreakEven(forecast)} />
          </dl>
          {forecast.incomplete && (
            <p className="mt-2 text-xs text-warning">
              Costs not planned yet: {forecast.missingCategories.length}. The real profit may be
              lower.
            </p>
          )}
        </div>
      )}
      <button type="button" onClick={onOpen} className={`${INSIGHT_BTN} mt-auto`}>
        Open departure
      </button>
    </li>
  );
}

export function DemandSection({ getToken, canSeeMoney, onOpenDeparture }: DemandSectionProps) {
  const demand = useAdminResource(getToken, fetchDemand);
  const money = useAdminResource(getToken, fetchProjections, canSeeMoney);
  const forecasts = new Map((money.data ?? []).map((p) => [p.batchId, p]));

  return (
    <InsightSection
      title="Demand and forecast"
      description="How fast each departure is filling and what it is heading for. These are calculations, not promises."
      calculatedAt={demand.data?.calculatedAt}
      isLoading={demand.isLoading}
      hasData={demand.data !== null}
      error={demand.error}
      onRefresh={() => {
        void demand.reload();
        if (canSeeMoney) void money.reload();
      }}
    >
      {money.error && <Alert>{money.error}</Alert>}
      {demand.data && demand.data.departures.length === 0 ? (
        <Empty>No upcoming departures are on sale.</Empty>
      ) : (
        <ul className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
          {demand.data?.departures.map((row) => (
            <DemandCard
              key={row.batchId}
              row={row}
              forecast={forecasts.get(row.batchId)}
              onOpen={() => onOpenDeparture(row.batchId)}
            />
          ))}
        </ul>
      )}
      {demand.data && demand.data.unmet.length > 0 && (
        <div className="flex flex-col gap-2">
          <h3 className="text-sm font-semibold text-admin-gray-900">People asking for other dates</h3>
          <ul className="flex flex-col gap-2">
            {demand.data.unmet.map((row) => (
              <li
                key={row.tripId}
                className="rounded-xl border border-admin-gray-200 bg-white p-3 text-sm"
              >
                <p className="font-semibold text-admin-gray-900">{row.tripTitle}</p>
                <p className="text-admin-gray-600">{row.reason}</p>
                {Object.keys(row.leadMonthsWithoutDeparture).length > 0 && (
                  <p className="mt-1 text-admin-gray-600">
                    {Object.entries(row.leadMonthsWithoutDeparture)
                      .map(([month, count]) => `${monthName(Number(month))}: ${count}`)
                      .join(', ')}
                  </p>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </InsightSection>
  );
}
