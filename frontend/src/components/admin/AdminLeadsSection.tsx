import { Download, MessageCircle, Search } from 'lucide-react';
import { useCallback, useEffect, useId, useState } from 'react';
import { exportAdminLeads, fetchAdminLeads, updateAdminLead } from '../../services/adminCmsApi';
import type { AdminLead, AdminLeadFilters, LeadScore, LeadStatus } from '../../types/admin';
import { saveBlob } from '../../utils/download';
import { DEFAULT_PAGE_SIZE, paginateItems, TablePagination } from './TablePagination';

interface AdminLeadsSectionProps {
  getToken: () => Promise<string | null>;
  /** Opens the WhatsApp Desk prefilled with this lead (ops roles only). */
  onConvertToDesk?: (lead: AdminLead) => void;
}

type FilterKey = 'ALL' | 'HOT' | 'WARM' | 'NEW' | 'CONTACTED' | 'CONVERTED';

const FILTERS: { key: FilterKey; label: string; filters: AdminLeadFilters }[] = [
  { key: 'HOT', label: 'Hot', filters: { score: 'HOT' } },
  { key: 'WARM', label: 'Warm', filters: { score: 'WARM' } },
  { key: 'NEW', label: 'New', filters: { status: 'NEW' } },
  { key: 'CONTACTED', label: 'Contacted', filters: { status: 'CONTACTED' } },
  { key: 'CONVERTED', label: 'Converted', filters: { status: 'CONVERTED' } },
  { key: 'ALL', label: 'All', filters: {} },
];

const STATUSES: LeadStatus[] = ['NEW', 'CONTACTED', 'CONVERTED', 'CLOSED'];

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

const dateFormatter = new Intl.DateTimeFormat('en-IN', {
  day: 'numeric',
  month: 'short',
  hour: 'numeric',
  minute: '2-digit',
});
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

/**
 * Enquiry leads for sales follow-up (Operations / Super Admin): score and status filters,
 * search, inline status and notes, a WhatsApp follow-up link and an Excel export.
 */
