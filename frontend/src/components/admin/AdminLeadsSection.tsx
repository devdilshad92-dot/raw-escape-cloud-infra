import { DirectEnquiry } from './DirectEnquiry';
import {
  AlertCircle,
  Calendar,
  Columns3,
  Download,
  FileText,
  Filter,
  List,
  MessageCircle,
  Search,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { useFocusTrap } from '../../hooks/useFocusTrap';
import { exportAdminLeads, fetchAdminLeads, updateAdminLead } from '../../services/adminCmsApi';
import { fetchLeadPriorities } from '../../services/insightsApi';
import type { LeadPriority } from '../../types/insights';
import { fetchTaskAssignees } from '../../services/productivityApi';
import type {
  AdminLead,
  AdminLeadFilters,
  AdminLeadUpdateInput,
  LeadScore,
  LeadStatus,
  AdminTrip,
} from '../../types/admin';
import type { TaskAssigneeOption } from '../../types/productivity';
import { formatDateTimeIst, formatIsoDate, todayIst } from '../../utils/batchLifecycle';
import { saveBlob } from '../../utils/download';
import { DEFAULT_PAGE_SIZE, paginateItems, TablePagination } from './TablePagination';
import { MessageTemplatePicker } from './messaging/MessageTemplatePicker';
import { LeadOrganizationLink } from './organizations/LeadOrganizationLink';

const NO_TRIPS: AdminTrip[] = [];

interface AdminLeadsSectionProps {
  /** Used to write trip names in message templates. */
  trips?: AdminTrip[];
  getToken: () => Promise<string | null>;
  /** Opens the WhatsApp Desk prefilled with this lead (ops roles only). */
  onConvertToDesk?: (lead: AdminLead) => void;
  /** Opens the Quotation editor prefilled with this lead. */
  onCreateQuote?: (lead: AdminLead) => void;
}

type FilterKey =
  | 'ALL'
  | 'HOT'
  | 'WARM'
  | 'MINE'
  | 'UNASSIGNED'
  | 'OVERDUE'
  | 'TODAY'
  | 'NEW'
  | 'CONTACTED'
  | 'QUALIFIED'
  | 'QUOTED'
  | 'CONVERTED';

const FILTERS: { key: FilterKey; label: string; filters: AdminLeadFilters }[] = [
  { key: 'ALL', label: 'All', filters: {} },
  { key: 'MINE', label: 'Mine', filters: { assignee: 'me' } },
  { key: 'UNASSIGNED', label: 'Unassigned', filters: { assignee: 'none' } },
  { key: 'OVERDUE', label: 'Overdue', filters: { followUp: 'overdue' } },
  { key: 'TODAY', label: 'Today', filters: { followUp: 'today' } },
  { key: 'HOT', label: 'Hot', filters: { score: 'HOT' } },
  { key: 'WARM', label: 'Warm', filters: { score: 'WARM' } },
  { key: 'NEW', label: 'New', filters: { status: 'NEW' } },
  { key: 'CONTACTED', label: 'Contacted', filters: { status: 'CONTACTED' } },
  { key: 'QUALIFIED', label: 'Qualified', filters: { status: 'QUALIFIED' } },
  { key: 'QUOTED', label: 'Quoted', filters: { status: 'QUOTED' } },
  { key: 'CONVERTED', label: 'Converted', filters: { status: 'CONVERTED' } },
];

const PIPELINE_STATUSES: LeadStatus[] = [
  'NEW',
  'CONTACTED',
  'QUALIFIED',
  'QUOTED',
  'CONVERTED',
  'CLOSED',
];

const STATUS_LABELS: Record<LeadStatus, string> = {
  NEW: 'New',
  CONTACTED: 'Contacted',
  QUALIFIED: 'Qualified',
  QUOTED: 'Quoted',
  CONVERTED: 'Converted',
  CLOSED: 'Closed',
};

const SCORE_CLASS: Record<LeadScore, string> = {
  HOT: 'bg-error-container text-on-error-container',
  WARM: 'bg-amber-50 text-admin-green-800 border border-amber-200/80',
  LOW: 'bg-admin-gray-100 text-admin-gray-500',
};

const CHANNEL_LABELS: Record<string, string> = {
  WEBSITE_POPUP: 'Website popup',
  ENQUIRE_LINK: '/enquire link',
  SEASON_NOTIFY: 'Season notify',
  INSTAGRAM: 'Instagram DM',
  WHATSAPP: 'WhatsApp DM',
  META_AD: 'Meta ad',
};

const monthFormatter = new Intl.DateTimeFormat('en-IN', { month: 'long' });

function monthName(month: number | null): string | null {
  return month ? monthFormatter.format(new Date(2000, month - 1, 1)) : null;
}

/** wa.me link to the lead's number with a short greeting. */
function leadWhatsAppHref(lead: Pick<AdminLead, 'fullName' | 'phone'>): string {
  const digits = lead.phone.replace(/\D+/g, '');
  const firstName = lead.fullName.split(' ')[0];
  return `https://wa.me/${digits}?text=${encodeURIComponent(`Hi ${firstName}, `)}`;
}

function followUpState(
  lead: Pick<AdminLead, 'followUpOn' | 'status'>,
  today: string,
): 'overdue' | 'today' | null {
  if (!lead.followUpOn) return null;
  if (lead.status === 'CONVERTED' || lead.status === 'CLOSED') return null;
  if (lead.followUpOn < today) return 'overdue';
  if (lead.followUpOn === today) return 'today';
  return null;
}

interface CloseReasonDialogProps {
  lead: AdminLead;
  isBusy: boolean;
  error: string | null;
  onCancel: () => void;
  onConfirm: (reason: string) => void;
}

function CloseReasonDialog({ lead, isBusy, error, onCancel, onConfirm }: CloseReasonDialogProps) {
  const titleId = useId();
  const inputId = useId();
  const ref = useRef<HTMLDivElement>(null);
  const [reason, setReason] = useState(lead.lostReason ?? '');
  useFocusTrap(true, ref, onCancel);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = reason.trim();
    if (!trimmed || isBusy) return;
    onConfirm(trimmed);
  };

  return createPortal(
    <div
      className="admin-studio fixed inset-0 z-[60] flex items-end justify-center bg-admin-gray-900/50 backdrop-blur-sm sm:items-center sm:p-4"
      role="presentation"
      onClick={onCancel}
    >
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        className="w-full overflow-hidden bg-white shadow-2xl sm:max-w-md sm:rounded-2xl sm:border sm:border-admin-gray-200"
      >
        <header className="flex items-start justify-between gap-2 border-b border-admin-gray-200 px-4 py-3.5 sm:px-5">
          <div>
            <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.06em] text-admin-gold-800">
              Close lead
            </p>
            <h3 id={titleId} className="font-headline text-title-md text-admin-gray-900">
              Reason for closing {lead.fullName}
            </h3>
          </div>
          <button
            type="button"
            aria-label="Cancel closing lead"
            onClick={onCancel}
            className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-admin-gray-200 text-admin-gray-700 hover:bg-admin-gray-100"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </header>
        <form onSubmit={handleSubmit} className="space-y-4 p-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:p-5">
          <label htmlFor={inputId} className="block space-y-1.5">
            <span className="text-sm font-medium text-admin-gray-800">Lost / closed reason</span>
            <textarea
              id={inputId}
              required
              rows={3}
              maxLength={200}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g. Budget mismatch, chose another date, no response"
              className="w-full rounded-lg border border-admin-gray-300 bg-white px-3 py-2 text-base text-admin-gray-900 focus:border-admin-green-700 focus:outline-none focus:ring-2 focus:ring-admin-green-700/20"
            />
          </label>
          {error && (
            <p role="alert" className="text-sm text-error">
              {error}
            </p>
          )}
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <button
              type="button"
              onClick={onCancel}
              disabled={isBusy}
              className="min-h-[44px] rounded-lg border border-admin-gray-300 bg-white px-4 font-label text-label-md text-admin-gray-900 hover:bg-admin-gray-100"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isBusy || !reason.trim()}
              className="min-h-[44px] rounded-lg bg-admin-green-700 px-5 font-label text-label-md text-white hover:bg-admin-green-800 disabled:opacity-50"
            >
              {isBusy ? 'Closing…' : 'Close lead'}
            </button>
          </div>
        </form>
      </div>
    </div>,
    document.body,
  );
}

