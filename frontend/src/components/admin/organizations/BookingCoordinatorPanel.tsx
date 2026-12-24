import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  getOrganization,
  updateBookingCoordinator,
  type OrganizationSummary,
} from '../../../services/organizationsApi';
import type { AdminBookingSummary } from '../../../types/admin';
import { ORG_INPUT } from '../../../utils/organizationUi';
import { OrganizationPicker } from './OrganizationPicker';

interface BookingCoordinatorPanelProps {
  booking: AdminBookingSummary;
  getToken: () => Promise<string | null>;
  onBookingUpdated: (booking: AdminBookingSummary) => void;
}

/**
 * The client organization and its coordinator for one booking. The coordinator is the
 * organizer staff talk to; they are not added to the traveller list.
 */
export function BookingCoordinatorPanel({
  booking,
  getToken,
  onBookingUpdated,
}: BookingCoordinatorPanelProps) {
  const [org, setOrg] = useState<OrganizationSummary | null>(null);
  const [name, setName] = useState(booking.coordinatorName ?? '');
  const [phone, setPhone] = useState(booking.coordinatorPhone ?? '');
  const [email, setEmail] = useState(booking.coordinatorEmail ?? '');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const inFlight = useRef(false);

  useEffect(() => {
    setName(booking.coordinatorName ?? '');
    setPhone(booking.coordinatorPhone ?? '');
    setEmail(booking.coordinatorEmail ?? '');
  }, [booking.id, booking.coordinatorName, booking.coordinatorPhone, booking.coordinatorEmail]);

  useEffect(() => {
    const orgId = booking.organizationId;
    if (!orgId) {
      setOrg(null);
      return;
    }
    const controller = new AbortController();
    void (async () => {
      try {
        const token = await getToken();
        if (!token) return;
        const detail = await getOrganization(token, orgId, controller.signal);
        if (!controller.signal.aborted) setOrg(detail);
      } catch (err) {
        if (!controller.signal.aborted) {
          setError(err instanceof Error ? err.message : 'Could not load the organization.');
        }
      }
    })();
    return () => controller.abort();
  }, [booking.organizationId, getToken]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (inFlight.current) return;
    inFlight.current = true;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const token = await getToken();
      if (!token) throw new Error('Your session has ended. Sign in again.');
      const updated = await updateBookingCoordinator(token, booking.id, {
        organizationId: org?.id ?? null,
        coordinatorName: name.trim() || null,
        coordinatorPhone: phone.trim() || null,
        coordinatorEmail: email.trim() || null,
      });
      onBookingUpdated(updated);
      setNotice('Organization and coordinator saved.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the coordinator.');
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  };

  return (
    <section aria-labelledby="coordinator-heading" className="studio-card space-y-3">
      <div>
        <h3 id="coordinator-heading" className="text-sm font-semibold text-admin-gray-900">
          Organization and coordinator
        </h3>
        <p className="text-xs text-admin-gray-600">
          For college and company groups. The coordinator is a contact, not a traveller.
        </p>
      </div>
      <form onSubmit={(e) => void submit(e)} className="space-y-3">
        <OrganizationPicker getToken={getToken} value={org} onChange={setOrg} />
        <label className="block space-y-1">
          <span className="text-xs font-medium text-admin-gray-700">Coordinator name</span>
          <input
            value={name}
            maxLength={150}
            onChange={(e) => setName(e.target.value)}
            className={ORG_INPUT}
            autoComplete="off"
          />
        </label>
        <div className="grid gap-2 sm:grid-cols-2">
          <label className="block space-y-1">
            <span className="text-xs font-medium text-admin-gray-700">Coordinator phone</span>
            <input
              type="tel"
              value={phone}
              maxLength={32}
              onChange={(e) => setPhone(e.target.value)}
              className={ORG_INPUT}
              autoComplete="off"
            />
          </label>
          <label className="block space-y-1">
            <span className="text-xs font-medium text-admin-gray-700">Coordinator email</span>
            <input
              type="email"
              value={email}
              maxLength={255}
              onChange={(e) => setEmail(e.target.value)}
              className={ORG_INPUT}
              autoComplete="off"
            />
          </label>
        </div>
        {error && (
          <p role="alert" className="text-sm text-rose-800">
            {error}
          </p>
        )}
        {notice && (
          <p role="status" className="text-sm font-medium text-admin-green-800">
            {notice}
          </p>
        )}
        <button
          type="submit"
          disabled={saving}
          className="min-h-[44px] rounded-xl bg-admin-green-700 px-4 text-sm font-semibold text-white disabled:opacity-50"
        >
          {saving ? 'Saving…' : 'Save'}
        </button>
      </form>
    </section>
  );
}
