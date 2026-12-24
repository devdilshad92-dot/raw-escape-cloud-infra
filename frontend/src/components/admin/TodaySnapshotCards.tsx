import { Armchair, BadgeCheck, IndianRupee, UsersRound } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { fetchToday } from '../../services/insightsApi';
import type { TodaySnapshot } from '../../types/insights';
import { formatInr } from '../../utils/tripPackages';

/** Refreshed while the overview stays open, so a wall screen does not go stale. */
const REFRESH_MS = 60_000;

const rupees = (paise: number) => formatInr(Math.round(paise / 100));
const count = (value: number, one: string, many = `${one}s`) =>
  `${value.toLocaleString('en-IN')} ${value === 1 ? one : many}`;

function Card({
  label,
  icon,
  value,
  children,
}: {
  label: string;
  icon: ReactNode;
  value: string;
  children: ReactNode;
}) {
  return (
    <article
      aria-label={label}
      className="flex min-h-[148px] flex-col justify-between gap-4 rounded-2xl border border-admin-gray-200 bg-admin-gray-100/70 p-5"
    >
      <div className="flex items-center justify-between gap-3">
        <h3 className="font-label text-label-sm text-admin-gray-700">{label}</h3>
        {icon}
      </div>
      <div className="flex flex-col gap-gutter-xs text-sm text-admin-gray-600 tabular-nums">
        <span className="font-admin-sans text-[2rem] font-bold leading-none tracking-tight text-admin-gray-900">
          {value}
        </span>
        {children}
      </div>
    </article>
  );
}

/** Today's bookings, money, seats and group sales, all counted by the server. */
export function TodaySnapshotCards({ getToken }: { getToken: () => Promise<string | null> }) {
  const [data, setData] = useState<TodaySnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    async (signal?: AbortSignal) => {
      try {
        const token = await getToken();
        if (!token || signal?.aborted) return;
        const next = await fetchToday(token, signal);
        if (signal?.aborted) return;
        setData(next);
        setError(null);
      } catch (err) {
        if (signal?.aborted) return;
        setError(err instanceof Error ? err.message : 'Unable to load today’s figures.');
      }
    },
    [getToken],
  );

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void load(controller.signal);
    }, REFRESH_MS);
    return () => {
      controller.abort();
      window.clearInterval(timer);
    };
  }, [load]);

  const occupancy =
    data && data.capacity > 0 ? Math.round((data.bookedSeats / data.capacity) * 100) : 0;

  return (
    <section aria-label="Today’s figures" className="flex flex-col gap-3">
      {error && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-error-container bg-error-container/30 p-3 text-sm text-danger-ink"
        >
          <span>
            {error}
            {data ? ' The figures below may be old.' : ''}
          </span>
          <button
            type="button"
            onClick={() => void load()}
            className="min-h-[44px] rounded-lg border border-danger-ink/30 bg-white px-4 text-sm font-semibold"
          >
            Retry
          </button>
        </div>
      )}
      {!data && !error && (
        <div
          aria-busy="true"
          aria-label="Loading today’s figures"
          className="h-36 animate-pulse rounded-2xl bg-admin-gray-100"
        />
      )}
      {data && (
        <div className="grid grid-cols-1 gap-gutter-md sm:grid-cols-2 xl:grid-cols-4">
          <Card
            label="Confirmed today"
            icon={<BadgeCheck className="h-5 w-5 text-admin-gray-900" aria-hidden="true" />}
            value={count(data.confirmedBookings, 'booking')}
          >
            <span>{count(data.confirmedSeats, 'traveller')}</span>
          </Card>
          {data.money ? (
            <Card
              label="Received today"
              icon={<IndianRupee className="h-5 w-5 text-success" aria-hidden="true" />}
              value={rupees(data.money.collectedTodayPaise - data.money.refundedTodayPaise)}
            >
              <span>
                This month{' '}
                {rupees(data.money.collectedMonthPaise - data.money.refundedMonthPaise)}, after{' '}
                {rupees(data.money.refundedMonthPaise)} refunds
              </span>
              <span className={data.balanceDueInr > 0 ? 'text-warning' : undefined}>
                {formatInr(data.balanceDueInr)} still due from {count(data.bookingsOwing, 'booking')}
              </span>
            </Card>
          ) : (
            <Card
              label="Balance to collect"
              icon={<IndianRupee className="h-5 w-5 text-warning" aria-hidden="true" />}
              value={formatInr(data.balanceDueInr)}
            >
              <span>from {count(data.bookingsOwing, 'booking')}</span>
            </Card>
          )}
          <Card
            label={`Seats sold, next ${data.occupancyDays} days`}
            icon={<Armchair className="h-5 w-5 text-admin-green-700" aria-hidden="true" />}
            value={data.capacity > 0 ? `${occupancy}%` : 'No seats'}
          >
            <span>
              {data.bookedSeats} of {data.capacity} seats, {count(data.departures, 'departure')}
            </span>
          </Card>
          <Card
            label="College and company groups"
            icon={<UsersRound className="h-5 w-5 text-admin-green-700" aria-hidden="true" />}
            value={count(data.groups.openEnquiries, 'open enquiry', 'open enquiries')}
          >
            <span>{count(data.groups.people, 'person', 'people')} asked about</span>
            <span>
              {count(data.groups.quotesWaiting, 'quote')} waiting,{' '}
              {formatInr(data.groups.quotesValueInr)}
            </span>
          </Card>
        </div>
      )}
    </section>
  );
}
