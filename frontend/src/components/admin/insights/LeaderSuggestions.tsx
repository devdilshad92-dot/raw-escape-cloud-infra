import { useState } from 'react';
import { errorText, SESSION_EXPIRED } from '../../../hooks/useAdminResource';
import { fetchLeaderSuggestions } from '../../../services/insightsApi';
import type { LeaderSuggestion } from '../../../types/insights';
import { Alert, Badge, Empty, INSIGHT_BTN } from './InsightParts';

interface LeaderSuggestionsProps {
  batchId: string;
  getToken: () => Promise<string | null>;
  onOpenBatches?: () => void;
}

/** Who is free for a departure, and why. Assigning stays a separate, deliberate step. */
export function LeaderSuggestions({ batchId, getToken, onOpenBatches }: LeaderSuggestionsProps) {
  const [rows, setRows] = useState<LeaderSuggestion[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    setBusy(true);
    setError(null);
    try {
      const token = await getToken();
      if (!token) throw new Error(SESSION_EXPIRED);
      setRows(await fetchLeaderSuggestions(token, batchId));
    } catch (err) {
      setError(errorText(err, 'Unable to load leader suggestions.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-label="Leader suggestions" className="studio-card flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 flex-1 basis-48">
          <h3 className="text-sm font-semibold text-admin-gray-900">Who can lead this?</h3>
          <p className="text-sm text-admin-gray-600">
            Checks other departures and time off on these dates.
          </p>
        </div>
        <button type="button" disabled={busy} onClick={() => void load()} className={INSIGHT_BTN}>
          {busy ? 'Checking…' : rows ? 'Check again' : 'Suggest leaders'}
        </button>
      </div>
      {error && <Alert>{error}</Alert>}
      {rows?.length === 0 && <Empty>No active trek leader accounts.</Empty>}
      {rows && rows.length > 0 && (
        <ul className="divide-y divide-admin-gray-100">
          {rows.map((row) => (
            <li key={row.adminId} className="flex items-start justify-between gap-3 py-3">
              <div className="min-w-0">
                <p className="font-semibold text-admin-gray-900">{row.name}</p>
                <p className="text-sm text-admin-gray-600">{row.reasons.join('. ')}</p>
              </div>
              <Badge tone={row.available ? 'good' : 'warn'}>{row.available ? 'Free' : 'Busy'}</Badge>
            </li>
          ))}
        </ul>
      )}
      {rows && rows.length > 0 && onOpenBatches && (
        <button type="button" onClick={onOpenBatches} className={INSIGHT_BTN}>
          Assign in Batches &amp; Capacity
        </button>
      )}
    </section>
  );
}
