import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  addOrganizationNote,
  getOrganizationTimeline,
  type ContactChannel,
  type OrganizationTimelineEvent,
} from '../../../services/organizationsApi';
import { formatDateTimeIst } from '../../../utils/batchLifecycle';
import { ORG_INPUT } from '../../../utils/organizationUi';

const CHANNELS: Array<{ value: ContactChannel; label: string }> = [
  { value: 'WHATSAPP', label: 'WhatsApp' },
  { value: 'INSTAGRAM', label: 'Instagram' },
  { value: 'CALL', label: 'Phone call' },
  { value: 'EMAIL', label: 'Email' },
  { value: 'MEETING', label: 'Meeting' },
  { value: 'OTHER', label: 'Other' },
];

const KIND_LABEL: Record<OrganizationTimelineEvent['kind'], string> = {
  NOTE: 'Conversation',
  ENQUIRY: 'Enquiry',
  QUOTATION: 'Quotation',
  QUOTATION_ACCEPTED: 'Accepted',
  BOOKING: 'Booking',
  PAYMENT: 'Payment',
};

interface OrganizationTimelineProps {
  orgId: string;
  getToken: () => Promise<string | null>;
  canAddNotes: boolean;
}

/** Everything that happened with one college or company, newest first. */
export function OrganizationTimeline({ orgId, getToken, canAddNotes }: OrganizationTimelineProps) {
  const [events, setEvents] = useState<OrganizationTimelineEvent[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [channel, setChannel] = useState<ContactChannel>('WHATSAPP');
  const [summary, setSummary] = useState('');
  const [saving, setSaving] = useState(false);
  const inFlight = useRef(false);

  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const token = await getToken();
        if (!token) return;
        const rows = await getOrganizationTimeline(token, orgId, controller.signal);
        if (!controller.signal.aborted) setEvents(Array.isArray(rows) ? rows : []);
      } catch (err) {
        if (!controller.signal.aborted) {
          setError(err instanceof Error ? err.message : 'Could not load the timeline.');
        }
      }
    })();
    return () => controller.abort();
  }, [orgId, getToken]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (inFlight.current || summary.trim().length < 2) return;
    inFlight.current = true;
    setSaving(true);
    setError(null);
    try {
      const token = await getToken();
      if (!token) throw new Error('Your session has ended. Sign in again.');
      const note = await addOrganizationNote(token, orgId, { channel, summary: summary.trim() });
      setEvents((prev) => [note, ...(prev ?? [])]);
      setSummary('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the note.');
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  };

  return (
    <div className="space-y-3">
      <h4 className="text-sm font-semibold text-admin-gray-900">Timeline</h4>
      {canAddNotes && (
        <form onSubmit={(e) => void submit(e)} className="space-y-2 rounded-xl bg-white p-3">
          <div className="grid gap-2 sm:grid-cols-[10rem_1fr]">
            <label className="block space-y-1">
              <span className="text-xs font-medium text-admin-gray-700">Channel</span>
              <select
                value={channel}
                onChange={(e) => setChannel(e.target.value as ContactChannel)}
                className={ORG_INPUT}
              >
                {CHANNELS.map((c) => (
                  <option key={c.value} value={c.value}>
                    {c.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-medium text-admin-gray-700">What was said or agreed</span>
              <textarea
                value={summary}
                maxLength={1000}
                rows={2}
                onChange={(e) => setSummary(e.target.value)}
                className={`${ORG_INPUT} py-2`}
              />
            </label>
          </div>
          <button
            type="submit"
            disabled={saving || summary.trim().length < 2}
            className="min-h-[44px] rounded-xl bg-admin-green-700 px-4 text-sm font-semibold text-white disabled:opacity-50"
          >
            {saving ? 'Saving…' : 'Add to timeline'}
          </button>
        </form>
      )}
      {error && (
        <p role="alert" className="text-sm text-rose-800">
          {error}
        </p>
      )}
      {events === null && !error && (
        <p role="status" className="text-sm text-admin-gray-600">
          Loading timeline…
        </p>
      )}
      {events !== null && events.length === 0 && (
        <p className="text-sm text-admin-gray-600">Nothing has happened with this organization yet.</p>
      )}
      {events !== null && events.length > 0 && (
        <ol aria-label="Organization timeline" className="space-y-2 border-l border-admin-gray-200 pl-3">
          {events.map((event, index) => (
            <li key={`${event.kind}-${event.at}-${index}`} className="space-y-0.5">
              <p className="text-xs text-admin-gray-600">
                <span className="font-semibold text-admin-gray-800">{KIND_LABEL[event.kind]}</span> ·{' '}
                {formatDateTimeIst(event.at)}
                {event.adminName ? ` · ${event.adminName}` : ''}
              </p>
              <p className="text-sm text-admin-gray-900">{event.title}</p>
              {event.detail && (
                <p className="whitespace-pre-line text-sm text-admin-gray-700">{event.detail}</p>
              )}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
