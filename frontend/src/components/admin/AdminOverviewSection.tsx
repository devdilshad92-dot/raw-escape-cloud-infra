import { Activity, ArrowRight, Armchair, BadgeCheck, IndianRupee } from 'lucide-react';
import type { AdminBatch, AdminBookingSummary, AdminTelemetry, AdminTrip } from '../../types/admin';
import type { AdminTabKey } from '../../utils/adminRoles';
import { AdminFinancePnlPanel } from './AdminFinancePnlPanel';

interface AdminOverviewSectionProps {
  trips: AdminTrip[];
  batches: AdminBatch[];
  bookings: AdminBookingSummary[];
  telemetry: AdminTelemetry | null;
  getToken?: () => Promise<string | null>;
  showFinance?: boolean;
  onOpenTelemetry: () => void;
  /** Tabs this admin may open; quick links only show for these. */
  allowedTabs?: AdminTabKey[];
  onNavigate?: (tab: AdminTabKey) => void;
}

const KPI_CARD =
  'p-5 rounded-2xl bg-admin-gray-100/70 border border-admin-gray-200 flex flex-col justify-between gap-5 min-h-[148px]';
const KPI_LABEL = 'font-label text-label-sm text-admin-gray-700';
const KPI_VALUE = 'font-admin-sans text-[2.5rem] leading-none font-bold tracking-tight text-admin-gray-900 tabular-nums';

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
  onOpenTelemetry,
  allowedTabs = [],
  onNavigate,
}: AdminOverviewSectionProps) {
  const totalCapacity = batches.reduce((acc, batch) => acc + batch.totalSeats, 0);
  const totalOccupied = batches.reduce(
    (acc, batch) => acc + batch.bookedSeats + batch.reservedSeats,
    0,
  );
  const occupancyPct =
    totalCapacity > 0 ? Math.round((totalOccupied / totalCapacity) * 1000) / 10 : 0;

  const confirmedCount = bookings.filter((b) => b.status === 'CONFIRMED').length;
  const activeHoldCount = bookings.filter(
    (b) => b.status === 'RESERVED' || b.status === 'PAYMENT_PENDING',
  ).length;
  const confirmedRevenue = bookings
    .filter((b) => b.status === 'CONFIRMED')
    .reduce((acc, b) => acc + b.totalAmountInr, 0);
  const pendingBalance = telemetry?.pendingBalanceDueInr ?? 0;
  const isDbConnected = telemetry?.databaseStatus === 'connected';
  const today = new Date().toISOString().slice(0, 10);
  const activeBatchCount = batches.filter((b) => b.endDate >= today && b.status !== 'CANCELLED').length;
  const permitsPending = bookings.filter((b) => b.status === 'CONFIRMED' && !b.forestPermitTaken).length;
  const quickLinks: Array<{ tab: AdminTabKey; title: string; hint: string }> = [
    { tab: 'offline' as const, title: 'WhatsApp Offline Desk', hint: 'Log direct bookings & send roster links' },
    { tab: 'batches' as const, title: `${activeBatchCount} Active Batches`, hint: 'Manage seat caps & departure dates' },
    { tab: 'bookings' as const, title: `${permitsPending} Permits Pending`, hint: 'Review forest permits & check-ins' },
  ].filter((link) => allowedTabs.includes(link.tab));

  return (
    <section aria-labelledby="overview-heading" className="flex flex-col gap-gutter-lg">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-gutter-md pb-5 border-b border-admin-gray-200">
        <div className="flex flex-col gap-gutter-xs">
          <h2 id="overview-heading" className="font-admin-sans text-[1.75rem] sm:text-[2rem] leading-tight font-bold tracking-tight text-admin-gray-900">
            Live Operations &amp; System Health
          </h2>
          <p className="font-body text-body-md text-admin-gray-500">
            Real-time metrics computed from active trips, batch seats, bookings, and telemetry.
          </p>
        </div>
        <button
          type="button"
          onClick={onOpenTelemetry}
          className="inline-flex items-center justify-center gap-gutter-sm min-h-[48px] px-6 bg-admin-green-700 text-white rounded-xl font-label text-label-lg shadow-sm hover:bg-admin-green-800 transition-colors shrink-0"
        >
          <Activity className="w-4 h-4" aria-hidden="true" />
          <span>Open DevOps Telemetry</span>
        </button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-gutter-md">
        <article className={KPI_CARD}>
          <div className="flex items-center justify-between">
            <span className={KPI_LABEL}>
              Confirmed Bookings
            </span>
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
            <span className={KPI_LABEL}>
              Seat Occupancy
            </span>
            <Armchair className="w-5 h-5 text-admin-green-700" aria-hidden="true" />
          </div>
          <div className="flex flex-col gap-gutter-sm">
            <span className={KPI_VALUE}>
              {occupancyPct}%
            </span>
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
            <span className={KPI_LABEL}>
              Collected Revenue
            </span>
            <IndianRupee className="w-5 h-5 text-success" aria-hidden="true" />
          </div>
          <div className="flex flex-col gap-gutter-xs">
            <span className={KPI_VALUE}>
              ₹{(telemetry?.collectedRevenueInr ?? confirmedRevenue).toLocaleString('en-IN')}
            </span>
            <span
              className={`font-mono text-mono-sm tabular-nums ${
                pendingBalance > 0 ? 'text-warning' : 'text-admin-gray-500'
              }`}
            >
              Pending Balance: ₹{pendingBalance.toLocaleString('en-IN')} •{' '}
              {trips.filter((t) => t.isPublished).length} live trips
            </span>
          </div>
        </article>

        <article className={KPI_CARD}>
          <div className="flex items-center justify-between">
            <span className={KPI_LABEL}>
              Database Probe
            </span>
            <span
              className={`w-2.5 h-2.5 rounded-full ${
                isDbConnected ? 'bg-success animate-pulse' : 'bg-warning'
              }`}
              aria-hidden="true"
            />
          </div>
          <div className="flex flex-col gap-gutter-xs">
            <span
              className={
                isDbConnected
                  ? 'font-mono text-[1.6rem] leading-none font-semibold text-success'
                  : 'font-mono text-[1.6rem] leading-none font-semibold text-warning'
              }
            >
              {telemetry?.databaseStatus ?? 'Checking'}
            </span>
            <span className="font-mono text-mono-sm text-admin-gray-500 tabular-nums">
              {telemetry?.dbLatencyMs !== null && telemetry?.dbLatencyMs !== undefined
                ? `${telemetry.dbLatencyMs} ms latency`
                : 'Telemetry standby'}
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
                <span className="block font-admin-sans text-[17px] font-semibold text-admin-gray-900">{link.title}</span>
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

