import { Settings } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { fetchDepartures } from '../../../services/departuresApi';
import type { AdminTrip } from '../../../types/admin';
import type { DepartureSummaryResponse, DepartureView } from '../../../types/departures';
import type { AdminRoleCapabilities, AdminTabKey } from '../../../utils/adminRoles';
import { AttentionList } from '../AttentionList';
import { DepartureDetail } from './DepartureDetail';
import { DepartureList } from './DepartureList';
import { OperationsSettingsEditor } from './OperationsSettingsEditor';

interface AdminDeparturesSectionProps {
  batchId: string | null;
  onOpenBatch: (batchId: string | null) => void;
  getToken: () => Promise<string | null>;
  capabilities: AdminRoleCapabilities;
  trips: AdminTrip[];
  onBookingsStale?: () => void;
  onOpenBooking?: (bookingId: string) => void;
  onOpenBatches?: () => void;
  role?: string;
  allowedTabs?: AdminTabKey[];
  onOpenAttention?: (tab: AdminTabKey, batchId?: string | null) => void;
}

export function AdminDeparturesSection({
  batchId,
  onOpenBatch,
  getToken,
  capabilities,
  onBookingsStale,
  onOpenBooking,
  onOpenBatches,
  role,
  allowedTabs,
  onOpenAttention,
}: AdminDeparturesSectionProps) {
  const [view, setView] = useState<DepartureView>('upcoming');
  const [departures, setDepartures] = useState<DepartureSummaryResponse[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);

  const canEditOperationsSettings = role === 'super_admin' || role === 'operations_manager';
  const showLeaderAttention = role === 'trek_leader';

  const loadList = useCallback(
    async (signal?: AbortSignal) => {
      setIsLoading(true);
      setError(null);
      try {
        const token = await getToken();
        if (!token) throw new Error('Session expired. Please sign in again.');
        const rows = await fetchDepartures(token, view, signal);
        setDepartures(rows);
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setError(err instanceof Error ? err.message : 'Unable to load departures.');
      } finally {
        if (!signal?.aborted) setIsLoading(false);
      }
    },
    [getToken, view],
  );

  useEffect(() => {
    if (batchId) return;
    const controller = new AbortController();
    void loadList(controller.signal);
    return () => controller.abort();
  }, [batchId, loadList]);

  if (batchId) {
    return (
      <DepartureDetail
        batchId={batchId}
        onBack={() => onOpenBatch(null)}
        getToken={getToken}
        capabilities={capabilities}
        onBookingsStale={onBookingsStale}
        onOpenBooking={onOpenBooking}
        onOpenBatches={onOpenBatches}
      />
    );
  }

  return (
    <section aria-labelledby="departures-heading" className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 id="departures-heading" className="font-admin-sans text-xl font-bold text-admin-gray-900">
            Departures
          </h2>
          <p className="text-sm text-admin-gray-500">
            Readiness checklists, pickup rosters, logistics, and field check-in.
          </p>
        </div>
        {canEditOperationsSettings && (
          <button
            type="button"
            aria-expanded={settingsOpen}
            onClick={() => setSettingsOpen((open) => !open)}
            className="inline-flex min-h-[44px] w-full sm:w-auto items-center justify-center gap-2 rounded-xl border border-admin-gray-300 bg-white px-4 text-sm font-semibold text-admin-gray-800 hover:border-admin-green-700 hover:text-admin-green-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-admin-green-600"
          >
            <Settings className="h-4 w-4" aria-hidden="true" />
            <span>Checklist &amp; alert settings</span>
          </button>
        )}
      </div>

      {settingsOpen && canEditOperationsSettings && (
        <OperationsSettingsEditor
          getToken={getToken}
          canEditExpenseThreshold={role === 'super_admin'}
          onSaved={() => void loadList()}
        />
      )}

      {showLeaderAttention && (
        <AttentionList
          getToken={getToken}
          allowedTabs={allowedTabs}
          onOpen={(tab, targetBatchId) => {
            if (onOpenAttention) onOpenAttention(tab, targetBatchId);
            else if (tab === 'departures' && targetBatchId) onOpenBatch(targetBatchId);
          }}
        />
      )}

      <DepartureList
        departures={departures}
        view={view}
        onViewChange={setView}
        onOpenBatch={(id) => onOpenBatch(id)}
        isLoading={isLoading}
        error={error}
        onRetry={() => void loadList()}
      />
    </section>
  );
}
