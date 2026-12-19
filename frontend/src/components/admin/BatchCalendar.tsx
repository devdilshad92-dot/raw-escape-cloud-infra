import { AlertTriangle, ChevronLeft, ChevronRight } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { AdminBatch, AdminTrip } from '../../types/admin';
import { todayIst } from '../../utils/batchLifecycle';

interface BatchCalendarProps {
  batches: AdminBatch[];
  trips: AdminTrip[];
  onOpenDeparture?: (batchId: string) => void;
}

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const MAX_VISIBLE_PER_DAY = 3;

function toIsoDate(year: number, monthIndex: number, day: number): string {
  const m = String(monthIndex + 1).padStart(2, '0');
  const d = String(day).padStart(2, '0');
  return `${year}-${m}-${d}`;
}

function parseYearMonth(isoDate: string): { year: number; month: number } {
  const [y, m] = isoDate.split('-').map(Number);
  if (!y || !m) {
    const now = new Date();
    return { year: now.getFullYear(), month: now.getMonth() };
  }
  return { year: y, month: m - 1 };
}

function isSoldOut(batch: AdminBatch): boolean {
  return batch.status === 'FULL' || batch.bookedSeats >= batch.totalSeats;
}

export function BatchCalendar({ batches, trips, onOpenDeparture }: BatchCalendarProps) {
  const today = todayIst();
  const initialYm = parseYearMonth(today);
  const [year, setYear] = useState(initialYm.year);
  const [month, setMonth] = useState(initialYm.month);
  const [expandedDates, setExpandedDates] = useState<Set<string>>(() => new Set());

  const tripTitleMap = useMemo(() => new Map(trips.map((t) => [t.id, t.title])), [trips]);

  const monthLabel = useMemo(
    () =>
      new Intl.DateTimeFormat('en-IN', { month: 'long', year: 'numeric' }).format(
        new Date(year, month, 1),
      ),
    [year, month],
  );

  const daysInMonth = new Date(year, month + 1, 0).getDate();
  // Convert JS Sunday=0..Saturday=6 into Monday=0..Sunday=6.
  const leadingBlanks = (new Date(year, month, 1).getDay() + 6) % 7;

  const calendarDays = useMemo(() => {
    const days: Array<{ iso: string; day: number; batches: AdminBatch[] }> = [];
    for (let day = 1; day <= daysInMonth; day += 1) {
      const iso = toIsoDate(year, month, day);
      const active = batches
        .filter((b) => b.startDate <= iso && b.endDate >= iso && b.status !== 'CANCELLED')
        .sort((a, b) => a.startDate.localeCompare(b.startDate));
      days.push({ iso, day, batches: active });
    }
    return days;
  }, [batches, year, month, daysInMonth]);

  const agendaDays = useMemo(
    () => calendarDays.filter((d) => d.batches.length > 0),
    [calendarDays],
  );

  const shiftMonth = (delta: number) => {
    const next = new Date(year, month + delta, 1);
    setYear(next.getFullYear());
    setMonth(next.getMonth());
    setExpandedDates(new Set());
  };

  const goToday = () => {
    const ym = parseYearMonth(today);
    setYear(ym.year);
    setMonth(ym.month);
    setExpandedDates(new Set());
  };

  const toggleExpand = (iso: string) => {
    setExpandedDates((prev) => {
      const next = new Set(prev);
      if (next.has(iso)) next.delete(iso);
      else next.add(iso);
      return next;
    });
  };

  const renderBatchChip = (batch: AdminBatch) => {
    const title = tripTitleMap.get(batch.tripId) ?? batch.batchCode;
    const soldOut = isSoldOut(batch);
    const leaderMissing = !batch.coordinatorAdminId;
    const content = (
      <>
        <span className="block truncate font-semibold text-admin-gray-900">{title}</span>
        <span className="flex flex-wrap items-center gap-1 font-mono text-[11px] text-admin-gray-600 tabular-nums">
          <span>
            {batch.bookedSeats}/{batch.totalSeats}
          </span>
          {soldOut && (
            <span className="rounded bg-error-container px-1 font-semibold uppercase text-danger-ink">
              SOLD OUT
            </span>
          )}
          {(batch.blockedSeats ?? 0) > 0 && (
            <span className="rounded bg-admin-gold-50 px-1 font-semibold text-admin-gold-800">
              {batch.blockedSeats} held back
            </span>
          )}
          {batch.bookingClosed && (
            <span className="rounded bg-admin-gray-100 px-1 font-semibold text-admin-gray-700">
              Online closed
            </span>
          )}
          {leaderMissing && (
            <span
              className="inline-flex items-center gap-0.5 rounded bg-warning-container px-1 font-semibold text-warning"
              title="Leader missing"
            >
              <AlertTriangle className="h-3 w-3" aria-hidden="true" />
              No leader
            </span>
          )}
        </span>
      </>
    );

    const cls = `flex w-full flex-col gap-0.5 rounded-lg border px-2 py-1.5 text-left text-xs transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-admin-green-600 ${
      soldOut
        ? 'border-error-container bg-error-container/30 hover:bg-error-container/50'
        : 'border-admin-green-200 bg-admin-green-50 hover:bg-admin-green-100'
    }`;

    if (onOpenDeparture) {
      return (
        <button
          key={batch.id}
          type="button"
          onClick={() => onOpenDeparture(batch.id)}
          className={`${cls} min-h-[44px] sm:min-h-0`}
        >
          {content}
        </button>
      );
    }
    return (
      <div key={batch.id} className={cls}>
        {content}
      </div>
    );
  };

  const agendaDateFmt = new Intl.DateTimeFormat('en-IN', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  });

  return (
    <div className="flex flex-col gap-4" data-testid="batch-calendar">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-admin-display text-lg font-semibold text-admin-gray-900">
          {monthLabel}
        </h3>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            aria-label="Previous month"
            onClick={() => shiftMonth(-1)}
            className="inline-flex h-[44px] w-[44px] items-center justify-center rounded-lg border border-admin-gray-300 bg-white text-admin-gray-800 hover:bg-admin-gray-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-admin-green-600"
          >
            <ChevronLeft className="h-4 w-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={goToday}
            className="min-h-[44px] rounded-lg border border-admin-gray-300 bg-white px-3.5 text-sm font-semibold text-admin-gray-800 hover:bg-admin-gray-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-admin-green-600"
          >
            Today
          </button>
          <button
            type="button"
            aria-label="Next month"
            onClick={() => shiftMonth(1)}
            className="inline-flex h-[44px] w-[44px] items-center justify-center rounded-lg border border-admin-gray-300 bg-white text-admin-gray-800 hover:bg-admin-gray-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-admin-green-600"
          >
            <ChevronRight className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Phone (<640px): agenda list grouped by date */}
      <div className="flex flex-col gap-3 sm:hidden" data-testid="batch-calendar-agenda">
        {agendaDays.length === 0 ? (
          <p className="rounded-xl border border-admin-gray-200 bg-admin-gray-50 p-4 text-center text-sm text-admin-gray-600">
            No batches in {monthLabel}.
          </p>
        ) : (
          agendaDays.map((entry) => {
            const isToday = entry.iso === today;
            const d = new Date(`${entry.iso}T00:00:00`);
            const expanded = expandedDates.has(entry.iso);
            const shown = expanded ? entry.batches : entry.batches.slice(0, MAX_VISIBLE_PER_DAY);
            const extra = entry.batches.length - shown.length;
            return (
              <div
                key={entry.iso}
                className={`rounded-xl border p-3 ${
                  isToday ? 'border-admin-green-600 bg-admin-green-50/40' : 'border-admin-gray-200 bg-white'
                }`}
              >
                <div className="mb-2 flex items-center justify-between gap-2">
                  <h4 className="text-sm font-semibold text-admin-gray-900">
                    {Number.isNaN(d.getTime()) ? entry.iso : agendaDateFmt.format(d)}
                  </h4>
                  {isToday && (
                    <span className="rounded-full bg-admin-green-700 px-2 py-0.5 font-mono text-[10px] font-semibold uppercase text-white">
                      Today
                    </span>
                  )}
                </div>
                <div className="flex flex-col gap-1.5">
                  {shown.map(renderBatchChip)}
                  {extra > 0 && (
                    <button
                      type="button"
                      onClick={() => toggleExpand(entry.iso)}
                      className="min-h-[44px] rounded-lg border border-dashed border-admin-gray-300 text-xs font-semibold text-admin-green-700"
                    >
                      +{extra} more
                    </button>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Desktop/tablet (>=640px): Monday-first CSS grid */}
      <div className="hidden sm:block" data-testid="batch-calendar-grid">
        <div className="grid grid-cols-7 gap-1 pb-1">
          {WEEKDAYS.map((wd) => (
            <div
              key={wd}
              className="px-2 py-1 text-center font-mono text-[11px] font-semibold uppercase tracking-[0.06em] text-admin-gray-500"
            >
              {wd}
            </div>
          ))}
        </div>
        <div className="grid grid-cols-7 gap-1">
          {Array.from({ length: leadingBlanks }, (_, idx) => (
            <div
              key={`blank-${idx}`}
              aria-hidden="true"
              className="min-h-[96px] rounded-xl border border-transparent bg-admin-gray-50/60"
            />
          ))}
          {calendarDays.map((entry) => {
            const isToday = entry.iso === today;
            const expanded = expandedDates.has(entry.iso);
            const shown = expanded ? entry.batches : entry.batches.slice(0, MAX_VISIBLE_PER_DAY);
            const extra = entry.batches.length - shown.length;
            return (
              <div
                key={entry.iso}
                data-date={entry.iso}
                className={`flex min-h-[96px] flex-col gap-1 rounded-xl border p-1.5 ${
                  isToday
                    ? 'border-admin-green-600 bg-admin-green-50/40'
                    : 'border-admin-gray-200 bg-white'
                }`}
              >
                <div className="flex items-center justify-between px-1">
                  <span
                    className={`font-mono text-xs tabular-nums ${
                      isToday
                        ? 'font-bold text-admin-green-800'
                        : 'font-medium text-admin-gray-600'
                    }`}
                  >
                    {entry.day}
                  </span>
                  {isToday && (
                    <span className="font-mono text-[10px] font-semibold uppercase text-admin-green-700">
                      Today
                    </span>
                  )}
                </div>
                <div className="flex flex-col gap-1">
                  {shown.map(renderBatchChip)}
                  {extra > 0 && (
                    <button
                      type="button"
                      onClick={() => toggleExpand(entry.iso)}
                      className="min-h-[28px] rounded-md border border-dashed border-admin-gray-300 px-1 text-left font-mono text-[11px] font-semibold text-admin-green-700 hover:bg-admin-green-50"
                    >
                      +{extra} more
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
