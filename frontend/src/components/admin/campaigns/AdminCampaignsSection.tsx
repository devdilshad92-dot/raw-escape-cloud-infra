import { CheckCircle2, ExternalLink, Info, Plus } from 'lucide-react';
import { useCallback, useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  createCampaign,
  fetchCampaignRecipients,
  fetchCampaigns,
  fetchMessageTemplates,
  logManualMessageOpen,
  previewCampaignSegment,
  updateCampaign,
} from '../../../services/loyaltyMessagingApi';
import type { AdminTrip } from '../../../types/admin';
import type {
  Campaign,
  CampaignRecipient,
  CampaignSegment,
  CampaignStatus,
  MessageTemplate,
} from '../../../types/loyaltyMessaging';
import { formatIsoDate } from '../../../utils/batchLifecycle';
import {
  buildWhatsAppSendUrl,
  CAMPAIGN_STATUS_LABELS,
  openWhatsAppAfter,
  renderTemplateText,
} from '../../../utils/messageTemplates';
import { LoyaltySettingsPanel } from '../loyalty/LoyaltySettingsPanel';
import { MessageTemplatesPanel } from '../messaging/MessageTemplatesPanel';

interface AdminCampaignsSectionProps {
  trips: AdminTrip[];
  getToken: () => Promise<string | null>;
  canManageLoyalty?: boolean;
}

type SubView = 'campaigns' | 'templates' | 'loyalty';

const INPUT =
  'min-h-[44px] w-full rounded-xl border border-admin-gray-200 bg-white px-3 text-base text-admin-gray-900 focus:border-admin-green-700 focus:outline-none focus:ring-2 focus:ring-admin-green-600/30';
const LABEL = 'flex flex-col gap-1 font-label text-label-sm font-semibold text-admin-gray-800';

/**
 * Campaigns workspace: manual WhatsApp campaigns with server-enforced consent/merge filtering,
 * live preview count, one-by-one wa.me sending with progress tracking, plus Templates & Loyalty sub-tabs.
 */
