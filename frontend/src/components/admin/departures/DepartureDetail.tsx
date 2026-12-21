import { AlertTriangle, ArrowLeft, CheckCircle2, FileDown, RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { downloadBookingsExport } from '../../../services/adminCmsApi';
import { fetchDepartureDetail } from '../../../services/departuresApi';
import type { DepartureDetailResponse } from '../../../types/departures';
import type { AdminRoleCapabilities } from '../../../utils/adminRoles';
import { saveBlob } from '../../../utils/download';
import { formatInr } from '../../../utils/tripPackages';
import { AdminBatchLedgerDrawer } from '../AdminFinancePnlPanel';
import { CostPlanPanel } from '../insights/CostPlanPanel';
import { LeaderSuggestions } from '../insights/LeaderSuggestions';
import { DepartureIncidents } from './DepartureIncidents';
import { DepartureLogistics } from './DepartureLogistics';
import { DepartureRoster } from './DepartureRoster';
import { ReadinessChecklist } from './ReadinessChecklist';
import { SeatHoldsPanel } from './SeatHoldsPanel';
import { TransportAndRooms } from './TransportAndRooms';

interface DepartureDetailProps {
  batchId: string;
  onBack: () => void;
  getToken: () => Promise<string | null>;
  capabilities: AdminRoleCapabilities;
  onBookingsStale?: () => void;
  onOpenBooking?: (bookingId: string) => void;
  onOpenBatches?: () => void;
}

type DetailTab = 'roster' | 'checklist' | 'logistics' | 'transport' | 'incidents' | 'money';

function formatDateRange(startDate: string, endDate: string): string {
  const fmt = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
  const s = new Date(`${startDate}T00:00:00`);
  const e = new Date(`${endDate}T00:00:00`);
  if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime())) return `${startDate} – ${endDate}`;
  return startDate === endDate ? fmt.format(s) : `${fmt.format(s)} – ${fmt.format(e)}`;
}

