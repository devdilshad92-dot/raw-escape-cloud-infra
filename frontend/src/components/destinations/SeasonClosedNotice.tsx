import { BellRing, CheckCircle2 } from 'lucide-react';
import { useId, useState, type FormEvent } from 'react';
import { submitLead } from '../../services/landingApi';
import { phoneError } from '../../utils/phone';

interface SeasonClosedNoticeProps {
  tripSlug: string;
  tripTitle: string;
  reopensLabel?: string | null;
  seasonalNotice?: string | null;
}

const FIELD_CLASS =
  'min-h-[48px] w-full rounded-xl border border-stone-200 bg-surface-container-lowest px-3 font-body text-body-md text-on-surface focus:outline-none focus:ring-2 focus:ring-primary';

/**
 * Banner for a `SEASONALLY_CLOSED` trek: the CMS reopening label and notice, plus a
 * "Notify Me" form that records a `SEASON_NOTIFY` lead for when bookings open again.
 */
export function SeasonClosedNotice({
  tripSlug,
  tripTitle,
  reopensLabel,
  seasonalNotice,
}: SeasonClosedNoticeProps) {
  const headingId = useId();
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [isSending, setIsSending] = useState(false);
  const [isDone, setIsDone] = useState(false);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const name = fullName.trim();
    if (name.length < 2) {
      setError('Please enter your name.');
      return;
    }
    const phoneProblem = phoneError(phone);
    if (phoneProblem) {
      setError(phoneProblem);
      return;
    }
    setError(null);
    setIsSending(true);
    try {
      await submitLead({
        fullName: name,
        phone,
        interestedTripSlug: tripSlug,
        sourceChannel: 'SEASON_NOTIFY',
        sourcePage: `/destinations/${tripSlug}`,
      });
      setIsDone(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'We could not save your request.');
    } finally {
      setIsSending(false);
    }
  };

  return (
    <section
      id="season-notify"
      aria-labelledby={headingId}
      data-testid="season-closed-notice"
      className="scroll-mt-24 flex flex-col gap-gutter-md rounded-3xl border border-accent/40 bg-accent-container/40 p-5 md:p-gutter-lg"
    >
      <div className="flex flex-col gap-1.5">
        <span className="self-start rounded-full bg-accent px-3 py-1 font-label text-label-sm uppercase tracking-[0.12em] text-on-accent">
          {reopensLabel || 'Seasonally closed'}
        </span>
        <h2 id={headingId} className="font-display text-headline-sm text-on-surface text-balance">
          {tripTitle} is resting for the season
        </h2>
        {seasonalNotice && (
          <p className="font-body text-body-md text-on-surface-variant whitespace-pre-line">
            {seasonalNotice}
          </p>
        )}
      </div>

      {isDone ? (
        <p role="status" className="flex items-center gap-2 font-body text-body-md text-primary">
          <CheckCircle2 className="h-5 w-5 shrink-0" aria-hidden="true" />
          You are on the list. We will message you on WhatsApp the moment dates open.
        </p>
      ) : (
        <form onSubmit={handleSubmit} noValidate className="grid gap-2.5 sm:grid-cols-2">
          <label className="flex flex-col gap-1">
            <span className="font-label text-label-sm text-on-surface-variant">Full name</span>
            <input
              type="text"
              autoComplete="name"
              maxLength={120}
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              className={FIELD_CLASS}
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-label text-label-sm text-on-surface-variant">WhatsApp number</span>
            <input
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              maxLength={32}
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              className={`${FIELD_CLASS} tabular-nums`}
            />
          </label>
          {error && (
            <p role="alert" className="sm:col-span-2 font-body text-body-sm text-error">
              {error}
            </p>
          )}
          <button
            type="submit"
            disabled={isSending}
            className="sm:col-span-2 inline-flex min-h-[48px] items-center justify-center gap-2 rounded-full bg-pine-gradient px-6 font-label text-label-lg text-on-primary shadow-card transition-transform active:scale-[0.98] disabled:opacity-60"
          >
            <BellRing className="h-4 w-4" aria-hidden="true" />
            {isSending ? 'Saving…' : 'Notify Me When Season Opens'}
          </button>
        </form>
      )}
    </section>
  );
}
