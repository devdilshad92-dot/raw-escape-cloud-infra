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

  return (
    <section aria-labelledby="overview-heading" className="flex flex-col gap-gutter-md">
      <div className="flex flex-wrap items-center justify-between gap-gutter-md">
        <div>
          <h2 id="overview-heading" className="font-headline text-headline-md text-on-surface">
            Live Operations &amp; System Health
          </h2>
          <p className="font-body text-body-md text-on-surface-variant">
            Real-time metrics computed from active trips, batch seats, bookings, and telemetry.
          </p>
        </div>
        <button
          type="button"
          onClick={onOpenTelemetry}
          className="min-h-[40px] px-gutter-md rounded-md bg-secondary text-on-secondary font-label text-label-md hover:bg-primary transition-colors"
        >
          Open DevOps Telemetry
        </button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-gutter-md">
        <div className="p-3.5 sm:p-gutter-lg rounded-lg bg-surface-container-low border border-outline-variant flex flex-col gap-gutter-xs">
          <span className="font-label text-label-sm text-on-surface-variant">
            Confirmed Bookings
          </span>
          <span className="font-mono text-headline-lg text-primary tabular-nums">
            {telemetry?.confirmedBookingsCount ?? confirmedCount}
          </span>
          <span className="font-mono text-mono-sm text-on-surface-variant tabular-nums">
            {activeHoldCount} active holds
          </span>
        </div>

        <div className="p-3.5 sm:p-gutter-lg rounded-lg bg-surface-container-low border border-outline-variant flex flex-col gap-gutter-xs">
          <span className="font-label text-label-sm text-on-surface-variant">
            Seat Occupancy
          </span>
          <span className="font-mono text-headline-lg text-secondary tabular-nums">
            {occupancyPct}%
          </span>
          <span className="font-mono text-mono-sm text-on-surface-variant tabular-nums">
            {totalOccupied} / {totalCapacity} seats allocated
          </span>
        </div>

        <div className="p-3.5 sm:p-gutter-lg rounded-lg bg-surface-container-low border border-outline-variant flex flex-col gap-gutter-xs">
          <span className="font-label text-label-sm text-on-surface-variant">
            Collected Revenue
          </span>
          <span className="font-mono text-headline-lg text-on-surface tabular-nums">
            ₹{(telemetry?.collectedRevenueInr ?? confirmedRevenue).toLocaleString('en-IN')}
          </span>
          <span className="font-mono text-mono-sm text-on-surface-variant tabular-nums">
            Pending Balance: ₹{(telemetry?.pendingBalanceDueInr ?? 0).toLocaleString('en-IN')} •{' '}
            {trips.filter((t) => t.isPublished).length} live trips
          </span>
        </div>

        <div className="p-3.5 sm:p-gutter-lg rounded-lg bg-surface-container-low border border-outline-variant flex flex-col gap-gutter-xs">
          <span className="font-label text-label-sm text-on-surface-variant">
            Database Probe
          </span>
          <span
            className={
              telemetry?.databaseStatus === 'connected'
                ? 'font-mono text-headline-lg text-success'
                : 'font-mono text-headline-lg text-warning'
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
      </div>

      {getToken && <AdminFinancePnlPanel getToken={getToken} mode="summary" />}
    </section>
  );
}