export function DepartureDetail({
  batchId,
  onBack,
  getToken,
  capabilities,
  onBookingsStale,
  onOpenBooking,
  onOpenBatches,
}: DepartureDetailProps) {
  const [departure, setDeparture] = useState<DepartureDetailResponse | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<DetailTab>('roster');
  const [isExporting, setIsExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [isLedgerOpen, setIsLedgerOpen] = useState(false);
  const [incidentsOpened, setIncidentsOpened] = useState(false);
  const [logisticsDirty, setLogisticsDirty] = useState(false);
  const [costPlanDirty, setCostPlanDirty] = useState(false);
  const [moneyOpened, setMoneyOpened] = useState(false);
  const [ledgerVersion, setLedgerVersion] = useState(0);

  const load = useCallback(
    async (signal?: AbortSignal) => {
      setIsLoading(true);
      setError(null);
      try {
        const token = await getToken();
        if (!token) throw new Error('Session expired. Please sign in again.');
        const data = await fetchDepartureDetail(token, batchId, signal);
        setDeparture(data);
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setError(err instanceof Error ? err.message : 'Unable to load departure.');
      } finally {
        if (!signal?.aborted) setIsLoading(false);
      }
    },
    [batchId, getToken],
  );

  useEffect(() => {
    setActiveTab('roster');
    setIncidentsOpened(false);
    setMoneyOpened(false);
    setCostPlanDirty(false);
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  const handleBack = () => {
    if (
      (logisticsDirty || costPlanDirty) &&
      !window.confirm('You have unsaved changes on this departure. Leave it?')
    ) {
      return;
    }
    onBack();
  };

  const handleDownloadManifest = async () => {
    if (isExporting) return;
    setIsExporting(true);
    setExportError(null);
    try {
      const token = await getToken();
      if (!token) throw new Error('Session expired. Please sign in again.');
      const blob = await downloadBookingsExport(token, 'pdf', { batchId });
      saveBlob(blob, `manifest-${departure?.batchCode ?? batchId}.pdf`);
    } catch (err) {
      setExportError(err instanceof Error ? err.message : 'Unable to download manifest.');
    } finally {
      setIsExporting(false);
    }
  };

  const handleMutated = async () => {
    await load();
    onBookingsStale?.();
  };

  if (isLoading && !departure) {
    return (
      <div
        aria-busy="true"
        aria-label="Loading departure"
        className="h-64 rounded-2xl border border-admin-gray-200 bg-white animate-pulse"
      />
    );
  }

  if (error && !departure) {
    return (
      <div className="studio-card flex flex-col items-start gap-4">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex min-h-[44px] items-center gap-2 text-sm font-semibold text-admin-green-700"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          <span>Back to departures</span>
        </button>
        <div
          role="alert"
          className="flex w-full flex-wrap items-center justify-between gap-3 rounded-xl border border-error-container bg-error-container/30 p-4 text-sm text-danger-ink"
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void load()}
            className="min-h-[44px] rounded-lg border border-danger-ink/30 bg-white px-4 font-semibold"
          >
            Retry
          </button>
        </div>
      </div>
    );
  }

  if (!departure) return null;

  const hasMoney = departure.finance !== null;
  const openIncidentCount = departure.openIncidentCount ?? 0;
  const tabs: Array<{ id: DetailTab; label: string }> = [
    { id: 'roster', label: 'Roster' },
    { id: 'checklist', label: 'Checklist' },
    { id: 'logistics', label: 'Logistics' },
    ...(capabilities.canToggleFieldOps
      ? [
          { id: 'transport' as const, label: 'Transport & rooms' },
          {
            id: 'incidents' as const,
            label: openIncidentCount > 0 ? `Incidents (${openIncidentCount})` : 'Incidents',
          },
        ]
      : []),
    ...(hasMoney ? [{ id: 'money' as const, label: 'Money' }] : []),
  ];
  const safeTab = tabs.some((t) => t.id === activeTab) ? activeTab : 'roster';

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex flex-col gap-2">
          <button
            type="button"
            onClick={handleBack}
            className="inline-flex min-h-[44px] w-fit items-center gap-1.5 text-sm font-semibold text-admin-green-700 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-admin-green-600"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            <span>Back to departures</span>
          </button>
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className="font-admin-sans text-xl font-bold text-admin-gray-900 sm:text-2xl">
              {departure.tripTitle}
            </h2>
            <span className="font-mono text-xs text-admin-gray-500">{departure.batchCode}</span>
            {departure.blocked ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-error-container px-2.5 py-0.5 font-mono text-[11px] font-semibold uppercase text-danger-ink">
                <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                Not ready
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 rounded-full bg-admin-green-100 px-2.5 py-0.5 font-mono text-[11px] font-semibold uppercase text-admin-green-700">
                <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                Ready
              </span>
            )}
            {(departure.blockedSeats ?? 0) > 0 && (
              <span className="inline-flex items-center rounded-full bg-admin-gold-50 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-admin-gold-800">
                {departure.blockedSeats} held back
              </span>
            )}
            {departure.bookingClosed && (
              <span className="inline-flex items-center rounded-full bg-admin-gray-100 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-admin-gray-700">
                Online closed
              </span>
            )}
          </div>
          <p className="text-sm text-admin-gray-600">
            {formatDateRange(departure.startDate, departure.endDate)}
            {departure.coordinatorName ? ` · Leader: ${departure.coordinatorName}` : ' · Leader unassigned'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={isExporting}
            onClick={() => void handleDownloadManifest()}
            className="inline-flex min-h-[44px] flex-1 sm:flex-none items-center justify-center gap-2 rounded-xl border border-admin-gray-300 bg-white px-4 text-sm font-semibold text-admin-gray-800 hover:border-admin-green-700 hover:text-admin-green-800 disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-admin-green-600"
          >
            <FileDown className="h-4 w-4" aria-hidden="true" />
            <span>{isExporting ? 'Downloading…' : 'Manifest PDF'}</span>
          </button>
          <button
            type="button"
            disabled={isLoading}
            onClick={() => void load()}
            className="inline-flex min-h-[44px] flex-1 sm:flex-none items-center justify-center gap-2 rounded-xl border border-admin-gray-300 bg-white px-4 text-sm font-semibold text-admin-gray-800 hover:border-admin-green-700 hover:text-admin-green-800 disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-admin-green-600"
          >
            <RefreshCw className={`h-4 w-4 ${isLoading ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {exportError && (
        <p role="alert" className="rounded-xl border border-error-container bg-error-container/30 px-4 py-2.5 text-sm text-danger-ink">
          {exportError}
        </p>
      )}
      {error && (
        <p role="alert" className="rounded-xl border border-error-container bg-error-container/30 px-4 py-2.5 text-sm text-danger-ink">
          {error}
        </p>
      )}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-2xl border border-admin-gray-200 bg-white p-3 sm:p-4">
          <p className="font-mono text-[11px] uppercase tracking-[0.06em] text-admin-gray-500">Seats</p>
          <p className="mt-0.5 font-admin-sans text-xl sm:mt-1 sm:text-2xl font-bold text-admin-gray-900 tabular-nums">
            {departure.bookedSeats}/{departure.totalSeats}
          </p>
        </div>
        <div className="rounded-2xl border border-admin-gray-200 bg-white p-3 sm:p-4">
          <p className="font-mono text-[11px] uppercase tracking-[0.06em] text-admin-gray-500">Checked in</p>
          <p className="mt-0.5 font-admin-sans text-xl sm:mt-1 sm:text-2xl font-bold text-admin-gray-900 tabular-nums">
            {departure.checkedInCount}/{departure.activeSeats || departure.bookedSeats}
          </p>
        </div>
        <div className="rounded-2xl border border-admin-gray-200 bg-white p-3 sm:p-4">
          <p className="font-mono text-[11px] uppercase tracking-[0.06em] text-admin-gray-500">Balance due</p>
          <p
            className={`mt-0.5 font-admin-sans text-xl sm:mt-1 sm:text-2xl font-bold tabular-nums ${
              departure.balanceDueInr > 0 ? 'text-warning' : 'text-admin-gray-900'
            }`}
          >
            {formatInr(departure.balanceDueInr)}
          </p>
        </div>
        <div className="rounded-2xl border border-admin-gray-200 bg-white p-3 sm:p-4">
          <p className="font-mono text-[11px] uppercase tracking-[0.06em] text-admin-gray-500">Readiness</p>
          <p
            className={`mt-0.5 font-admin-sans text-xl sm:mt-1 sm:text-2xl font-bold tabular-nums ${
              departure.blocked ? 'text-danger-ink' : 'text-admin-green-700'
            }`}
          >
            {departure.readinessPercent}%
          </p>
        </div>
      </div>

      <div
        role="tablist"
        aria-label="Departure sections"
        className="flex w-full sm:w-fit max-w-full gap-1 overflow-x-auto rounded-full border border-admin-gray-200 bg-white p-1"
      >
        {tabs.map((tab) => (
          <button
            key={tab.id}
            id={`dep-tab-${tab.id}`}
            type="button"
            role="tab"
            aria-selected={safeTab === tab.id}
            aria-controls={`dep-panel-${tab.id}`}
            onClick={() => {
              setActiveTab(tab.id);
              if (tab.id === 'incidents') setIncidentsOpened(true);
              if (tab.id === 'money') setMoneyOpened(true);
            }}
            className={`min-h-[44px] shrink-0 rounded-full px-4 text-sm font-semibold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-admin-green-600 ${
              safeTab === tab.id
                ? 'bg-admin-green-700 text-white'
                : 'text-admin-gray-600 hover:text-admin-gray-900'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      <div
        id="dep-panel-roster"
        role="tabpanel"
        aria-labelledby="dep-tab-roster"
        className={safeTab === 'roster' ? 'flex flex-col gap-5' : 'hidden'}
      >
        <DepartureRoster
          departure={departure}
          canToggleFieldOps={capabilities.canToggleFieldOps}
          canRecordBalance={capabilities.canRecordBalancePayments}
          canMessage={capabilities.canUseMessageTemplates}
          getToken={getToken}
          onMutated={handleMutated}
          onOpenBooking={onOpenBooking}
        />
        {(capabilities.canManageBatches || capabilities.canViewBilling) && (
          <SeatHoldsPanel
            batchId={departure.batchId}
            getToken={getToken}
            canManage={capabilities.canManageBatches}
            onChanged={() => void handleMutated()}
          />
        )}
      </div>

      <div
        id="dep-panel-checklist"
        role="tabpanel"
        aria-labelledby="dep-tab-checklist"
        className={safeTab === 'checklist' ? '' : 'hidden'}
      >
        <ReadinessChecklist
          departure={departure}
          canToggleManual={capabilities.canToggleFieldOps}
          getToken={getToken}
          onUpdated={setDeparture}
          onFix={(fix) =>
            setActiveTab(
              fix === 'leader' ? 'logistics' : fix,
            )
          }
        />
      </div>

      <div
        id="dep-panel-logistics"
        role="tabpanel"
        aria-labelledby="dep-tab-logistics"
        className={safeTab === 'logistics' ? 'flex flex-col gap-5' : 'hidden'}
      >
        {safeTab === 'logistics' && capabilities.canViewFollowUps && (
          <LeaderSuggestions
            batchId={departure.batchId}
            getToken={getToken}
            onOpenBatches={onOpenBatches}
          />
        )}
        <DepartureLogistics
          departure={departure}
          canEdit={capabilities.canManageBatches}
          getToken={getToken}
          onSaved={setDeparture}
          onDirtyChange={setLogisticsDirty}
        />
      </div>

      {capabilities.canToggleFieldOps && (
        <div
          id="dep-panel-transport"
          role="tabpanel"
          aria-labelledby="dep-tab-transport"
          className={safeTab === 'transport' ? '' : 'hidden'}
        >
          <TransportAndRooms
            departure={departure}
            canManageResources={capabilities.canManageBatches}
            canAssign={capabilities.canToggleFieldOps}
            getToken={getToken}
            onMutated={handleMutated}
          />
        </div>
      )}

      {capabilities.canToggleFieldOps && (
        <div
          id="dep-panel-incidents"
          role="tabpanel"
          aria-labelledby="dep-tab-incidents"
          className={safeTab === 'incidents' ? '' : 'hidden'}
        >
          {/* Loaded on first open, then kept so a half-written report survives tab changes. */}
          {incidentsOpened && (
            <DepartureIncidents
              departure={departure}
              canResolve={capabilities.canResolveIncidents}
              getToken={getToken}
              onCountChanged={handleMutated}
            />
          )}
        </div>
      )}

      {hasMoney && departure.finance && (
        <div
          id="dep-panel-money"
          role="tabpanel"
          aria-labelledby="dep-tab-money"
          className={safeTab === 'money' ? 'flex flex-col gap-5' : 'hidden'}
        >
          <div className="studio-card flex flex-col gap-5">
            <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
              <div>
                <p className="font-mono text-[11px] uppercase tracking-[0.06em] text-admin-gray-500">
                  Collected
                </p>
                <p className="mt-1 font-admin-sans text-xl font-bold text-admin-gray-900 tabular-nums">
                  {formatInr(Math.round(departure.finance.collectedPaise / 100))}
                </p>
              </div>
              <div>
                <p className="font-mono text-[11px] uppercase tracking-[0.06em] text-admin-gray-500">
                  Refunded
                </p>
                <p className="mt-1 font-admin-sans text-xl font-bold text-admin-gray-900 tabular-nums">
                  {formatInr(Math.round(departure.finance.refundedPaise / 100))}
                </p>
              </div>
              <div>
                <p className="font-mono text-[11px] uppercase tracking-[0.06em] text-admin-gray-500">
                  Expenses
                </p>
                <p className="mt-1 font-admin-sans text-xl font-bold text-admin-gray-900 tabular-nums">
                  {formatInr(Math.round(departure.finance.expensePaise / 100))}
                </p>
              </div>
              <div>
                <p className="font-mono text-[11px] uppercase tracking-[0.06em] text-admin-gray-500">
                  Profit
                </p>
                <p
                  className={`mt-1 font-admin-sans text-xl font-bold tabular-nums ${
                    departure.finance.netProfitPaise < 0 ? 'text-danger-ink' : 'text-admin-green-700'
                  }`}
                >
                  {formatInr(Math.round(departure.finance.netProfitPaise / 100))}
                </p>
              </div>
            </div>
            <div>
              <button
                type="button"
                onClick={() => setIsLedgerOpen(true)}
                className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-admin-green-700 bg-white px-5 text-sm font-semibold text-admin-green-800 hover:bg-admin-green-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-admin-green-600"
              >
                Open batch ledger
              </button>
            </div>
          </div>
          {moneyOpened && (
            <CostPlanPanel
              batchId={departure.batchId}
              getToken={getToken}
              refreshKey={ledgerVersion}
              onDirtyChange={setCostPlanDirty}
            />
          )}
        </div>
      )}

      {isLedgerOpen && hasMoney && (
        <AdminBatchLedgerDrawer
          getToken={getToken}
          batchId={departure.batchId}
          title={`${departure.tripTitle} · ${departure.batchCode}`}
          onClose={() => setIsLedgerOpen(false)}
          onChanged={() => {
            setLedgerVersion((v) => v + 1);
            void load();
          }}
          canManageMargins={capabilities.canManageOverheads}
          canEditLedger={capabilities.canManageExpenses}
        />
      )}
    </div>
  );
}
