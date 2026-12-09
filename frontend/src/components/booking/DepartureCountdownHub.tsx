import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { updateBookingEmergencyContacts } from '../../services/bookingApi';
import type { BookingReservation, EmergencyContactInput } from '../../types/booking';
import type { DepartureHubConfig } from '../../types/landing';
import { buildGoogleCalendarUrl, downloadCalendarIcs } from '../../utils/passExports';

interface DepartureCountdownHubProps {
  booking: BookingReservation;
  config: DepartureHubConfig;
  siteTitle?: string;
  auth: { email?: string; token?: string | null };
  /** 0-100 progress percentage from the interactive packing list (null when no checklist exists). */
  packingPercent: number | null;
  onBookingUpdated: (updated: BookingReservation) => void;
}

interface CountdownParts {
  departed: boolean;
  days: number;
  hours: number;
  minutes: number;
}

function computeCountdown(startDateIso: string, nowMs: number): CountdownParts {
  const targetMs = new Date(`${startDateIso}T00:00:00`).getTime();
  if (Number.isNaN(targetMs)) {
    return { departed: false, days: 0, hours: 0, minutes: 0 };
  }
  const diffMs = targetMs - nowMs;
  if (diffMs <= 0) {
    return { departed: true, days: 0, hours: 0, minutes: 0 };
  }
  const totalMinutes = Math.floor(diffMs / 60000);
  const days = Math.floor(totalMinutes / (60 * 24));
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
  const minutes = totalMinutes % 60;
  return { departed: false, days, hours, minutes };
}

/**
 * Post-booking departure countdown, 3-step readiness progress bar, calendar sync with meeting coordinates,
 * and emergency contact completion form for confirmed upcoming treks.
 */
