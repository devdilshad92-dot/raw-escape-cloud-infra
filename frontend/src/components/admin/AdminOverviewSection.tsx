import { Activity, Armchair, BadgeCheck, IndianRupee } from 'lucide-react';
import type { AdminBatch, AdminBookingSummary, AdminTelemetry, AdminTrip } from '../../types/admin';
import { AdminFinancePnlPanel } from './AdminFinancePnlPanel';

interface AdminOverviewSectionProps {
  trips: AdminTrip[];
  batches: AdminBatch[];
  bookings: AdminBookingSummary[];
  telemetry: AdminTelemetry | null;
  getToken?: () => Promise<string | null>;
  onOpenTelemetry: () => void;
}

/**
 * Live operations overview derived solely from fetched backend records and telemetry.
 */
export function AdminOverviewSection({
  trips,
  batches,
  bookings,
  telemetry,
  getToken,
  onOpenTelemetry,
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

  return (
    <section aria-labelledby="overview-heading" className="flex flex-col gap-gutter-lg">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-gutter-md pb-gutter-lg border-b border-admin-gray-200">
        <div className="flex flex-col gap-gutter-xs">
          <h2 id="overview-heading" className="font-headline text-headline-lg text-admin-gray-900">
            Live Operations &amp; System Health
          </h2>
          <p className="font-body text-body-md text-admin-gray-500">
            Real-time metrics computed from active trips, batch seats, bookings, and telemetry.
          </p>
        </div>
        <button
          type="button"
          onClick={onOpenTelemetry}
          className="inline-flex items-center justify-center gap-gutter-sm min-h-[44px] px-gutter-xl bg-admin-green-700 text-white rounded-md font-label text-label-lg hover:bg-admin-green-800 transition-colors shrink-0"
        >
          <Activity className="w-4 h-4" aria-hidden="true" />
          <span>Open DevOps Telemetry</span>
        </button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-gutter-md">
        <article className="p-gutter-lg rounded-lg bg-admin-gray-50 border border-admin-gray-200 flex flex-col justify-between gap-gutter-md">
          <div className="flex items-center justify-between">
            <span className="font-label text-label-sm text-admin-gray-500">
              Confirmed Bookings
            </span>
            <BadgeCheck className="w-5 h-5 text-admin-gray-900" aria-hidden="true" />
          </div>
          <div className="flex flex-col gap-gutter-xs">
            <span className="font-headline text-display-lg text-admin-gray-900 tabular-nums">
              {telemetry?.confirmedBookingsCount ?? confirmedCount}
            </span>
            <span className="font-mono text-mono-sm text-admin-green-700 tabular-nums">
              {activeHoldCount} active holds
            </span>
          </div>
        </article>

        <article className="p-gutter-lg rounded-lg bg-admin-gray-50 border border-admin-gray-200 flex flex-col justify-between gap-gutter-md">
          <div className="flex items-center justify-between">
            <span className="font-label text-label-sm text-admin-gray-500">
              Seat Occupancy
            </span>
            <Armchair className="w-5 h-5 text-admin-green-700" aria-hidden="true" />
          </div>
          <div className="flex flex-col gap-gutter-sm">
            <span className="font-headline text-display-lg text-admin-gray-900 tabular-nums">
              {occupancyPct}%
            </span>
            <div
              className="w-full h-2 rounded-full bg-admin-gray-100 overflow-hidden"
              role="progressbar"
              aria-valuenow={Math.min(100, Math.round(occupancyPct))}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label="Seat occupancy percentage"
            >
              <div
                className="h-full bg-admin-green-800 rounded-full transition-all"
                style={{ width: `${Math.min(100, occupancyPct)}%` }}
              />
            </div>
            <span className="font-mono text-mono-sm text-admin-gray-500 tabular-nums">
              {totalOccupied} / {totalCapacity} seats allocated
            </span>
          </div>
        </article>

        <article className="p-gutter-lg rounded-lg bg-admin-gray-50 border border-admin-gray-200 flex flex-col justify-between gap-gutter-md">
          <div className="flex items-center justify-between">
            <span className="font-label text-label-sm text-admin-gray-500">
              Collected Revenue
            </span>
            <IndianRupee className="w-5 h-5 text-success" aria-hidden="true" />
          </div>
          <div className="flex flex-col gap-gutter-xs">
            <span className="font-headline text-display-lg text-admin-gray-900 tabular-nums">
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

        <article className="p-gutter-lg rounded-lg bg-admin-gray-50 border border-admin-gray-200 flex flex-col justify-between gap-gutter-md">
          <div className="flex items-center justify-between">
            <span className="font-label text-label-sm text-admin-gray-500">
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
                  ? 'font-mono text-headline-md text-success'
                  : 'font-mono text-headline-md text-warning'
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

      {getToken && <AdminFinancePnlPanel getToken={getToken} mode="summary" />}
    </section>
  );
}