export function AdminLeadsSection({ getToken, onConvertToDesk }: AdminLeadsSectionProps) {
  const headingId = useId();
  const [filterKey, setFilterKey] = useState<FilterKey>('HOT');
  const [search, setSearch] = useState('');
  const [appliedSearch, setAppliedSearch] = useState('');
  const [leads, setLeads] = useState<AdminLead[]>([]);
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [isLoading, setIsLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [isExporting, setIsExporting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const activeFilters: AdminLeadFilters = {
    ...(FILTERS.find((option) => option.key === filterKey)?.filters ?? {}),
    search: appliedSearch || undefined,
  };
  const filtersKey = JSON.stringify(activeFilters);

  const load = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired. Please sign in again.');
      const next = await fetchAdminLeads(token, JSON.parse(filtersKey) as AdminLeadFilters);
      setLeads(next);
      setNotes(Object.fromEntries(next.map((lead) => [lead.id, lead.agentNotes ?? ''])));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load leads.');
    } finally {
      setIsLoading(false);
    }
  }, [getToken, filtersKey]);

  useEffect(() => {
    void load();
  }, [load]);

  const saveLead = async (lead: AdminLead, patch: { status?: LeadStatus; agentNotes?: string | null }) => {
    setBusyId(lead.id);
    setError(null);
    setStatusMessage(null);
    try {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired. Please sign in again.');
      const updated = await updateAdminLead(token, lead.id, patch);
      setLeads((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
      setNotes((prev) => ({ ...prev, [updated.id]: updated.agentNotes ?? '' }));
      setStatusMessage(`Updated ${updated.fullName}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update the lead.');
    } finally {
      setBusyId(null);
    }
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

  return (
    <section
      aria-labelledby={headingId}
      className="bg-white border border-admin-gray-200/80 rounded-2xl p-6 sm:p-8 shadow-sm flex flex-col gap-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-gutter-md">
        <div>
          <h2 id={headingId} className="font-headline text-headline-md text-admin-gray-900">
            Leads &amp; Enquiries
          </h2>
          <p className="font-body text-body-sm text-admin-gray-500">
            Popup, /enquire, season notify and social DM leads. Bookings with a matching phone
            convert leads automatically.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void handleExport()}
          disabled={isExporting}
          className="inline-flex min-h-[44px] items-center gap-2 rounded-md border border-admin-green-700 px-gutter-md font-label text-label-lg text-admin-gray-900 hover:bg-admin-green-100 disabled:opacity-60"
        >
          <Download className="h-4 w-4" aria-hidden="true" />
          {isExporting ? 'Exporting…' : 'Export Leads (.xlsx)'}
        </button>
      </div>

      <div className="flex flex-col gap-gutter-sm md:flex-row md:items-center md:justify-between">
        <div role="group" aria-label="Lead filters" className="flex gap-gutter-xs overflow-x-auto pb-1">
          {FILTERS.map((option) => (
            <button
              key={option.key}
              type="button"
              aria-pressed={filterKey === option.key}
              onClick={() => {
                setFilterKey(option.key);
                setCurrentPage(1);
              }}
              className={`shrink-0 min-h-[44px] md:min-h-[36px] rounded-full border px-gutter-md font-label text-label-md transition-colors active:scale-[0.98] ${
                filterKey === option.key
                  ? 'border-admin-green-700 bg-admin-green-700 text-white'
                  : 'border-admin-gray-200 bg-white text-admin-gray-900 hover:bg-admin-gray-100'
              }`}
            >
              {option.label}
            </button>
          ))}
        </div>
        <form
          role="search"
          onSubmit={(event) => {
            event.preventDefault();
            setAppliedSearch(search.trim());
            setCurrentPage(1);
          }}
          className="flex items-center gap-gutter-xs"
        >
          <input
            type="search"
            aria-label="Search leads by name or phone"
            placeholder="Name or phone"
            maxLength={120}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="min-h-[40px] w-full md:w-56 rounded-md border border-admin-gray-200 bg-white px-gutter-sm font-body text-body-md"
          />
          <button
            type="submit"
            aria-label="Search"
            className="inline-flex h-11 w-11 md:h-10 md:w-10 shrink-0 items-center justify-center rounded-md border border-admin-gray-200 hover:bg-admin-gray-100"
          >
            <Search className="h-4 w-4" aria-hidden="true" />
          </button>
        </form>
      </div>

      {statusMessage && (
        <p role="status" className="font-body text-body-sm text-success">
          {statusMessage}
        </p>
      )}
      {error && (
        <p role="alert" className="font-body text-body-sm text-error">
          {error}
        </p>
      )}

      {isLoading ? (
        <p aria-busy="true" className="font-body text-body-md text-admin-gray-500">
          Loading leads…
        </p>
      ) : leads.length === 0 ? (
        <p className="rounded-lg border border-dashed border-admin-gray-200 p-gutter-lg text-center font-body text-body-md text-admin-gray-500">
          No leads match this filter yet.
        </p>
      ) : (
        <>
          <ul className="flex flex-col gap-gutter-sm" aria-label="Leads">
            {paginateItems(leads, currentPage, pageSize).map((lead) => {
            const details = [
              lead.interestedTripSlug,
              monthName(lead.preferredMonth),
              lead.groupSize ? `Group ${lead.groupSize}` : null,
              CHANNEL_LABELS[lead.sourceChannel] ?? lead.sourceChannel,
            ].filter(Boolean);
            const notesChanged = (notes[lead.id] ?? '') !== (lead.agentNotes ?? '');
            return (
              <li
                key={lead.id}
                data-testid="lead-row"
                className="flex flex-col gap-gutter-sm rounded-2xl border border-admin-gray-200/85 bg-white p-5 shadow-[0_2px_12px_rgba(11,31,23,0.04)] hover:border-admin-gray-300 transition-colors"
              >
                <div className="flex flex-wrap items-start justify-between gap-gutter-sm">
                  <div className="flex flex-col gap-0.5">
                    <span className="flex items-center gap-gutter-xs font-headline text-title-sm text-admin-gray-900">
                      {lead.fullName}
                      <span
                        className={`rounded-full px-2 py-0.5 font-label text-label-sm ${SCORE_CLASS[lead.leadScore]}`}
                      >
                        {lead.leadScore}
                      </span>
                    </span>
                    <span className="font-mono text-mono-sm tabular-nums text-admin-gray-500">
                      {lead.phone} · {dateFormatter.format(new Date(lead.createdAt))}
                    </span>
                    <span className="font-body text-body-sm text-admin-gray-500">
                      {details.join(' · ')}
                    </span>
                  </div>
                  <div className="flex items-center gap-gutter-xs">
                    <select
                      aria-label={`Status for ${lead.fullName}`}
                      value={lead.status}
                      disabled={busyId === lead.id}
                      onChange={(e) => void saveLead(lead, { status: e.target.value as LeadStatus })}
                      className="min-h-[44px] md:min-h-[40px] min-w-[8.75rem] rounded-md border border-admin-gray-200 bg-white pl-3 !pr-10 font-label text-label-md"
                    >
                      {STATUSES.map((status) => (
                        <option key={status} value={status}>
                          {status.charAt(0) + status.slice(1).toLowerCase()}
                        </option>
                      ))}
                    </select>
                    <a
                      href={leadWhatsAppHref(lead)}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={`WhatsApp ${lead.fullName}`}
                      className="inline-flex min-h-[44px] md:min-h-[40px] items-center gap-1.5 rounded-md border border-success px-gutter-sm font-label text-label-md text-success hover:bg-success hover:text-on-success active:scale-[0.98]"
                    >
                      <MessageCircle className="h-4 w-4" aria-hidden="true" />
                      <span className="hidden sm:inline">WhatsApp</span>
                    </a>
                    {onConvertToDesk && lead.status !== 'CONVERTED' && (
                      <button
                        type="button"
                        onClick={() => onConvertToDesk(lead)}
                        aria-label={`Convert ${lead.fullName} to desk booking`}
                        className="inline-flex min-h-[44px] md:min-h-[40px] items-center rounded-md bg-admin-green-700 px-gutter-sm font-label text-label-sm text-white active:scale-[0.98]"
                      >
                        Convert to Desk
                      </button>
                    )}
                  </div>
                </div>
                <div className="flex flex-col gap-gutter-xs sm:flex-row sm:items-start">
                  <textarea
                    aria-label={`Notes for ${lead.fullName}`}
                    rows={2}
                    maxLength={2000}
                    placeholder="Agent notes"
                    value={notes[lead.id] ?? ''}
                    onChange={(e) => setNotes((prev) => ({ ...prev, [lead.id]: e.target.value }))}
                    className="flex-1 rounded-md border border-admin-gray-200 bg-white px-gutter-sm py-2 font-body text-body-sm"
                  />
                  {notesChanged && (
                    <button
                      type="button"
                      disabled={busyId === lead.id}
                      onClick={() => void saveLead(lead, { agentNotes: notes[lead.id].trim() || null })}
                      className="min-h-[44px] md:min-h-[40px] rounded-md bg-admin-green-700 px-gutter-md font-label text-label-md text-white disabled:opacity-60"
                    >
                      Save notes
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
          <TablePagination
            totalItems={leads.length}
            currentPage={currentPage}
            pageSize={pageSize}
            onPageChange={setCurrentPage}
            onPageSizeChange={setPageSize}
          />
        </>
      )}
    </section>
  );
}
