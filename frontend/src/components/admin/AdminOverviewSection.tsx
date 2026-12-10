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
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-gutter-md pb-gutter-lg border-b border-outline-variant">
        <div className="flex flex-col gap-gutter-xs">
          <h2 id="overview-heading" className="font-headline text-headline-lg text-on-surface">
            Live Operations &amp; System Health
          </h2>
          <p className="font-body text-body-md text-on-surface-variant">
            Real-time metrics computed from active trips, batch seats, bookings, and telemetry.
          </p>
        </div>
        <button
          type="button"
          onClick={onOpenTelemetry}
          className="inline-flex items-center justify-center gap-gutter-sm min-h-[44px] px-gutter-xl bg-primary text-on-primary rounded-md font-label text-label-lg hover:bg-secondary transition-colors shrink-0"
        >
          <Activity className="w-4 h-4" aria-hidden="true" />
          <span>Open DevOps Telemetry</span>
        </button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-gutter-md">
        <article className="p-gutter-lg rounded-lg bg-surface-container-low border border-outline-variant flex flex-col justify-between gap-gutter-md">
          <div className="flex items-center justify-between">
            <span className="font-label text-label-sm text-on-surface-variant">
              Confirmed Bookings
            </span>
            <BadgeCheck className="w-5 h-5 text-primary" aria-hidden="true" />
          </div>
          <div className="flex flex-col gap-gutter-xs">
            <span className="font-headline text-display-lg text-on-surface tabular-nums">
              {telemetry?.confirmedBookingsCount ?? confirmedCount}
            </span>
            <span className="font-mono text-mono-sm text-secondary tabular-nums">
              {activeHoldCount} active holds
            </span>
          </div>
        </article>

        <article className="p-gutter-lg rounded-lg bg-surface-container-low border border-outline-variant flex flex-col justify-between gap-gutter-md">
          <div className="flex items-center justify-between">
            <span className="font-label text-label-sm text-on-surface-variant">
              Seat Occupancy
            </span>
            <Armchair className="w-5 h-5 text-secondary" aria-hidden="true" />
          </div>
          <div className="flex flex-col gap-gutter-sm">
            <span className="font-headline text-display-lg text-on-surface tabular-nums">
              {occupancyPct}%
            </span>
            <div
              className="w-full h-2 rounded-full bg-surface-container overflow-hidden"
              role="progressbar"
              aria-valuenow={Math.min(100, Math.round(occupancyPct))}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label="Seat occupancy percentage"
            >
              <div
                className="h-full bg-secondary rounded-full transition-all"
                style={{ width: `${Math.min(100, occupancyPct)}%` }}
              />
            </div>
            <span className="font-mono text-mono-sm text-on-surface-variant tabular-nums">
              {totalOccupied} / {totalCapacity} seats allocated
            </span>
          </div>
        </article>

        <article className="p-gutter-lg rounded-lg bg-surface-container-low border border-outline-variant flex flex-col justify-between gap-gutter-md">
          <div className="flex items-center justify-between">
            <span className="font-label text-label-sm text-on-surface-variant">
              Collected Revenue
            </span>
            <IndianRupee className="w-5 h-5 text-success" aria-hidden="true" />
          </div>
          <div className="flex flex-col gap-gutter-xs">
            <span className="font-headline text-display-lg text-on-surface tabular-nums">
              ₹{(telemetry?.collectedRevenueInr ?? confirmedRevenue).toLocaleString('en-IN')}
            </span>
            <span
              className={`font-mono text-mono-sm tabular-nums ${
                pendingBalance > 0 ? 'text-warning' : 'text-on-surface-variant'
              }`}
            >
              Pending Balance: ₹{pendingBalance.toLocaleString('en-IN')} •{' '}
              {trips.filter((t) => t.isPublished).length} live trips
            </span>
          </div>
        </article>

        <article className="p-gutter-lg rounded-lg bg-surface-container-low border border-outline-variant flex flex-col justify-between gap-gutter-md">
          <div className="flex items-center justify-between">
            <span className="font-label text-label-sm text-on-surface-variant">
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
            <span className="font-mono text-mono-sm text-on-surface-variant tabular-nums">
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