export function DepartureCountdownHub({
  booking,
  config,
  siteTitle,
  auth,
  packingPercent,
  onBookingUpdated,
}: DepartureCountdownHubProps) {
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [contacts, setContacts] = useState<EmergencyContactInput[]>(() =>
    booking.travelers.map((t) => ({
      travelerId: t.id,
      name: t.emergencyContactName ?? '',
      phone: t.emergencyContactPhone ?? '',
    })),
  );
  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);

  useEffect(() => {
    setContacts(
      booking.travelers.map((t) => ({
        travelerId: t.id,
        name: t.emergencyContactName ?? '',
        phone: t.emergencyContactPhone ?? '',
      })),
    );
  }, [booking.travelers]);

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 60000);
    return () => window.clearInterval(id);
  }, []);

  const countdown = useMemo(
    () => computeCountdown(booking.batch.startDate, nowMs),
    [booking.batch.startDate, nowMs],
  );

  if (!config.enabled || booking.status !== 'CONFIRMED') {
    return null;
  }

  const paymentReady = booking.status === 'CONFIRMED';
  const contactsReady =
    booking.travelers.length > 0 &&
    booking.travelers.every(
      (t) => Boolean(t.emergencyContactName?.trim()) && Boolean(t.emergencyContactPhone?.trim()),
    );
  const hasPacking = Boolean(booking.packingList && booking.packingList.length > 0);
  const effectivePackingPct = hasPacking ? (packingPercent ?? 0) : 100;
  const packingReady = effectivePackingPct >= 100;

  const readinessPercent = Math.round(
    ((paymentReady ? 1 : 0) + (contactsReady ? 1 : 0) + effectivePackingPct / 100) * (100 / 3),
  );

  const handleFieldChange = (travelerId: string, field: 'name' | 'phone', value: string) => {
    setContacts((current) =>
      current.map((entry) =>
        entry.travelerId === travelerId ? { ...entry, [field]: value } : entry,
      ),
    );
  };

  const handleSaveContacts = async (e: FormEvent) => {
    e.preventDefault();
    setSaveError(null);
    setSaveMessage(null);

    const trimmed = contacts.map((c) => ({
      travelerId: c.travelerId,
      name: c.name.trim(),
      phone: c.phone.trim(),
    }));

    for (const item of trimmed) {
      if (item.name.length < 2) {
        setSaveError('Please enter an emergency contact name (at least 2 characters) for each traveller.');
        return;
      }
      if (item.phone.length < 7) {
        setSaveError('Please enter a valid emergency contact phone number (at least 7 digits).');
        return;
      }
    }

    setIsSaving(true);
    try {
      const updated = await updateBookingEmergencyContacts(booking.publicReference, auth, {
        contacts: trimmed,
      });
      onBookingUpdated(updated);
      setSaveMessage(config.contactsSavedMessage);
    } catch (err: unknown) {
      setSaveError(err instanceof Error ? err.message : 'Unable to save emergency contacts.');
    } finally {
      setIsSaving(false);
    }
  };

  const mapsHref =
    booking.meetingPoint?.latitude != null && booking.meetingPoint?.longitude != null
      ? `https://maps.google.com/?q=${booking.meetingPoint.latitude},${booking.meetingPoint.longitude}`
      : null;

  return (
    <section
      aria-labelledby="departure-hub-heading"
      data-testid="departure-countdown-hub"
      className="p-gutter-lg rounded-xl border border-primary/30 bg-surface-container-low flex flex-col gap-gutter-lg"
    >
      <div className="flex flex-wrap items-center justify-between gap-gutter-md">
        <div>
          <h2 id="departure-hub-heading" className="font-headline text-headline-sm text-on-surface">
            {config.countdownHeading}
          </h2>
          <p className="font-body text-body-sm text-on-surface-variant">
            {booking.batch.batchCode} · Starts {booking.batch.startDate}
          </p>
        </div>

        {countdown.departed ? (
          <p
            data-testid="countdown-departed"
            className="px-gutter-md py-gutter-xs rounded-full bg-primary-container text-on-primary-container font-label text-label-md"
          >
            {config.departedMessage}
          </p>
        ) : (
          <div
            data-testid="countdown-timer"
            className="flex items-center gap-gutter-sm font-mono text-mono-sm"
          >
            <div className="px-gutter-md py-gutter-xs rounded-lg bg-surface border border-outline-variant text-center">
              <span className="block font-headline text-title-lg text-primary tabular-nums">
                {countdown.days}
              </span>
              <span className="text-[11px] text-on-surface-variant">Days</span>
            </div>
            <div className="px-gutter-md py-gutter-xs rounded-lg bg-surface border border-outline-variant text-center">
              <span className="block font-headline text-title-lg text-primary tabular-nums">
                {countdown.hours}
              </span>
              <span className="text-[11px] text-on-surface-variant">Hrs</span>
            </div>
            <div className="px-gutter-md py-gutter-xs rounded-lg bg-surface border border-outline-variant text-center">
              <span className="block font-headline text-title-lg text-primary tabular-nums">
                {countdown.minutes}
              </span>
              <span className="text-[11px] text-on-surface-variant">Min</span>
            </div>
          </div>
        )}
      </div>

      <div className="flex flex-col gap-gutter-sm">
        <div className="flex items-baseline justify-between gap-gutter-sm">
          <h3 className="font-headline text-title-md text-on-surface">{config.readinessHeading}</h3>
          <span
            data-testid="hub-readiness-percent"
            className="font-mono text-mono-sm text-primary tabular-nums"
          >
            {readinessPercent}% ready
          </span>
        </div>

        <div
          role="progressbar"
          aria-label={config.readinessHeading}
          aria-valuenow={readinessPercent}
          aria-valuemin={0}
          aria-valuemax={100}
          className="w-full h-2.5 rounded-full bg-surface-container overflow-hidden"
        >
          <div
            style={{ transform: `scaleX(${readinessPercent / 100})` }}
            className="h-full w-full origin-left bg-primary rounded-full motion-safe:transition-transform"
          />
        </div>

        <ul className="grid grid-cols-1 sm:grid-cols-3 gap-gutter-sm text-xs">
          <li
            className={`px-gutter-md py-gutter-xs rounded-lg border ${
              paymentReady
                ? 'border-success/40 bg-success/10 text-on-surface'
                : 'border-outline-variant bg-surface text-on-surface-variant'
            }`}
          >
            {paymentReady ? '✓ ' : '○ '}
            {config.paymentStepLabel}
          </li>
          <li
            className={`px-gutter-md py-gutter-xs rounded-lg border ${
              contactsReady
                ? 'border-success/40 bg-success/10 text-on-surface'
                : 'border-outline-variant bg-surface text-on-surface-variant'
            }`}
          >
            {contactsReady ? '✓ ' : '○ '}
            {config.contactsStepLabel}
          </li>
          <li
            className={`px-gutter-md py-gutter-xs rounded-lg border ${
              packingReady
                ? 'border-success/40 bg-success/10 text-on-surface'
                : 'border-outline-variant bg-surface text-on-surface-variant'
            }`}
          >
            {packingReady ? '✓ ' : '○ '}
            {config.packingStepLabel}
            {hasPacking ? ` (${effectivePackingPct}%)` : ''}
          </li>
        </ul>
      </div>

      <div className="p-gutter-md rounded-lg bg-surface border border-outline-variant flex flex-wrap items-center justify-between gap-gutter-md">
        <div className="flex flex-col gap-0.5">
          <p className="font-label text-label-md text-on-surface">{config.calendarHeading}</p>
          {booking.meetingPoint && (
            <p className="font-body text-body-sm text-on-surface-variant">
              Meeting point: {booking.meetingPoint.name} ({booking.meetingPoint.time})
              {mapsHref && (
                <>
                  {' '}
                  ·{' '}
                  <a
                    href={mapsHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-primary underline"
                  >
                    Open in Maps
                  </a>
                </>
              )}
            </p>
          )}
        </div>

        <div className="flex flex-wrap gap-gutter-sm">
          <a
            href={buildGoogleCalendarUrl(booking, siteTitle)}
            target="_blank"
            rel="noopener noreferrer"
            className="min-h-[40px] px-gutter-md rounded-md border border-outline bg-surface text-on-surface font-label text-label-md hover:bg-surface-container inline-flex items-center justify-center"
          >
            {config.googleCalendarLabel}
          </a>
          <button
            type="button"
            onClick={() => downloadCalendarIcs(booking, siteTitle)}
            className="min-h-[40px] px-gutter-md rounded-md bg-secondary-container text-on-secondary-container font-label text-label-md hover:opacity-90"
          >
            {config.icsLabel}
          </button>
        </div>
      </div>

      {!countdown.departed && booking.travelers.length > 0 && (
        <form
          onSubmit={handleSaveContacts}
          noValidate
          className="pt-gutter-md border-t border-outline-variant flex flex-col gap-gutter-md"
        >
          <div>
            <h3 className="font-headline text-title-md text-on-surface">{config.contactsHeading}</h3>
            {config.contactsIntro && (
              <p className="font-body text-body-sm text-on-surface-variant">{config.contactsIntro}</p>
            )}
          </div>

          {saveError && (
            <p
              role="alert"
              className="px-gutter-md py-gutter-sm rounded-md bg-error-container text-on-error-container font-body text-body-sm"
            >
              {saveError}
            </p>
          )}

          {saveMessage && (
            <p
              role="status"
              className="px-gutter-md py-gutter-sm rounded-md bg-primary-container text-on-primary-container font-body text-body-sm"
            >
              {saveMessage}
            </p>
          )}

          <div className="flex flex-col gap-gutter-sm">
            {booking.travelers.map((traveler, index) => {
              const draft = contacts[index] ?? { travelerId: traveler.id, name: '', phone: '' };
              return (
                <div
                  key={traveler.id}
                  className="p-gutter-sm rounded-lg bg-surface border border-outline-variant grid grid-cols-1 sm:grid-cols-3 gap-gutter-sm items-center"
                >
                  <p className="font-label text-label-md text-on-surface">{traveler.fullName}</p>
                  <input
                    type="text"
                    aria-label={`${traveler.fullName} emergency contact name`}
                    placeholder="Contact person name"
                    value={draft.name}
                    onChange={(e) => handleFieldChange(traveler.id, 'name', e.target.value)}
                    className="min-h-[40px] px-gutter-sm rounded border border-outline bg-surface font-body text-body-sm text-on-surface"
                  />
                  <input
                    type="tel"
                    aria-label={`${traveler.fullName} emergency contact phone`}
                    placeholder="+91 98..."
                    value={draft.phone}
                    onChange={(e) => handleFieldChange(traveler.id, 'phone', e.target.value)}
                    className="min-h-[40px] px-gutter-sm rounded border border-outline bg-surface font-mono text-body-sm text-on-surface"
                  />
                </div>
              );
            })}
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={isSaving}
              className="min-h-[44px] px-gutter-lg rounded-md bg-primary text-on-primary font-label text-label-lg hover:bg-primary/90 disabled:opacity-50"
            >
              {isSaving ? 'Saving...' : config.contactsSaveLabel}
            </button>
          </div>
        </form>
      )}
    </section>
  );
}

