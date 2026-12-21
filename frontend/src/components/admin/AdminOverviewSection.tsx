import { Activity, AlertTriangle, ArrowRight, Armchair, BadgeCheck, CheckCircle2, IndianRupee } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { fetchDepartures } from '../../services/departuresApi';
import type { AdminBatch, AdminBookingSummary, AdminTelemetry, AdminTrip } from '../../types/admin';
import type { DepartureSummaryResponse } from '../../types/departures';
import type { AdminTabKey } from '../../utils/adminRoles';
import { todayIst } from '../../utils/batchLifecycle';
import { formatInr } from '../../utils/tripPackages';
import { AdminFinancePnlPanel } from './AdminFinancePnlPanel';
import { AttentionList } from './AttentionList';
import { holdsSeats, isTravelling } from '../../utils/bookingStatus';

interface AdminOverviewSectionProps {
  trips: AdminTrip[];
  batches: AdminBatch[];
  bookings: AdminBookingSummary[];
  telemetry: AdminTelemetry | null;
  getToken?: () => Promise<string | null>;
  showFinance?: boolean;
  /** Only the platform admin may open the DevOps telemetry drawer. */
  canViewDevops?: boolean;
  onOpenTelemetry: () => void;
  /** Tabs this admin may open; quick links only show for these. */
  allowedTabs?: AdminTabKey[];
  onNavigate?: (tab: AdminTabKey, opts?: { batch?: string | null }) => void;
  siteTitle?: string | null;
}

const KPI_CARD =
  'p-5 rounded-2xl bg-admin-gray-100/70 border border-admin-gray-200 flex flex-col justify-between gap-5 min-h-[148px]';
const KPI_LABEL = 'font-label text-label-sm text-admin-gray-700';
const KPI_VALUE =
  'font-admin-sans text-[2.5rem] leading-none font-bold tracking-tight text-admin-gray-900 tabular-nums';

/**
 * Live operations overview derived solely from fetched backend records and telemetry.
 */