/**
 * Enquiry leads & sales pipeline (Operations / Super Admin):
 * List and Board views, pipeline stages with keyboard/touch status select,
 * required close reason, assignee, follow-up dates with Overdue/Today badges,
 * quote creation and WhatsApp Desk conversion.
 */
export function AdminLeadsSection({
  trips = NO_TRIPS,
  getToken,
  onConvertToDesk,
  onCreateQuote,
}: AdminLeadsSectionProps) {
  const headingId = useId();
  const [viewMode, setViewMode] = useState<'list' | 'board'>('list');
  const [mobileColumn, setMobileColumn] = useState<LeadStatus>('NEW');
  const [filtersOpen, setFiltersOpen] = useState(false);

  const [channel, setChannel] = useState('');
  const [filterKey, setFilterKey] = useState<FilterKey>('HOT');
  const [search, setSearch] = useState('');
  const [appliedSearch, setAppliedSearch] = useState('');
  const [leads, setLeads] = useState<AdminLead[]>([]);
  const [assignees, setAssignees] = useState<TaskAssigneeOption[]>([]);
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [isLoading, setIsLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [isExporting, setIsExporting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [closingLead, setClosingLead] = useState<AdminLead | null>(null);

  const [dateResetKey, setDateResetKey] = useState(0);
  const requestSeqRef = useRef(0);
  const [priorities, setPriorities] = useState<Map<string, LeadPriority>>(new Map());
  const [callFirst, setCallFirst] = useState(false);

  const today = todayIst();

  const activeFilters: AdminLeadFilters = {
    ...(FILTERS.find((option) => option.key === filterKey)?.filters ?? {}),
    sourceChannel: channel || undefined,
    search: appliedSearch || undefined,
  };
  const filtersKey = JSON.stringify(activeFilters);

  const load = useCallback(async () => {
    const seq = ++requestSeqRef.current;
    setIsLoading(true);
    setError(null);
    try {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired. Please sign in again.');
      const next = await fetchAdminLeads(token, JSON.parse(filtersKey) as AdminLeadFilters);
      if (seq !== requestSeqRef.current) return;
      setLeads(next);
      setNotes(Object.fromEntries(next.map((lead) => [lead.id, lead.agentNotes ?? ''])));
    } catch (err) {
      if (seq !== requestSeqRef.current) return;
      setError(err instanceof Error ? err.message : 'Unable to load leads.');
    } finally {
      if (seq === requestSeqRef.current) setIsLoading(false);
    }
  }, [getToken, filtersKey]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const token = await getToken();
        if (!token || controller.signal.aborted) return;
        const list = await fetchTaskAssignees(token, controller.signal);
        if (!controller.signal.aborted) setAssignees(list);
      } catch {
        // Assignees dropdown gracefully falls back to existing lead assignee names.
      }
    })();
    return () => controller.abort();
  }, [getToken]);

  // The calling order is an extra: without it the list still works.
  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const token = await getToken();
        if (!token || controller.signal.aborted) return;
        const data = await fetchLeadPriorities(token, controller.signal);
        if (!controller.signal.aborted && data.enabled) {
          setPriorities(new Map(data.items.map((item) => [item.leadId, item])));
        }
      } catch {
        // Shown without badges.
      }
    })();
    return () => controller.abort();
  }, [getToken]);

  const orderedLeads = useMemo(() => {
    if (!callFirst) return leads;
    const score = (lead: AdminLead) => priorities.get(lead.id)?.score ?? -1;
    return [...leads].sort((a, b) => score(b) - score(a));
  }, [leads, callFirst, priorities]);

  const saveLead = async (lead: AdminLead, patch: AdminLeadUpdateInput) => {
    setBusyId(lead.id);
    setError(null);
    setStatusMessage(null);
    try {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired. Please sign in again.');
      const updated = await updateAdminLead(token, lead.id, patch);
      setLeads((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
      // Keep a note that is still being typed when another field is saved.
      if ('agentNotes' in patch) {
        setNotes((prev) => ({ ...prev, [updated.id]: updated.agentNotes ?? '' }));
      }
      setStatusMessage(`Updated ${updated.fullName}.`);
      setClosingLead(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update the lead.');
      setDateResetKey((key) => key + 1);
    } finally {
      setBusyId(null);
    }
  };

  const handleStatusChange = (lead: AdminLead, nextStatus: LeadStatus) => {
    if (nextStatus === lead.status) return;
    if (nextStatus === 'CLOSED') {
      setError(null);
      setClosingLead(lead);
      return;
    }
    void saveLead(lead, { status: nextStatus });
  };

  const handleExport = async () => {
    setIsExporting(true);
    setError(null);
    try {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired. Please sign in again.');
      saveBlob(await exportAdminLeads(token, activeFilters), 'raw-escape-leads.xlsx');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to export leads.');
    } finally {
      setIsExporting(false);
    }
  };

  const byStatus = useMemo(() => {
    const map: Record<LeadStatus, AdminLead[]> = {
      NEW: [],
      CONTACTED: [],
      QUALIFIED: [],
      QUOTED: [],
      CONVERTED: [],
      CLOSED: [],
    };
    for (const lead of orderedLeads) {
      const key = PIPELINE_STATUSES.includes(lead.status) ? lead.status : 'NEW';
      map[key].push(lead);
    }
    return map;
  }, [orderedLeads]);

  const renderFollowUpBadge = (lead: AdminLead) => {
    const state = followUpState(lead, today);
    if (state === 'overdue') {
      return (
        <span className="inline-flex items-center gap-1 rounded-full border border-error/40 bg-error-container/70 px-2 py-0.5 font-mono text-[11px] font-semibold text-on-error-container">
          <AlertCircle className="h-3 w-3" aria-hidden="true" />
          Overdue
        </span>
      );
    }
    if (state === 'today') {
      return (
        <span className="inline-flex items-center gap-1 rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 font-mono text-[11px] font-semibold text-amber-900">
          <Calendar className="h-3 w-3" aria-hidden="true" />
          Today
        </span>
      );
    }
    return null;
  };

  const renderLeadCard = (lead: AdminLead, compact = false) => {
    const details = [
      lead.interestedTripSlug,
      monthName(lead.preferredMonth),
      lead.headcount ? null : lead.groupSize ? `Group ${lead.groupSize}` : null,
      CHANNEL_LABELS[lead.sourceChannel] ?? lead.sourceChannel,
    ].filter(Boolean);
    const conflictLine = lead.agentNotes
      ?.split('\n')
      .find((line) => line.includes('Confirm the headcount.'));
    const orgBadge =
      lead.organizationType === 'COLLEGE'
        ? 'College'
        : lead.organizationType === 'COMPANY'
          ? 'Company'
          : null;
    const notesChanged = (notes[lead.id] ?? '') !== (lead.agentNotes ?? '');
    const disabled = busyId === lead.id;
    const priority = priorities.get(lead.id);

    return (
      <li
        key={lead.id}
        data-testid="lead-row"
        className="flex flex-col gap-3 rounded-2xl border border-admin-gray-200/85 bg-white p-4 shadow-[0_2px_12px_rgba(11,31,23,0.04)] transition-colors hover:border-admin-gray-300"
      >
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-start sm:justify-between">
          <div className="min-w-0 flex-1 space-y-0.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="font-headline text-title-sm text-admin-gray-900">
                {lead.fullName}
              </span>
              <span
                className={`rounded-full px-2 py-0.5 font-label text-label-sm ${SCORE_CLASS[lead.leadScore]}`}
              >
                {lead.leadScore}
              </span>
              {conflictLine && (
                <span
                  title={conflictLine}
                  className="inline-flex items-center gap-1 rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 font-mono text-[11px] font-semibold text-accent-ink"
                >
                  Headcount conflict
                </span>
              )}
              {renderFollowUpBadge(lead)}
              {priority && (
                <span className="rounded-full bg-admin-green-50 px-2 py-0.5 text-xs font-semibold tabular-nums text-admin-green-800">
                  Priority {priority.score}
                </span>
              )}
            </div>
            {lead.organization && (
              <p className="flex flex-wrap items-center gap-1.5 text-xs text-admin-gray-800">
                <span className="font-semibold">{lead.organization}</span>
                {orgBadge && (
                  <span className="rounded-full border border-champagne/60 bg-admin-gray-50 px-2 py-0.5 text-[11px] font-medium text-admin-gray-700">
                    {orgBadge}
                  </span>
                )}
              </p>
            )}
            {(lead.organization || lead.organizationType || lead.organizationId) && (
              <LeadOrganizationLink
                lead={lead}
                getToken={getToken}
                onLinked={(organizationId) =>
                  setLeads((prev) =>
                    prev.map((item) => (item.id === lead.id ? { ...item, organizationId } : item)),
                  )
                }
              />
            )}
            {priority && (
              <p className="text-xs text-admin-gray-600">
                {priority.parts
                  .filter((part) => part.points > 0)
                  .map((part) => part.label)
                  .join(' · ')}
              </p>
            )}
            <p className="font-mono text-xs tabular-nums text-admin-gray-500">
              {lead.phone} · {formatDateTimeIst(lead.createdAt)}
            </p>
            <p className="font-body text-xs text-admin-gray-600">
              {lead.headcount ? (
                <>
                  <span className="tabular-nums font-medium">{lead.headcount} people</span>
                  {details.length > 0 ? ` · ${details.join(' · ')}` : null}
                </>
              ) : (
                details.join(' · ')
              )}
            </p>
            {lead.status === 'CLOSED' && lead.lostReason && (
              <p className="text-xs text-admin-gray-600">
                <span className="font-semibold">Closed reason:</span> {lead.lostReason}
              </p>
            )}
          </div>

          <div className={`flex flex-wrap items-center gap-1.5 ${compact ? 'w-full' : ''}`}>
            <select
              aria-label={`Status for ${lead.fullName}`}
              value={lead.status}
              disabled={disabled}
              onChange={(e) => handleStatusChange(lead, e.target.value as LeadStatus)}
              className="min-h-[44px] min-w-[8.75rem] flex-1 rounded-lg border border-admin-gray-300 bg-white pl-3 pr-8 font-label text-sm sm:flex-none md:min-h-[40px]"
            >
              {PIPELINE_STATUSES.map((status) => (
                <option key={status} value={status}>
                  {STATUS_LABELS[status]}
                </option>
              ))}
            </select>
            <a
              href={leadWhatsAppHref(lead)}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={`WhatsApp ${lead.fullName}`}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-success px-3 font-label text-xs font-semibold text-success hover:bg-success hover:text-on-success md:min-h-[40px]"
            >
              <MessageCircle className="h-4 w-4" aria-hidden="true" />
              <span className={compact ? 'sr-only' : 'hidden sm:inline'}>WhatsApp</span>
            </a>
            <MessageTemplatePicker
              phone={lead.phone}
              recipientLabel={lead.fullName}
              leadId={lead.id}
              kind="FOLLOW_UP"
              buttonLabel={compact ? 'Draft' : 'Template'}
              getToken={getToken}
              vars={{
                name: lead.fullName,
                trip: trips.find((t) => t.slug === lead.interestedTripSlug)?.title ?? '',
              }}
            />
            {onCreateQuote && lead.status !== 'CLOSED' && (
              <button
                type="button"
                onClick={() => onCreateQuote(lead)}
                aria-label={`Create quote for ${lead.fullName}`}
                className="inline-flex min-h-[44px] items-center gap-1 rounded-lg border border-admin-gray-300 bg-white px-3 font-label text-xs font-semibold text-admin-gray-900 hover:border-admin-green-700 md:min-h-[40px]"
              >
                <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                Quote
              </button>
            )}
            {onConvertToDesk && lead.status !== 'CONVERTED' && (
              <button
                type="button"
                onClick={() => onConvertToDesk(lead)}
                aria-label={`Convert ${lead.fullName} to desk booking`}
                className="inline-flex min-h-[44px] items-center rounded-lg bg-admin-green-700 px-3 font-label text-xs font-semibold text-white hover:bg-admin-green-800 md:min-h-[40px]"
              >
                Convert to Desk
              </button>
            )}
          </div>
        </div>

        {/* Assignee & follow-up controls */}
        <div className={`grid grid-cols-1 gap-2 ${compact ? '' : 'sm:grid-cols-2'}`}>
          <label className="flex flex-col gap-1">
            <span className="text-[11px] font-medium text-admin-gray-500">Assignee</span>
            <select
              aria-label={`Assignee for ${lead.fullName}`}
              value={lead.assigneeAdminId ?? ''}
              disabled={disabled}
              onChange={(e) =>
                void saveLead(lead, { assigneeAdminId: e.target.value || null })
              }
              className="min-h-[44px] rounded-lg border border-admin-gray-200 bg-white px-2.5 text-base text-admin-gray-900 md:min-h-[38px] md:text-sm"
            >
              <option value="">Unassigned</option>
              {lead.assigneeAdminId &&
                !assignees.some((a) => a.id === lead.assigneeAdminId) && (
                  <option value={lead.assigneeAdminId}>
                    {lead.assigneeName ?? 'Assigned staff'}
                  </option>
                )}
              {assignees.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.fullName}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-[11px] font-medium text-admin-gray-500">
              Follow-up date
              {lead.followUpOn ? ` (${formatIsoDate(lead.followUpOn)})` : ''}
            </span>
            <input
              type="date"
              aria-label={`Follow-up date for ${lead.fullName}`}
              key={`${lead.followUpOn ?? ''}-${dateResetKey}`}
              defaultValue={lead.followUpOn ?? ''}
              disabled={disabled}
              onChange={(e) => {
                // Typing a year passes through half-finished values such as 0002 or an empty one.
                const next = e.target.value;
                if (e.target.validity.badInput || (next && next < '2000')) return;
                if (next === (lead.followUpOn ?? '')) return;
                void saveLead(lead, { followUpOn: next || null });
              }}
              className="min-h-[44px] rounded-lg border border-admin-gray-200 bg-white px-2.5 text-base text-admin-gray-900 md:min-h-[38px] md:text-sm"
            />
          </label>
          <label className="flex flex-col gap-1 sm:col-span-2">
            <span className="text-[11px] font-medium text-admin-gray-500">Next action</span>
            <input
              aria-label={`Next action for ${lead.fullName}`}
              key={`${lead.nextAction ?? ''}-${dateResetKey}`}
              defaultValue={lead.nextAction ?? ''}
              maxLength={200}
              disabled={disabled}
              placeholder="For example: send the HOD a 2-day option"
              onBlur={(e) => {
                const next = e.target.value.trim();
                if (next === (lead.nextAction ?? '')) return;
                void saveLead(lead, { nextAction: next || null });
              }}
              className="min-h-[44px] rounded-lg border border-admin-gray-200 bg-white px-2.5 text-base text-admin-gray-900 md:min-h-[38px] md:text-sm"
            />
          </label>
        </div>

        {/* Notes */}
        {!compact && (
          <div className="flex flex-col gap-2 sm:flex-row sm:items-start">
            <textarea
              aria-label={`Notes for ${lead.fullName}`}
              rows={2}
              maxLength={2000}
              placeholder="Agent notes"
              value={notes[lead.id] ?? ''}
              onChange={(e) => setNotes((prev) => ({ ...prev, [lead.id]: e.target.value }))}
              className="flex-1 rounded-lg border border-admin-gray-200 bg-white px-3 py-2 text-base text-admin-gray-900 md:text-sm"
            />
            {notesChanged && (
              <button
                type="button"
                disabled={disabled}
                onClick={() =>
                  void saveLead(lead, { agentNotes: (notes[lead.id] ?? '').trim() || null })
                }
                className="min-h-[44px] rounded-lg bg-admin-green-700 px-4 font-label text-label-md text-white disabled:opacity-60 md:min-h-[40px]"
              >
                Save notes
              </button>
            )}
          </div>
        )}
      </li>
    );
  };

  return (
    <section
      aria-labelledby={headingId}
      className="flex flex-col gap-5 rounded-2xl border border-admin-gray-200/80 bg-white p-4 shadow-sm sm:p-6 lg:p-8"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-start sm:justify-between">
        <div>
          <h2 id={headingId} className="font-headline text-headline-md text-admin-gray-900">
            Leads &amp; Enquiries
          </h2>
          <p className="font-body text-body-sm text-admin-gray-500">
            Track enquiries from New through Converted or Closed. Bookings with a matching phone
            convert leads automatically.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label="View mode"
            className="inline-flex rounded-lg border border-admin-gray-200 bg-admin-gray-50 p-0.5"
          >
            <button
              type="button"
              aria-pressed={viewMode === 'list'}
              onClick={() => setViewMode('list')}
              className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-md px-3 font-label text-xs font-semibold md:min-h-[36px] ${
                viewMode === 'list'
                  ? 'bg-white text-admin-gray-900 shadow-sm'
                  : 'text-admin-gray-600 hover:text-admin-gray-900'
              }`}
            >
              <List className="h-4 w-4" aria-hidden="true" />
              List
            </button>
            <button
              type="button"
              aria-pressed={viewMode === 'board'}
              onClick={() => setViewMode('board')}
              className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-md px-3 font-label text-xs font-semibold md:min-h-[36px] ${
                viewMode === 'board'
                  ? 'bg-white text-admin-gray-900 shadow-sm'
                  : 'text-admin-gray-600 hover:text-admin-gray-900'
              }`}
            >
              <Columns3 className="h-4 w-4" aria-hidden="true" />
              Board
            </button>
          </div>
          <button
            type="button"
            onClick={() => void handleExport()}
            disabled={isExporting}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-admin-green-700 px-3.5 font-label text-xs font-semibold text-admin-gray-900 hover:bg-admin-green-100 disabled:opacity-60 md:min-h-[40px]"
          >
            <Download className="h-4 w-4" aria-hidden="true" />
            {isExporting ? 'Exporting…' : 'Export Leads (.xlsx)'}
          </button>
        </div>
      </div>

      <DirectEnquiry trips={trips} getToken={getToken} onSaved={(phone) => {
        setFilterKey('ALL');
        setChannel('');
        setSearch(phone);
        setAppliedSearch(phone);
        setCurrentPage(1);
        if (filterKey === 'ALL' && appliedSearch === phone) void load();
      }} />

      <label className="flex flex-wrap items-center gap-3 text-sm font-semibold text-admin-gray-900">
        Lead source
        <select className="min-h-[44px] rounded-lg border border-admin-gray-300 bg-white px-3"
          value={channel} onChange={event => { setChannel(event.target.value); setCurrentPage(1); }}>
          <option value="">All sources</option>
          {Object.entries(CHANNEL_LABELS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select>
      </label>

      {/* Filters & search (collapsed behind one button on mobile) */}
      <div className="flex flex-col gap-2.5 md:flex-row md:items-center md:justify-between">
        <div className="flex items-center gap-2 md:hidden">
          <button
            type="button"
            aria-expanded={filtersOpen}
            onClick={() => setFiltersOpen((o) => !o)}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-admin-gray-300 bg-white px-3.5 font-label text-sm font-semibold text-admin-gray-900"
          >
            <Filter className="h-4 w-4" aria-hidden="true" />
            Filters ({FILTERS.find((f) => f.key === filterKey)?.label})
          </button>
        </div>
        <div
          role="group"
          aria-label="Lead filters"
          className={`${filtersOpen ? 'flex' : 'hidden'} flex-wrap gap-1.5 md:flex`}
        >
          {FILTERS.map((option) => (
            <button
              key={option.key}
              type="button"
              aria-pressed={filterKey === option.key}
              onClick={() => {
                setFilterKey(option.key);
                setCurrentPage(1);
                setFiltersOpen(false);
              }}
              className={`min-h-[44px] rounded-full border px-3.5 font-label text-xs font-semibold transition-colors md:min-h-[34px] ${
                filterKey === option.key
                  ? 'border-admin-green-700 bg-admin-green-700 text-white'
                  : 'border-admin-gray-200 bg-white text-admin-gray-900 hover:bg-admin-gray-100'
              }`}
            >
              {option.label}
            </button>
          ))}
        </div>
        {priorities.size > 0 && (
          <button
            type="button"
            aria-pressed={callFirst}
            onClick={() => {
              setCallFirst((on) => !on);
              setCurrentPage(1);
            }}
            className={`min-h-[44px] rounded-full border px-3.5 font-label text-xs font-semibold transition-colors md:min-h-[34px] ${
              callFirst
                ? 'border-admin-green-700 bg-admin-green-700 text-white'
                : 'border-admin-gray-200 bg-white text-admin-gray-900 hover:bg-admin-gray-100'
            }`}
          >
            Highest priority first
          </button>
        )}
        <form
          role="search"
          onSubmit={(event) => {
            event.preventDefault();
            setAppliedSearch(search.trim());
            setCurrentPage(1);
          }}
          className="flex items-center gap-1.5"
        >
          <input
            type="search"
            aria-label="Search leads by name or phone"
            placeholder="Name or phone"
            maxLength={120}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="min-h-[44px] w-full rounded-lg border border-admin-gray-300 bg-white px-3 text-base md:min-h-[40px] md:w-52 md:text-sm"
          />
          <button
            type="submit"
            aria-label="Search"
            className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-admin-gray-300 hover:bg-admin-gray-100 md:h-10 md:w-10"
          >
            <Search className="h-4 w-4" aria-hidden="true" />
          </button>
        </form>
      </div>

      {statusMessage && (
        <p role="status" className="text-sm text-success">
          {statusMessage}
        </p>
      )}
      {error && !closingLead && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-error/40 bg-error-container/40 px-4 py-2.5 text-sm text-error"
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void load()}
            className="min-h-[44px] rounded-lg bg-admin-green-700 px-3 font-label text-xs font-semibold text-white"
          >
            Retry
          </button>
        </div>
      )}

      {isLoading ? (
        <p aria-busy="true" className="font-body text-body-md text-admin-gray-500">
          Loading leads…
        </p>
      ) : leads.length === 0 ? (
        <p className="rounded-xl border border-dashed border-admin-gray-200 p-8 text-center font-body text-body-md text-admin-gray-500">
          No leads match this filter yet.
        </p>
      ) : viewMode === 'list' ? (
        <>
          <ul className="flex flex-col gap-3" aria-label="Leads">
            {paginateItems(orderedLeads, currentPage, pageSize).map((lead) => renderLeadCard(lead, false))}
          </ul>
          <TablePagination
            totalItems={leads.length}
            currentPage={currentPage}
            pageSize={pageSize}
            onPageChange={setCurrentPage}
            onPageSizeChange={setPageSize}
          />
        </>
      ) : (
        /* Board view: single column with picker on phones, horizontal columns on md+ */
        <div className="space-y-3" data-testid="lead-board">
          <div className="md:hidden">
            <label className="flex flex-col gap-1">
              <span className="text-xs font-medium text-admin-gray-600">Pipeline stage</span>
              <select
                aria-label="Select pipeline column"
                value={mobileColumn}
                onChange={(e) => setMobileColumn(e.target.value as LeadStatus)}
                className="min-h-[44px] rounded-lg border border-admin-gray-300 bg-white px-3 text-base text-admin-gray-900"
              >
                {PIPELINE_STATUSES.map((status) => (
                  <option key={status} value={status}>
                    {STATUS_LABELS[status]} ({byStatus[status].length})
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="grid grid-cols-1 gap-3 md:flex md:overflow-x-auto md:pb-2">
            {PIPELINE_STATUSES.map((status) => {
              const colLeads = byStatus[status];
              return (
                <section
                  key={status}
                  aria-label={`${STATUS_LABELS[status]} column`}
                  data-testid={`board-column-${status}`}
                  className={`${
                    mobileColumn === status ? 'flex' : 'hidden'
                  } min-w-0 flex-col gap-2.5 rounded-2xl border border-admin-gray-200 bg-admin-gray-50/70 p-3 md:flex md:w-[300px] md:shrink-0`}
                >
                  <header className="flex items-center justify-between gap-2 px-1">
                    <h3 className="font-mono text-xs font-semibold uppercase tracking-[0.06em] text-admin-gray-700">
                      {STATUS_LABELS[status]}
                    </h3>
                    <span className="rounded-full bg-white px-2 py-0.5 font-mono text-[11px] font-semibold tabular-nums text-admin-gray-700 border border-admin-gray-200">
                      {colLeads.length}
                    </span>
                  </header>
                  {colLeads.length === 0 ? (
                    <p className="rounded-xl border border-dashed border-admin-gray-200 bg-white/60 p-4 text-center text-xs text-admin-gray-500">
                      No leads in {STATUS_LABELS[status]}
                    </p>
                  ) : (
                    <ul className="flex flex-col gap-2.5">
                      {colLeads.map((lead) => renderLeadCard(lead, true))}
                    </ul>
                  )}
                </section>
              );
            })}
          </div>
        </div>
      )}

      {closingLead && (
        <CloseReasonDialog
          lead={closingLead}
          isBusy={busyId === closingLead.id}
          error={error}
          onCancel={() => setClosingLead(null)}
          onConfirm={(reason) =>
            void saveLead(closingLead, { status: 'CLOSED', lostReason: reason })
          }
        />
      )}
    </section>
  );
}