export function AdminCampaignsSection({
  trips,
  getToken,
  canManageLoyalty = false,
}: AdminCampaignsSectionProps) {
  const headingId = useId();
  const [subView, setSubView] = useState<SubView>('campaigns');

  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [templates, setTemplates] = useState<MessageTemplate[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Campaign builder state
  const [isBuilderOpen, setIsBuilderOpen] = useState(false);
  const [name, setName] = useState('');
  const [templateId, setTemplateId] = useState('');
  const [tagsDraft, setTagsDraft] = useState('');
  const [lastTripBefore, setLastTripBefore] = useState('');
  const [lastTripAfter, setLastTripAfter] = useState('');
  const [minCompletedTrips, setMinCompletedTrips] = useState('');
  const [selectedTripIds, setSelectedTripIds] = useState<string[]>([]);
  const [previewCount, setPreviewCount] = useState<number | null>(null);
  const [previewError, setPreviewError] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const previewSeqRef = useRef(0);

  // Active campaign recipient drawer/view
  const [activeCampaignId, setActiveCampaignId] = useState<string | null>(null);
  const [recipients, setRecipients] = useState<CampaignRecipient[]>([]);
  const [recipientTotal, setRecipientTotal] = useState(0);
  const [openedTotal, setOpenedTotal] = useState(0);
  const [recipientPage, setRecipientPage] = useState(1);
  const [statusError, setStatusError] = useState<string | null>(null);
  const recipientsRef = useRef<HTMLDivElement>(null);
  const [isRecipientsLoading, setIsRecipientsLoading] = useState(false);
  const [recipientError, setRecipientError] = useState<string | null>(null);
  const [busyRecipientId, setBusyRecipientId] = useState<string | null>(null);

  const loadBase = useCallback(
    async (signal?: AbortSignal) => {
      setIsLoading(true);
      setLoadError(null);
      try {
        const token = await getToken();
        if (!token) throw new Error('Administrator session expired. Please sign in again.');
        const [campRows, tplRows] = await Promise.all([
          fetchCampaigns(token, signal),
          fetchMessageTemplates(token, { kind: 'CAMPAIGN', activeOnly: true }, signal),
        ]);
        if (signal?.aborted) return;
        setCampaigns(campRows);
        setTemplates(tplRows);
        setTemplateId((prev) => prev || tplRows[0]?.id || '');
      } catch (err) {
        if (signal?.aborted) return;
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setLoadError(err instanceof Error ? err.message : 'Unable to load campaigns.');
      } finally {
        if (!signal?.aborted) setIsLoading(false);
      }
    },
    [getToken],
  );

  useEffect(() => {
    if (subView === 'campaigns') {
      const controller = new AbortController();
      void loadBase(controller.signal);
      return () => controller.abort();
    }
  }, [subView, loadBase]);

  const currentSegment: CampaignSegment = useMemo(
    () => ({
      tags: tagsDraft
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean),
      lastTripBefore: lastTripBefore || null,
      lastTripAfter: lastTripAfter || null,
      tripIds: selectedTripIds,
      minCompletedTrips:
        minCompletedTrips.trim() === '' ? null : Math.max(0, Math.floor(Number(minCompletedTrips) || 0)),
    }),
    [tagsDraft, lastTripBefore, lastTripAfter, selectedTripIds, minCompletedTrips],
  );

  useEffect(() => {
    if (!isBuilderOpen) return;
    const seq = ++previewSeqRef.current;
    setPreviewCount(null);
    setPreviewError(false);
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const token = await getToken();
        if (!token) throw new Error('Administrator session expired.');
        const res = await previewCampaignSegment(token, currentSegment, controller.signal);
        if (previewSeqRef.current === seq) setPreviewCount(res.count);
      } catch {
        if (previewSeqRef.current === seq && !controller.signal.aborted) setPreviewError(true);
      }
    }, 250);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [isBuilderOpen, currentSegment, getToken]);

  const loadRecipients = useCallback(
    async (campaignId: string, page: number, signal?: AbortSignal) => {
      setIsRecipientsLoading(true);
      setRecipientError(null);
      try {
        const token = await getToken();
        if (!token) throw new Error('Administrator session expired.');
        const res = await fetchCampaignRecipients(token, campaignId, page, 25, signal);
        if (signal?.aborted) return;
        setRecipients(res.items);
        setRecipientTotal(res.total);
        setOpenedTotal(res.openedTotal);
      } catch (err) {
        if (signal?.aborted) return;
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setRecipientError(err instanceof Error ? err.message : 'Unable to load recipients.');
      } finally {
        if (!signal?.aborted) setIsRecipientsLoading(false);
      }
    },
    [getToken],
  );

  useEffect(() => {
    if (!activeCampaignId) return;
    const controller = new AbortController();
    void loadRecipients(activeCampaignId, recipientPage, controller.signal);
    return () => controller.abort();
  }, [activeCampaignId, recipientPage, loadRecipients]);

  useEffect(() => {
    // The list opens below the campaign cards, which is off screen on a phone.
    if (activeCampaignId) recipientsRef.current?.scrollIntoView?.({ block: 'start' });
  }, [activeCampaignId]);

  const activeCampaign = useMemo(
    () => campaigns.find((c) => c.id === activeCampaignId) ?? null,
    [campaigns, activeCampaignId],
  );
  const activeTemplate = useMemo(
    () => templates.find((t) => t.id === activeCampaign?.templateId) ?? null,
    [templates, activeCampaign],
  );

  const handleCreateCampaign = async (e: FormEvent) => {
    e.preventDefault();
    if (isSaving) return;
    setSaveError(null);
    if (!name.trim()) {
      setSaveError('Campaign name is required.');
      return;
    }
    if (!templateId) {
      setSaveError('Choose a campaign template.');
      return;
    }
    setIsSaving(true);
    try {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired.');
      const created = await createCampaign(token, {
        name: name.trim(),
        segment: currentSegment,
        templateId,
        status: 'ACTIVE',
      });
      setCampaigns((prev) => [created, ...prev]);
      setIsBuilderOpen(false);
      setName('');
      setTagsDraft('');
      setLastTripBefore('');
      setLastTripAfter('');
      setMinCompletedTrips('');
      setSelectedTripIds([]);
      setActiveCampaignId(created.id);
      setRecipientPage(1);
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Unable to create campaign.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleStatusChange = async (campaignId: string, status: CampaignStatus) => {
    setStatusError(null);
    try {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired. Please sign in again.');
      const updated = await updateCampaign(token, campaignId, { status });
      setCampaigns((prev) => prev.map((c) => (c.id === campaignId ? updated : c)));
    } catch (err) {
      setStatusError(err instanceof Error ? err.message : 'Unable to update campaign status.');
    }
  };

  const handleOpenWhatsApp = async (recipient: CampaignRecipient) => {
    if (!activeCampaign || !activeTemplate || busyRecipientId) return;
    const url = buildWhatsAppSendUrl(
      recipient.phone,
      renderTemplateText(activeTemplate.body, {
        name: recipient.fullName,
        link: recipient.optOutUrl,
      }),
    );

    setBusyRecipientId(recipient.customerId);
    setRecipientError(null);
    try {
      // The server refuses anyone who opted out after this list was loaded.
      await openWhatsAppAfter(url, async () => {
        const token = await getToken();
        if (!token) throw new Error('Administrator session expired. Please sign in again.');
        await logManualMessageOpen(token, {
          customerId: recipient.customerId,
          templateId: activeTemplate.id,
          campaignId: activeCampaign.id,
        });
      });
      const wasOpened = recipient.opened;
      setRecipients((prev) =>
        prev.map((r) =>
          r.customerId === recipient.customerId
            ? { ...r, opened: true, openedAt: new Date().toISOString() }
            : r,
        ),
      );
      if (!wasOpened) {
        setOpenedTotal((prev) => prev + 1);
        setCampaigns((prev) =>
          prev.map((c) =>
            c.id === activeCampaign.id ? { ...c, openedCount: c.openedCount + 1 } : c,
          ),
        );
      }
    } catch (err) {
      setRecipientError(err instanceof Error ? err.message : 'Unable to log message open.');
    } finally {
      setBusyRecipientId(null);
    }
  };

  const sendBlockedReason = !activeCampaign
    ? null
    : activeCampaign.status !== 'ACTIVE'
      ? 'Set this campaign to Active to send messages.'
      : !activeTemplate
        ? 'This campaign has no active template. Turn its template back on in the Templates tab.'
        : null;

  const progressPct =
    recipientTotal > 0 ? Math.min(100, Math.round((openedTotal / recipientTotal) * 100)) : 0;

  return (
    <div className="flex flex-col gap-5">
      {/* Secondary switcher */}
      <div
        role="tablist"
        aria-label="Campaigns & Loyalty sections"
        className="flex w-fit max-w-full gap-1 overflow-x-auto rounded-full border border-admin-gray-200 bg-white p-1"
      >
        {(
          [
            { key: 'campaigns', label: 'Campaigns' },
            { key: 'templates', label: 'Templates' },
            ...(canManageLoyalty ? [{ key: 'loyalty' as const, label: 'Loyalty Settings' }] : []),
          ] as Array<{ key: SubView; label: string }>
        ).map((tab) => (
          <button
            key={tab.key}
            type="button"
            role="tab"
            aria-selected={subView === tab.key}
            onClick={() => setSubView(tab.key)}
            className={`min-h-[44px] shrink-0 rounded-full px-4 text-sm font-semibold transition-colors md:min-h-[36px] ${
              subView === tab.key
                ? 'bg-admin-green-50 text-admin-green-700'
                : 'text-admin-gray-600 hover:text-admin-gray-900'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {subView === 'templates' && <MessageTemplatesPanel getToken={getToken} />}

      {subView === 'loyalty' && canManageLoyalty && <LoyaltySettingsPanel getToken={getToken} />}

      {subView === 'campaigns' && (
        <section aria-labelledby={headingId} className="flex flex-col gap-5">
          {/* Plain honest notice */}
          <div className="flex items-start gap-3 rounded-xl border border-admin-gold-300/70 bg-admin-gold-50/70 p-4 text-sm text-admin-gray-800">
            <Info className="mt-0.5 h-5 w-5 shrink-0 text-admin-gold-800" aria-hidden="true" />
            <p>
              <strong>Messages are sent by hand via WhatsApp.</strong> Automated bulk sending
              requires an approved Meta WhatsApp template and messaging budget, and no email
              provider is configured. Opening WhatsApp records only that you opened the draft — it
              does not confirm delivery. Only customers who agreed to marketing appear below.
            </p>
          </div>

          <div className="studio-card flex flex-col gap-4 p-4 sm:p-6">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h2 id={headingId} className="font-admin-display text-lg font-semibold text-admin-gray-900">
                  Campaigns
                </h2>
                <p className="text-sm text-admin-gray-600">
                  Choose a group of customers and message them on WhatsApp one at a time.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setIsBuilderOpen((open) => !open);
                  setSaveError(null);
                }}
                className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-admin-green-700 px-4 text-sm font-semibold text-white hover:bg-admin-green-800"
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                New campaign
              </button>
            </div>

            {isBuilderOpen && (
              <form
                onSubmit={(e) => void handleCreateCampaign(e)}
                className="flex flex-col gap-4 rounded-xl border border-admin-gray-200 bg-admin-gray-50 p-4"
              >
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <label className={LABEL}>
                    Campaign name
                    <input
                      type="text"
                      maxLength={160}
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="e.g. Winter Netravathi Alumni"
                      className={INPUT}
                    />
                  </label>
                  <label className={LABEL}>
                    Campaign template
                    <select
                      value={templateId}
                      onChange={(e) => setTemplateId(e.target.value)}
                      className={INPUT}
                    >
                      <option value="">Choose a template</option>
                      {templates.map((tpl) => (
                        <option key={tpl.id} value={tpl.id}>
                          {tpl.name}
                        </option>
                      ))}
                    </select>
                    {templates.length === 0 && !isLoading && (
                      <span className="text-xs font-normal text-admin-gray-600">
                        No campaign templates yet. Create one in the Templates tab first.
                      </span>
                    )}
                  </label>
                  <label className={LABEL}>
                    Tags (comma-separated, matches any)
                    <input
                      type="text"
                      maxLength={200}
                      value={tagsDraft}
                      onChange={(e) => setTagsDraft(e.target.value)}
                      placeholder="VIP, Repeat"
                      className={INPUT}
                    />
                  </label>
                  <label className={LABEL}>
                    Min completed trips
                    <input
                      type="number"
                      inputMode="numeric"
                      min="0"
                      max="1000"
                      value={minCompletedTrips}
                      onChange={(e) => setMinCompletedTrips(e.target.value)}
                      placeholder="Any"
                      className={INPUT}
                    />
                  </label>
                  <label className={LABEL}>
                    Last trip on or after
                    <input
                      type="date"
                      value={lastTripAfter}
                      onChange={(e) => setLastTripAfter(e.target.value)}
                      className={INPUT}
                    />
                  </label>
                  <label className={LABEL}>
                    Last trip on or before
                    <input
                      type="date"
                      value={lastTripBefore}
                      onChange={(e) => setLastTripBefore(e.target.value)}
                      className={INPUT}
                    />
                  </label>
                </div>

                {trips.length > 0 && (
                  <div className="flex flex-col gap-2">
                    <span className="font-label text-label-sm font-semibold text-admin-gray-800">
                      Filter by trips (optional)
                    </span>
                    <div className="flex flex-wrap gap-2">
                      {trips.map((t) => {
                        const checked = selectedTripIds.includes(t.id);
                        return (
                          <label
                            key={t.id}
                            className="studio-raw inline-flex min-h-[44px] items-center gap-2 rounded-full border border-admin-gray-200 bg-white px-3 text-sm text-admin-gray-800"
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() =>
                                setSelectedTripIds((prev) =>
                                  checked ? prev.filter((id) => id !== t.id) : [...prev, t.id],
                                )
                              }
                              className="h-4 w-4 accent-admin-green-700"
                            />
                            {t.title}
                          </label>
                        );
                      })}
                    </div>
                  </div>
                )}

                <div className="flex flex-col gap-3 border-t border-admin-gray-200 pt-3 sm:flex-row sm:items-center sm:justify-between">
                  <p aria-live="polite" className="text-sm font-semibold text-admin-gray-900 tabular-nums">
                    Eligible consenting recipients:{' '}
                    {previewError ? 'could not be counted' : (previewCount ?? '…')}
                  </p>
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                    {saveError && (
                      <p role="alert" className="text-sm font-medium text-error">
                        {saveError}
                      </p>
                    )}
                    <button
                      type="button"
                      onClick={() => setIsBuilderOpen(false)}
                      className="min-h-[44px] rounded-xl border border-admin-gray-200 bg-white px-4 text-sm font-semibold text-admin-gray-700"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={isSaving}
                      className="min-h-[44px] rounded-xl bg-admin-green-700 px-5 text-sm font-semibold text-white hover:bg-admin-green-800 disabled:opacity-60"
                    >
                      {isSaving ? 'Creating…' : 'Create campaign'}
                    </button>
                  </div>
                </div>
              </form>
            )}

            {isLoading ? (
              <div aria-busy="true" className="h-32 animate-pulse rounded-xl bg-admin-gray-50" />
            ) : loadError ? (
              <div role="alert" className="flex items-center justify-between gap-3 rounded-xl border border-error/40 bg-error-container/30 p-3">
                <p className="text-sm text-error">{loadError}</p>
                <button
                  type="button"
                  onClick={() => void loadBase()}
                  className="min-h-[44px] rounded-xl bg-admin-green-700 px-4 text-sm font-semibold text-white"
                >
                  Retry
                </button>
              </div>
            ) : campaigns.length === 0 ? (
              <p className="text-sm text-admin-gray-500">
                No campaigns yet. Build a segment above to start a manual WhatsApp outreach list.
              </p>
            ) : (
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                {statusError && (
                  <p role="alert" className="text-sm font-medium text-error md:col-span-2">
                    {statusError}
                  </p>
                )}
                {campaigns.map((camp) => (
                  <article
                    key={camp.id}
                    className={`flex flex-col gap-3 rounded-xl border p-4 ${
                      activeCampaignId === camp.id
                        ? 'border-admin-green-700 bg-admin-green-50/30'
                        : 'border-admin-gray-200 bg-white'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <h3 className="font-semibold text-admin-gray-900">{camp.name}</h3>
                        <p className="text-xs text-admin-gray-500 tabular-nums">
                          {camp.openedCount} / {camp.recipientCount} opened
                        </p>
                      </div>
                      <select
                        aria-label={`Status for ${camp.name}`}
                        value={camp.status}
                        onChange={(e) =>
                          void handleStatusChange(camp.id, e.target.value as CampaignStatus)
                        }
                        className="min-h-[44px] rounded-lg border border-admin-gray-200 bg-white px-2 text-xs font-semibold text-admin-gray-800"
                      >
                        {Object.entries(CAMPAIGN_STATUS_LABELS).map(([value, label]) => (
                          <option key={value} value={value}>
                            {label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setActiveCampaignId(camp.id);
                        setRecipientPage(1);
                      }}
                      className="min-h-[44px] rounded-xl border border-admin-gray-200 bg-white px-4 text-sm font-semibold text-admin-green-700 hover:bg-admin-green-50"
                    >
                      Open recipient list
                    </button>
                  </article>
                ))}
              </div>
            )}
          </div>

          {activeCampaign && (
            <div ref={recipientsRef} className="studio-card flex scroll-mt-24 flex-col gap-4 p-4 sm:p-6">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <h3 className="font-admin-display text-lg font-semibold text-admin-gray-900">
                    {activeCampaign.name} — Recipients
                  </h3>
                  <p className="text-sm text-admin-gray-600 tabular-nums">
                    Progress: {openedTotal} of {recipientTotal} opened ({progressPct}%)
                  </p>
                </div>
                <div className="h-2.5 w-full overflow-hidden rounded-full bg-admin-gray-200 sm:w-48">
                  <div
                    className="h-full bg-admin-green-700 transition-all"
                    style={{ width: `${progressPct}%` }}
                  />
                </div>
              </div>

              {sendBlockedReason && (
                <p role="status" className="rounded-xl border border-admin-gold-300/70 bg-admin-gold-50/70 p-3 text-sm text-admin-gray-800">
                  {sendBlockedReason}
                </p>
              )}

              {recipientError && (
                <p role="alert" className="text-sm font-medium text-error">
                  {recipientError}
                </p>
              )}

              {isRecipientsLoading ? (
                <div aria-busy="true" className="h-32 animate-pulse rounded-xl bg-admin-gray-50" />
              ) : recipients.length === 0 ? (
                <p className="text-sm text-admin-gray-500">
                  No customers who agreed to marketing match this segment right now.
                </p>
              ) : (
                <div className="flex flex-col gap-2">
                  {recipients.map((rec) => (
                    <div
                      key={rec.customerId}
                      className="flex flex-col gap-3 rounded-xl border border-admin-gray-200 bg-white p-3 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-admin-gray-900">{rec.fullName}</span>
                          {rec.opened && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-admin-green-50 px-2 py-0.5 text-xs font-semibold text-admin-green-700">
                              <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                              Opened
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-admin-gray-600 tabular-nums">
                          {rec.phone} · {rec.tripsCompleted} completed {rec.tripsCompleted === 1 ? 'trip' : 'trips'}
                          {rec.lastTripDate ? ` · Last: ${formatIsoDate(rec.lastTripDate)}` : ''}
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={busyRecipientId !== null || sendBlockedReason !== null}
                        onClick={() => void handleOpenWhatsApp(rec)}
                        className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-1.5 rounded-xl bg-admin-green-700 px-4 text-sm font-semibold text-white hover:bg-admin-green-800 disabled:opacity-60"
                      >
                        <ExternalLink className="h-4 w-4" aria-hidden="true" />
                        {rec.opened ? 'Open WhatsApp again' : 'Open WhatsApp'}
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {recipientTotal > 25 && (
                <div className="flex items-center justify-between gap-2 pt-2">
                  <button
                    type="button"
                    disabled={recipientPage <= 1}
                    onClick={() => setRecipientPage((p) => Math.max(1, p - 1))}
                    className="min-h-[44px] rounded-xl border border-admin-gray-200 px-4 text-sm font-semibold disabled:opacity-50"
                  >
                    Previous
                  </button>
                  <span className="text-sm text-admin-gray-600 tabular-nums">
                    Page {recipientPage} of {Math.ceil(recipientTotal / 25)}
                  </span>
                  <button
                    type="button"
                    disabled={recipientPage * 25 >= recipientTotal}
                    onClick={() => setRecipientPage((p) => p + 1)}
                    className="min-h-[44px] rounded-xl border border-admin-gray-200 px-4 text-sm font-semibold disabled:opacity-50"
                  >
                    Next
                  </button>
                </div>
              )}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