export function AdminOverviewSection({
  trips,
  batches,
  bookings,
  telemetry,
  getToken,
  showFinance = false,
  canViewDevops = false,
  onOpenTelemetry,
  allowedTabs = [],
  onNavigate,
  siteTitle,
}: AdminOverviewSectionProps) {
  const [nextDepartures, setNextDepartures] = useState<DepartureSummaryResponse[]>([]);
  const [departuresLoading, setDeparturesLoading] = useState(Boolean(getToken));
  const [departuresError, setDeparturesError] = useState<string | null>(null);

  const loadDepartures = useCallback(
    async (signal?: AbortSignal) => {
      if (!getToken) {
        setDeparturesLoading(false);
        return;
      }
      setDeparturesLoading(true);
      setDeparturesError(null);
      try {
        const token = await getToken();
        if (!token) {
          setNextDepartures([]);
          return;
        }
        const rows = await fetchDepartures(token, 'upcoming', signal);
        setNextDepartures(rows.slice(0, 5));
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setDeparturesError(err instanceof Error ? err.message : 'Unable to load departures.');
      } finally {
        if (!signal?.aborted) setDeparturesLoading(false);
      }
    },
    [getToken],
  );

  useEffect(() => {
    const controller = new AbortController();
    void loadDepartures(controller.signal);
    return () => controller.abort();
  }, [loadDepartures]);

  const totalCapacity = batches.reduce((acc, batch) => acc + batch.totalSeats, 0);
  const totalOccupied = batches.reduce(
    (acc, batch) => acc + batch.bookedSeats + batch.reservedSeats,
    0,
  );
  const occupancyPct =
    totalCapacity > 0 ? Math.round((totalOccupied / totalCapacity) * 1000) / 10 : 0;

  const confirmedCount = bookings.filter((b) => isTravelling(b.status)).length;
  const activeHoldCount = bookings.filter(
    (b) => b.status === 'RESERVED' || b.status === 'PAYMENT_PENDING',
  ).length;
  const confirmedRevenue = bookings
    .filter((b) => holdsSeats(b.status))
    .reduce((acc, b) => acc + (b.amountPaidInr ?? 0), 0);
  const pendingBalance = telemetry?.pendingBalanceDueInr ?? 0;
  const today = todayIst();
  const activeBatchCount = batches.filter((b) => b.endDate >= today && b.status !== 'CANCELLED').length;
  const permitsPending = bookings.filter((b) => isTravelling(b.status) && !b.forestPermitTaken).length;
  const quickLinks: Array<{ tab: AdminTabKey; title: string; hint: string }> = [
    { tab: 'offline' as const, title: 'WhatsApp Offline Desk', hint: 'Log direct bookings & send roster links' },
    { tab: 'batches' as const, title: `${activeBatchCount} Active Batches`, hint: 'Manage seat caps & departure dates' },
    { tab: 'bookings' as const, title: `${permitsPending} Permits Pending`, hint: 'Review forest permits & check-ins' },
  ].filter((link) => allowedTabs.includes(link.tab));

  const heading = siteTitle?.trim() ? `Today at ${siteTitle.trim()}` : "Today's overview";
  const fmtShortDate = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short' });

  return (
    <section aria-labelledby="overview-heading" className="flex flex-col gap-gutter-lg">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-gutter-md pb-5 border-b border-admin-gray-200">
        <div className="flex flex-col gap-gutter-xs">
          <h2
            id="overview-heading"
            className="font-admin-sans text-[1.75rem] sm:text-[2rem] leading-tight font-bold tracking-tight text-admin-gray-900"
          >
            {heading}
          </h2>
          <p className="font-body text-body-md text-admin-gray-500">
            Live attention items, upcoming departures, and operations snapshot.
          </p>
        </div>
        {canViewDevops && (
          <button
            type="button"
            onClick={onOpenTelemetry}
            className="hidden sm:inline-flex items-center justify-center gap-gutter-sm min-h-[44px] px-5 border border-admin-gray-300 bg-white text-admin-gray-800 rounded-xl font-label text-label-lg hover:border-admin-green-700 transition-colors shrink-0"
          >
            <Activity className="w-4 h-4" aria-hidden="true" />
            <span>Open DevOps Telemetry</span>
          </button>
        )}
      </div>

      {getToken && (
        <AttentionList
          getToken={getToken}
          allowedTabs={allowedTabs.length > 0 ? allowedTabs : undefined}
          onOpen={(tab, batchId) => onNavigate?.(tab, batchId ? { batch: batchId } : undefined)}
        />
      )}

      {getToken && (
        <section aria-label="Next departures" className="studio-card flex flex-col gap-3">
          <div className="flex items-center justify-between gap-3">
            <h3 className="font-admin-sans text-base font-semibold text-admin-gray-900">
              Next departures
            </h3>
            {onNavigate && allowedTabs.includes('departures') && (
              <button
                type="button"
                onClick={() => onNavigate('departures')}
                className="min-h-[44px] rounded-lg px-3 text-sm font-semibold text-admin-green-700 hover:bg-admin-green-50"
              >
                View all
              </button>
            )}
          </div>
          {departuresLoading ? (
            <div
              aria-busy="true"
              aria-label="Loading next departures"
              className="h-24 rounded-xl bg-admin-gray-100 animate-pulse"
            />
          ) : departuresError ? (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-error-container bg-error-container/30 p-3 text-sm text-danger-ink"
            >
              <span>{departuresError}</span>
              <button
                type="button"
                onClick={() => void loadDepartures()}
                className="min-h-[44px] rounded-lg border border-danger-ink/30 bg-white px-4 text-sm font-semibold"
              >
                Retry
              </button>
            </div>
          ) : nextDepartures.length === 0 ? (
            <p className="rounded-xl border border-admin-gray-200 bg-admin-gray-50 px-4 py-3 text-sm text-admin-gray-600">
              No upcoming departures scheduled.
            </p>
          ) : (
            <ul className="divide-y divide-admin-gray-100">
              {nextDepartures.map((dep) => {
                const startObj = new Date(`${dep.startDate}T00:00:00`);
                const dateLabel = Number.isNaN(startObj.getTime())
                  ? dep.startDate
                  : fmtShortDate.format(startObj);
                const canOpen = Boolean(onNavigate) && allowedTabs.includes('departures');
                const row = (
                  <>
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-semibold text-admin-gray-900">
                        {dep.tripTitle}{' '}
                        <span className="font-mono text-xs font-normal text-admin-gray-500">
                          {dep.batchCode}
                        </span>
                      </span>
                      <span className="mt-0.5 block font-mono text-xs text-admin-gray-500 tabular-nums">
                        {dateLabel} · {dep.bookedSeats}/{dep.totalSeats} seats
                        {dep.balanceDueInr > 0 ? ` · ${formatInr(dep.balanceDueInr)} due` : ''}
                      </span>
                    </span>
                    {dep.blocked ? (
                      <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-error-container px-2 py-0.5 font-mono text-[11px] font-semibold uppercase text-danger-ink">
                        <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                        Not ready
                      </span>
                    ) : (
                      <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-admin-green-100 px-2 py-0.5 font-mono text-[11px] font-semibold uppercase text-admin-green-700">
                        <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                        Ready
                      </span>
                    )}
                  </>
                );
                return (
                  <li key={dep.batchId}>
                    {canOpen ? (
                      <button
                        type="button"
                        onClick={() => onNavigate?.('departures', { batch: dep.batchId })}
                        className="flex min-h-[56px] w-full items-center gap-3 rounded-lg py-3 text-left hover:bg-admin-gray-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-admin-green-600"
                      >
                        {row}
                      </button>
                    ) : (
                      <div className="flex min-h-[56px] items-center gap-3 py-3">{row}</div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-gutter-md">
        <article className={KPI_CARD}>
          <div className="flex items-center justify-between">
            <span className={KPI_LABEL}>Confirmed Bookings</span>
            <BadgeCheck className="w-5 h-5 text-admin-gray-900" aria-hidden="true" />
          </div>
          <div className="flex flex-col gap-gutter-xs">
            <span className={KPI_VALUE}>
              {telemetry?.confirmedBookingsCount ?? confirmedCount}
            </span>
            <span className="font-mono text-mono-sm text-admin-green-700 tabular-nums">
              {activeHoldCount} active holds in checkout
            </span>
          </div>
        </article>

        <article className={KPI_CARD}>
          <div className="flex items-center justify-between">
            <span className={KPI_LABEL}>Seat Occupancy</span>
            <Armchair className="w-5 h-5 text-admin-green-700" aria-hidden="true" />
          </div>
          <div className="flex flex-col gap-gutter-sm">
            <span className={KPI_VALUE}>{occupancyPct}%</span>
            <div
              className="w-full h-2 rounded-full bg-admin-gray-200 overflow-hidden"
              role="progressbar"
              aria-valuenow={Math.min(100, Math.round(occupancyPct))}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label="Seat occupancy percentage"
            >
              <div
                className="h-full bg-admin-green-500 rounded-full transition-all"
                style={{ width: `${Math.min(100, occupancyPct)}%` }}
              />
            </div>
            <span className="font-mono text-mono-sm text-admin-gray-500 tabular-nums">
              {totalOccupied} / {totalCapacity} seats allocated
            </span>
          </div>
        </article>

        <article className={KPI_CARD}>
          <div className="flex items-center justify-between">
            <span className={KPI_LABEL}>Collected Revenue</span>
            <IndianRupee className="w-5 h-5 text-success" aria-hidden="true" />
          </div>
          <div className="flex flex-col gap-gutter-xs">
            <span className={KPI_VALUE}>
              {formatInr(telemetry?.collectedRevenueInr ?? confirmedRevenue)}
            </span>
            <span
              className={`font-mono text-mono-sm tabular-nums ${
                pendingBalance > 0 ? 'text-warning' : 'text-admin-gray-500'
              }`}
            >
              Pending Balance: {formatInr(pendingBalance)} •{' '}
              {trips.filter((t) => t.isPublished).length} live trips
            </span>
          </div>
        </article>
      </div>

      {showFinance && getToken && <AdminFinancePnlPanel getToken={getToken} mode="summary" />}

      {onNavigate && quickLinks.length > 0 && (
        <nav aria-label="Quick links" className="grid grid-cols-1 md:grid-cols-3 gap-gutter-md">
          {quickLinks.map((link) => (
            <button
              key={link.tab}
              type="button"
              onClick={() => onNavigate(link.tab)}
              className="group flex items-center gap-4 rounded-2xl border border-admin-gray-200 bg-admin-gray-100/70 p-5 text-left transition hover:border-admin-green-300 hover:bg-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-admin-green-600"
            >
              <span className="min-w-0 flex-1">
                <span className="block font-admin-sans text-[17px] font-semibold text-admin-gray-900">
                  {link.title}
                </span>
                <span className="mt-0.5 block text-sm text-admin-gray-600">{link.hint}</span>
              </span>
              <ArrowRight
                className="h-5 w-5 shrink-0 text-admin-green-700 transition-transform group-hover:translate-x-0.5"
                aria-hidden
              />
            </button>
          ))}
        </nav>
      )}
    </section>
  );
}
