import { useState, type FormEvent } from 'react';
import { updateEmergencyContacts } from '../../services/bookingApi';
import type { BookingReservation, EmergencyContactInput } from '../../types/booking';
import type { DepartureHub } from '../../types/landing';
import { isValidPhone } from '../../utils/departureHub';

interface EmergencyContactsFormProps {
  booking: BookingReservation;
  config: DepartureHub;
  auth: { email?: string; token?: string | null };
  onUpdated: (booking: BookingReservation) => void;
}

type Draft = Record<string, { name: string; phone: string }>;

function draftFrom(booking: BookingReservation): Draft {
  return Object.fromEntries(
    booking.travelers.map((traveler) => [
      traveler.id,
      {
        name: traveler.emergencyContactName ?? '',
        phone: traveler.emergencyContactPhone ?? '',
      },
    ]),
  );
}

/** Booking-pass form for adding each traveller's emergency contact before departure. */
export function EmergencyContactsForm({
  booking,
  config,
  auth,
  onUpdated,
}: EmergencyContactsFormProps) {
  const [draft, setDraft] = useState<Draft>(() => draftFrom(booking));
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  const set = (id: string, patch: Partial<Draft[string]>) => {
    setSaved(false);
    setDraft((prev) => ({ ...prev, [id]: { ...prev[id], ...patch } }));
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const contacts: EmergencyContactInput[] = [];
    for (const traveler of booking.travelers) {
      const row = draft[traveler.id] ?? { name: '', phone: '' };
      const name = row.name.split(/\s+/).filter(Boolean).join(' ');
      const phone = row.phone.trim();
      if (!name && !phone) continue;
      if (name.length < 2) {
        setError(`Add a contact name for ${traveler.fullName}.`);
        return;
      }
      if (!isValidPhone(phone)) {
        setError(`Enter a valid phone number for ${traveler.fullName}'s contact.`);
        return;
      }
      contacts.push({ travelerId: traveler.id, name, phone });
    }
    if (contacts.length === 0) {
      setError('Add at least one emergency contact.');
      return;
    }

    setError(null);
    setIsSaving(true);
    try {
      const updated = await updateEmergencyContacts(booking.publicReference, contacts, auth);
      setDraft(draftFrom(updated));
      setSaved(true);
      onUpdated(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save the emergency contacts.');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <section
      aria-labelledby="emergency-contacts-heading"
      className="flex flex-col gap-gutter-md p-gutter-lg rounded-xl border border-outline-variant bg-surface"
    >
      <div className="flex flex-col gap-1">
        <h2 id="emergency-contacts-heading" className="font-headline text-title-lg text-on-surface">
          {config.contactsHeading}
        </h2>
        {config.contactsIntro && (
          <p className="font-body text-body-md text-on-surface-variant">{config.contactsIntro}</p>
        )}
      </div>
      <form onSubmit={submit} noValidate className="flex flex-col gap-gutter-md">
        {booking.travelers.map((traveler) => (
          <fieldset key={traveler.id} className="flex flex-col gap-gutter-sm">
            <legend className="mb-gutter-xs font-label text-label-lg text-on-surface">
              {traveler.fullName}
            </legend>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-sm">
              <label className="flex flex-col gap-1">
                <span className="font-label text-label-sm text-on-surface-variant">
                  Contact name
                </span>
                <input
                  type="text"
                  autoComplete="off"
                  maxLength={150}
                  value={draft[traveler.id]?.name ?? ''}
                  onChange={(e) => set(traveler.id, { name: e.target.value })}
                  className="min-h-[44px] rounded-md border border-outline-variant bg-surface px-gutter-sm font-body text-body-md"
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="font-label text-label-sm text-on-surface-variant">
                  Contact phone
                </span>
                <input
                  type="tel"
                  autoComplete="off"
                  maxLength={32}
                  value={draft[traveler.id]?.phone ?? ''}
                  onChange={(e) => set(traveler.id, { phone: e.target.value })}
                  className="min-h-[44px] rounded-md border border-outline-variant bg-surface px-gutter-sm font-mono text-mono-md"
                />
              </label>
            </div>
          </fieldset>
        ))}
        {error && (
          <p role="alert" className="font-body text-body-md text-error">
            {error}
          </p>
        )}
        {saved && (
          <p role="status" className="font-body text-body-md text-success">
            {config.contactsSavedMessage}
          </p>
        )}
        <button
          type="submit"
          disabled={isSaving}
          className="self-start min-h-[48px] px-gutter-xl rounded-md bg-primary text-on-primary font-label text-label-lg hover:bg-secondary disabled:opacity-60 transition-colors"
        >
          {isSaving ? 'Saving…' : config.contactsSaveLabel}
        </button>
      </form>
    </section>
  );
}
