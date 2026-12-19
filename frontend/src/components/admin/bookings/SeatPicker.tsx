import type { AdminBookingSummary } from '../../../types/admin';
import type { SeatChoice } from '../../../types/bookingChanges';
import { INSIGHT_INPUT, INSIGHT_LABEL } from '../insights/InsightParts';

interface SeatPickerProps {
  booking: AdminBookingSummary;
  value: SeatChoice;
  onChange: (value: SeatChoice) => void;
  legend: string;
}

/** Choose people by name, plus any seats that have no name yet. */
export function SeatPicker({ booking, value, onChange, legend }: SeatPickerProps) {
  const travelers = booking.travelers ?? [];
  const unnamed = Math.max(0, booking.seatCount - travelers.length);
  return (
    <fieldset className="flex flex-col gap-1">
      <legend className="mb-1 text-sm font-semibold text-admin-gray-900">{legend}</legend>
      {travelers.map((t) => {
        const checkedIn = Boolean(t.checkedInAt);
        return (
          <label
            key={t.id}
            className="flex min-h-[44px] items-center gap-3 text-sm text-admin-gray-900"
          >
            <input
              type="checkbox"
              disabled={checkedIn}
              checked={value.travelerIds.includes(t.id)}
              onChange={(e) =>
                onChange({
                  ...value,
                  travelerIds: e.target.checked
                    ? [...value.travelerIds, t.id]
                    : value.travelerIds.filter((id) => id !== t.id),
                })
              }
              className="h-5 w-5 shrink-0 rounded border-admin-gray-300 text-admin-green-700 disabled:opacity-50"
            />
            <span className="min-w-0 break-words">
              {t.fullName}
              {checkedIn && <span className="text-admin-gray-500"> (checked in)</span>}
            </span>
          </label>
        );
      })}
      {unnamed > 0 && (
        <label className="mt-1 flex flex-col gap-1">
          <span className={INSIGHT_LABEL}>Seats without a name yet (up to {unnamed})</span>
          <input
            type="number"
            inputMode="numeric"
            min={0}
            max={unnamed}
            value={value.unnamedSeats}
            onChange={(e) =>
              onChange({
                ...value,
                unnamedSeats: Math.min(unnamed, Math.max(0, Math.trunc(Number(e.target.value)) || 0)),
              })
            }
            className={INSIGHT_INPUT}
          />
        </label>
      )}
    </fieldset>
  );
}
