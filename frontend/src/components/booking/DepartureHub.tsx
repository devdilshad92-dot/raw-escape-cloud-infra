import { useEffect, useState } from 'react';
import type { BookingReservation } from '../../types/booking';
import type { DepartureHub as DepartureHubConfig } from '../../types/landing';
import {
  countdownTo,
  readinessPercent,
  readinessSteps,
  type ReadinessStepKey,
} from '../../utils/departureHub';
import {
  buildGoogleCalendarUrl,
  downloadCalendarIcs,
  meetingPointMapUrl,
} from '../../utils/passExports';
import { CheckIcon } from '../common/Icons';

interface DepartureHubProps {
  booking: BookingReservation;
  config: DepartureHubConfig;
  packing: { packed: number; total: number };
  siteTitle?: string;
}

const COUNTDOWN_TICK_MS = 30_000;

/** Confirmed-booking hub: countdown to departure, readiness progress and calendar links. */
export function DepartureHub({ booking, config, packing, siteTitle }: DepartureHubProps) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), COUNTDOWN_TICK_MS);
    return () => window.clearInterval(timer);
  }, []);

  const countdown = countdownTo(booking.batch.startDate, now);
  const steps = readinessSteps(booking, packing);
  const percent = readinessPercent(steps);
  const stepLabels: Record<ReadinessStepKey, string> = {
    payment: config.paymentStepLabel,
    contacts: config.contactsStepLabel,
    packing: config.packingStepLabel,
  };
  const mapUrl = meetingPointMapUrl(booking);

  return (
    <section
      aria-label={config.countdownHeading}
      data-testid="departure-hub"
      className="flex flex-col gap-gutter-lg p-gutter-lg rounded-xl border border-outline-variant bg-surface-container-low"
    >
      <div className="flex flex-col gap-gutter-sm">
        <h2 className="font-headline text-title-lg text-on-surface">{config.countdownHeading}</h2>
        {countdown ? (
          <dl data-testid="countdown" className="grid grid-cols-3 gap-gutter-sm max-w-sm">
            {(
              [
                ['days', countdown.days],
                ['hours', countdown.hours],
                ['minutes', countdown.minutes],
              ] as const
            ).map(([unit, value]) => (
              <div
                key={unit}
                className="flex flex-col-reverse items-center gap-1 py-gutter-sm rounded-md bg-primary text-on-primary"
              >
                <dt className="font-label text-label-sm capitalize">{unit}</dt>
                <dd className="font-headline text-headline-lg tabular-nums">{value}</dd>
              </div>
            ))}
          </dl>
        ) : (
          <p className="font-body text-body-lg text-on-surface">{config.departedMessage}</p>
        )}
      </div>

      <div className="flex flex-col gap-gutter-sm">
        <div className="flex items-baseline justify-between gap-gutter-md">
          <h3 id="readiness-progress-heading" className="font-label text-label-lg text-on-surface">
            {config.readinessHeading}
          </h3>
          <span className="font-mono text-mono-md text-on-surface tabular-nums">{percent}%</span>
        </div>
        <div
          role="progressbar"
          aria-labelledby="readiness-progress-heading"
          aria-valuenow={percent}
          aria-valuemin={0}
          aria-valuemax={100}
          className="h-3 w-full rounded-full bg-surface-container overflow-hidden"
        >
          <div
            style={{ transform: `scaleX(${percent / 100})` }}
            className="h-full w-full origin-left rounded-full bg-success transition-transform duration-surface-enter motion-reduce:transition-none"
          />
        </div>
        <ul className="flex flex-col gap-gutter-xs">
          {steps.map((step) => {
            const done = step.progress >= 1;
            return (
              <li
                key={step.key}
                data-testid={`readiness-step-${step.key}`}
                data-done={done}
                className="flex items-center gap-gutter-sm font-body text-body-md text-on-surface"
              >
                <span
                  aria-hidden="true"
                  className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border ${
                    done ? 'border-success bg-success text-on-success' : 'border-outline bg-surface'
                  }`}
                >
                  {done && <CheckIcon className="h-4 w-4" />}
                </span>
                <span>
                  {stepLabels[step.key]}
                  <span className="sr-only">{done ? ' (done)' : ' (not done yet)'}</span>
                  {step.detail && (
                    <span className="ml-gutter-xs font-mono text-mono-sm text-on-surface-variant tabular-nums">
                      {step.detail}
                    </span>
                  )}
                </span>
              </li>
            );
          })}
        </ul>
      </div>

      <div className="flex flex-col gap-gutter-sm">
        <h3 className="font-label text-label-lg text-on-surface">{config.calendarHeading}</h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-sm">
          <a
            href={buildGoogleCalendarUrl(booking, siteTitle)}
            target="_blank"
            rel="noopener noreferrer"
            className="min-h-[48px] px-gutter-lg rounded-md border border-outline bg-surface text-on-surface font-label text-label-lg hover:bg-surface-container transition-colors inline-flex items-center justify-center"
          >
            {config.googleCalendarLabel}
          </a>
          <button
            type="button"
            onClick={() => downloadCalendarIcs(booking, siteTitle)}
            className="min-h-[48px] px-gutter-lg rounded-md bg-secondary-container text-on-secondary-container font-label text-label-lg hover:opacity-90 transition-opacity"
          >
            {config.icsLabel}
          </button>
        </div>
        {booking.meetingPoint && (
          <p className="font-body text-body-md text-on-surface-variant">
            Meeting point: {booking.meetingPoint.name}
            {booking.meetingPoint.time ? ` · ${booking.meetingPoint.time}` : ''}
            {mapUrl && (
              <>
                {' · '}
                <a
                  href={mapUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="underline text-primary"
                >
                  Open in Maps
                </a>
              </>
            )}
          </p>
        )}
      </div>
    </section>
  );
}
