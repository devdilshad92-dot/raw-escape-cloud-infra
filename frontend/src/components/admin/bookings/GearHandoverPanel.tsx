import { useCallback } from 'react';
import { useAdminAction } from '../../../hooks/useAdminAction';
import { useAdminResource } from '../../../hooks/useAdminResource';
import { fetchGearStatus, setGearStatus } from '../../../services/bookingChangesApi';
import type { GearStatus } from '../../../types/bookingChanges';
import { Alert, INSIGHT_INPUT } from '../insights/InsightParts';

const RENT: Array<[GearStatus, string]> = [
  ['NOT_ISSUED', 'Not handed over'],
  ['ISSUED', 'With the customer'],
  ['RETURNED', 'Returned'],
];
const BUY: Array<[GearStatus, string]> = [
  ['NOT_ISSUED', 'Not handed over'],
  ['DELIVERED', 'Delivered'],
];

export function GearHandoverPanel({
  bookingId,
  getToken,
}: {
  bookingId: string;
  getToken: () => Promise<string | null>;
}) {
  const load = useCallback(
    (token: string, signal?: AbortSignal) => fetchGearStatus(token, bookingId, signal),
    [bookingId],
  );
  const { data, setData, error } = useAdminResource(getToken, load);
  const action = useAdminAction(getToken);
  if (error) return <Alert>{error}</Alert>;
  if (!data || data.length === 0) return null;
  return (
    <section aria-label="Gear handover" className="studio-card flex flex-col gap-3">
      <h3 className="text-sm font-semibold text-admin-gray-900">Gear handover</h3>
      {action.error && <Alert>{action.error}</Alert>}
      {data.map((line) => {
        const options = line.mode === 'BUY' ? BUY : RENT;
        return (
          <label
            key={`${line.itemId}:${line.mode}`}
            className="grid grid-cols-1 gap-1 text-sm sm:grid-cols-2 sm:items-center"
          >
            <span className="text-admin-gray-900">
              {line.name} × {line.quantity} ({line.mode === 'BUY' ? 'bought' : 'rented'})
            </span>
            <select
              disabled={action.busy}
              value={line.status ?? ''}
              onChange={(e) =>
                void action.run(async (token) =>
                  setData(
                    await setGearStatus(token, bookingId, {
                      itemId: line.itemId,
                      mode: line.mode,
                      status: e.target.value as GearStatus,
                    }),
                  ),
                )
              }
              className={INSIGHT_INPUT}
            >
              {!line.status && (
                <option value="" disabled>
                  Not recorded
                </option>
              )}
              {options.map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
        );
      })}
    </section>
  );
}
