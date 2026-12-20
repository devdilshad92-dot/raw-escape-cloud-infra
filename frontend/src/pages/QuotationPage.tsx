import { Download, MessageCircle } from 'lucide-react';
import { useCallback, useEffect, useId, useState, type FormEvent, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Seo } from '../components/seo/Seo';
import { ApiError } from '../services/apiError';
import {
  acceptLinkedQuotation,
  downloadLinkedQuotation,
  openQuotation,
  requestQuotationChanges,
} from '../services/quotationLinkApi';
import type { QuotationDocOption, QuotationLinkResponse } from '../types/quotationLink';
import { formatIsoDate } from '../utils/batchLifecycle';
import { saveBlob } from '../utils/download';

type LoadState = 'loading' | 'ready' | 'not_found' | 'network_error';

const CARD = 'rounded-2xl border border-champagne/40 bg-white p-5 shadow-sm sm:p-7';
const PRIMARY =
  'inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-primary px-5 text-sm font-semibold text-white hover:bg-secondary disabled:opacity-60';
const SECONDARY =
  'inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl border border-primary/30 bg-white px-5 text-sm font-semibold text-primary hover:bg-surface disabled:opacity-60';
const FIELD =
  'w-full rounded-xl border border-outline-variant bg-white px-3 text-base text-primary';

const readToken = (): string => window.location.hash.replace(/^#/, '').trim();
const inr = (amount: number): string =>
  `₹${amount.toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;
const messageOf = (err: unknown, fallback: string): string =>
  err instanceof Error && err.message ? err.message : fallback;

function Section({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className={`${CARD} flex flex-col gap-3`}>
      <h2 id={id} className="font-display text-xl font-semibold text-primary">
        {title}
      </h2>
      {children}
    </section>
  );
}

function Bullets({ items }: { items: string[] }) {
  return (
    <ul className="list-disc space-y-1.5 pl-5 text-sm text-on-surface-variant">
      {items.map((item, index) => (
        <li key={index}>{item}</li>
      ))}
    </ul>
  );
}

function PriceTable({ option }: { option: QuotationDocOption }) {
  return (
    <dl className="flex flex-col gap-2 text-sm text-on-surface-variant">
      {option.items.map((item, index) => (
        <div key={index} className="flex justify-between gap-4">
          <dt className="min-w-0">
            {item.label}
            <span className="block text-xs tabular-nums">
              {item.quantity} × {inr(item.unitAmountInr)}
            </span>
          </dt>
          <dd className="tabular-nums">{inr(item.amountInr)}</dd>
        </div>
      ))}
      {option.discountInr > 0 && (
        <div className="flex justify-between gap-4">
          <dt>Discount</dt>
          <dd className="tabular-nums">−{inr(option.discountInr)}</dd>
        </div>
      )}
      <div className="flex justify-between gap-4 border-t border-champagne/40 pt-2 text-base font-semibold text-primary">
        <dt>Total</dt>
        <dd className="tabular-nums">{inr(option.totalInr)}</dd>
      </div>
    </dl>
  );
}

const STATE_NOTICE: Record<string, string> = {
  EXPIRED: 'This quotation has passed its valid-until date. Ask us for an updated one.',
  DECLINED: 'This quotation is closed. Contact us if you would like a new one.',
  UPDATING: 'We are preparing an updated version. You are looking at the previous one.',
};

/**
 * Private quotation page (`/quotation#<token>`). The token is read from the hash, sent only in
 * request bodies and never stored.
 */
export function QuotationPage() {
  const [token, setToken] = useState(readToken);
  const [load, setLoad] = useState<LoadState>('loading');
  const [data, setData] = useState<QuotationLinkResponse | null>(null);
  const [choice, setChoice] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [agreed, setAgreed] = useState(false);
  const [changes, setChanges] = useState('');
  const [showChanges, setShowChanges] = useState(false);
  const [busy, setBusy] = useState<'pdf' | 'accept' | 'changes' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    const onHashChange = () => setToken(readToken());
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  const fetchQuotation = useCallback(
    async (signal?: AbortSignal) => {
      setError(null);
      setNotice(null);
      if (!token) {
        setLoad('not_found');
        return;
      }
      setLoad('loading');
      try {
        const next = await openQuotation(token, signal);
        if (signal?.aborted) return;
        setData(next);
        const options = next.document.options;
        setChoice(
          next.acceptedOptionKey ??
            (options.find((option) => option.recommended) ?? options[0])?.key ??
            null,
        );
        setAgreed(false);
        setLoad('ready');
      } catch (err) {
        if (signal?.aborted) return;
        const gone = err instanceof ApiError && (err.status === 404 || err.status === 422);
        setLoad(gone ? 'not_found' : 'network_error');
      }
    },
    [token],
  );

  useEffect(() => {
    const controller = new AbortController();
    void fetchQuotation(controller.signal);
    return () => controller.abort();
  }, [fetchQuotation]);

  const run = async (kind: 'pdf' | 'accept' | 'changes', task: () => Promise<void>) => {
    if (busy) return;
    setBusy(kind);
    setError(null);
    setNotice(null);
    try {
      await task();
    } catch (err) {
      setError(messageOf(err, 'Something went wrong. Please try again.'));
    } finally {
      setBusy(null);
    }
  };

  const seo = <Seo title="Your quotation" description="Your private trip quotation." noindex />;

  if (load !== 'ready' || !data) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-surface px-4 py-12">
        {seo}
        <div className={`${CARD} flex w-full max-w-md flex-col gap-4 text-center`}>
          <h1 className="font-display text-2xl font-semibold text-primary">Your quotation</h1>
          {load === 'loading' && (
            <p role="status" className="text-sm text-on-surface-variant">
              Loading your quotation…
            </p>
          )}
          {load === 'not_found' && (
            <div role="alert" className="flex flex-col gap-2 text-sm text-on-surface-variant">
              <p className="font-semibold text-primary">This link has expired or was replaced.</p>
              <p>Ask our team to share a fresh link.</p>
            </div>
          )}
          {load === 'network_error' && (
            <div role="alert" className="flex flex-col gap-4 text-sm text-on-surface-variant">
              <p>We could not load your quotation. Check your connection and try again.</p>
              <button type="button" onClick={() => void fetchQuotation()} className={PRIMARY}>
                Retry
              </button>
            </div>
          )}
          <Link
            to="/"
            className="inline-flex min-h-[44px] items-center justify-center text-sm font-semibold text-primary underline underline-offset-4"
          >
            Back to the website
          </Link>
        </div>
      </main>
    );
  }

  const doc = data.document;
  const hasOptions = doc.options.length > 1;
  const selected = doc.options.find((option) => option.key === choice) ?? doc.options[0];
  const open = data.state === 'OPEN';
  const accepted = data.state === 'ACCEPTED';
  const facts: Array<[string, string]> = [
    [
      'Dates',
      doc.startDate
        ? `${formatIsoDate(doc.startDate)}${doc.endDate ? ` to ${formatIsoDate(doc.endDate)}` : ''}`
        : 'To be agreed',
    ],
    ['Travellers', String(doc.seatCount)],
    ['Valid until', formatIsoDate(doc.validUntil)],
  ];
  if (doc.tripDuration) facts.splice(1, 0, ['Duration', doc.tripDuration]);

  const handleAccept = (event: FormEvent) => {
    event.preventDefault();
    void run('accept', async () => {
      setData(
        await acceptLinkedQuotation({
          token,
          revision: doc.revision,
          optionKey: hasOptions ? selected.key : null,
          name: name.trim(),
          agreed: true,
        }),
      );
    });
  };

  const handleChanges = (event: FormEvent) => {
    event.preventDefault();
    void run('changes', async () => {
      setData(
        await requestQuotationChanges({ token, revision: doc.revision, message: changes.trim() }),
      );
      setChanges('');
      setShowChanges(false);
      setNotice('Your request was sent. We will reply with an updated quotation.');
    });
  };

  return (
    <main className="min-h-screen bg-surface pb-16">
      {seo}
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-5 px-4 py-6 sm:py-10">
        <header className="overflow-hidden rounded-2xl border border-champagne/40 bg-white shadow-sm">
          {doc.coverImageUrl && (
            <img src={doc.coverImageUrl} alt="" className="h-52 w-full object-cover sm:h-72" />
          )}
          <div className="flex flex-col gap-4 p-5 sm:p-7">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.12em] text-champagne-ink">
                {doc.company.name} · Quotation {doc.reference}
                {doc.revision > 1 ? ` · Revision ${doc.revision}` : ''}
              </p>
              <h1 className="mt-1 font-display text-3xl font-semibold text-primary">
                {doc.tripTitle}
              </h1>
              <p className="mt-1 text-sm text-on-surface-variant">
                Prepared for {doc.customerName}
                {doc.tripLocation ? ` · ${doc.tripLocation}` : ''}
              </p>
            </div>
            <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {facts.map(([label, value]) => (
                <div key={label}>
                  <dt className="text-xs text-on-surface-variant">{label}</dt>
                  <dd className="text-sm font-semibold tabular-nums text-primary">{value}</dd>
                </div>
              ))}
            </dl>
            <button
              type="button"
              disabled={busy !== null}
              onClick={() =>
                void run('pdf', async () => {
                  saveBlob(await downloadLinkedQuotation(token), `quotation-${doc.reference}.pdf`);
                })
              }
              className={SECONDARY}
            >
              <Download className="h-4 w-4" aria-hidden="true" />
              {busy === 'pdf' ? 'Preparing…' : 'Download PDF'}
            </button>
          </div>
        </header>

        {accepted && (
          <div role="status" className={`${CARD} border-success`}>
            <p className="font-display text-xl font-semibold text-primary">
              Quotation accepted. Thank you.
            </p>
            <p className="mt-1 text-sm text-on-surface-variant">
              {hasOptions && `You chose ${selected.name}. `}
              Our team will contact you to confirm seats and payment. Seats are not reserved until
              your booking is confirmed.
            </p>
          </div>
        )}
        {STATE_NOTICE[data.state] && (
          <p role="status" className={`${CARD} text-sm font-medium text-primary`}>
            {STATE_NOTICE[data.state]}
          </p>
        )}

        {(doc.note || doc.tripSummary) && (
          <div className={`${CARD} flex flex-col gap-3 text-sm text-on-surface-variant`}>
            {doc.note && <p className="whitespace-pre-line text-base text-primary">{doc.note}</p>}
            {doc.tripSummary && <p className="whitespace-pre-line">{doc.tripSummary}</p>}
          </div>
        )}

        <Section title={!hasOptions ? 'Price' : open ? 'Choose your package' : 'Package options'}>
          {hasOptions ? (
            <fieldset className="flex flex-col gap-3" disabled={!open}>
              <legend className="sr-only">Package options</legend>
              {doc.options.map((option) => {
                const checked = option.key === selected.key;
                return (
                  <label
                    key={option.key}
                    className={`flex cursor-pointer gap-3 rounded-xl border p-4 ${
                      checked ? 'border-primary bg-surface' : 'border-outline-variant bg-white'
                    }`}
                  >
                    <input
                      type="radio"
                      name="package"
                      value={option.key}
                      checked={checked}
                      onChange={() => setChoice(option.key)}
                      className="mt-1 h-5 w-5 shrink-0 accent-primary"
                    />
                    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span className="flex flex-wrap items-baseline justify-between gap-x-3">
                        <span className="font-semibold text-primary">{option.name}</span>
                        <span className="font-semibold tabular-nums text-primary">
                          {inr(option.totalInr)}
                        </span>
                      </span>
                      {option.recommended && (
                        <span className="text-xs font-semibold text-accent-ink">Recommended</span>
                      )}
                      {option.description && (
                        <span className="text-sm text-on-surface-variant">{option.description}</span>
                      )}
                    </span>
                  </label>
                );
              })}
            </fieldset>
          ) : null}
          <PriceTable option={selected} />
          {selected.schedule.length > 0 && (
            <div className="border-t border-champagne/40 pt-3">
              <h3 className="text-sm font-semibold text-primary">Payment schedule</h3>
              <ol className="mt-2 flex flex-col gap-2 text-sm text-on-surface-variant">
                {selected.schedule.map((part, index) => (
                  <li key={index} className="flex justify-between gap-4">
                    <span>
                      {part.label} ({part.percent}%)
                      {part.dueDate && (
                        <span className="block text-xs">Due {formatIsoDate(part.dueDate)}</span>
                      )}
                    </span>
                    <span className="tabular-nums">{inr(part.amountInr)}</span>
                  </li>
                ))}
              </ol>
            </div>
          )}
        </Section>

        {doc.itinerary.length > 0 && (
          <Section title="Itinerary">
            <ol className="flex flex-col gap-4">
              {doc.itinerary.map((day) => (
                <li key={day.day} className="border-l-2 border-champagne/60 pl-4">
                  <p className="text-xs font-semibold text-champagne-ink">Day {day.day}</p>
                  <h3 className="font-semibold text-primary">{day.title}</h3>
                  <p className="whitespace-pre-line text-sm text-on-surface-variant">
                    {day.description}
                  </p>
                </li>
              ))}
            </ol>
          </Section>
        )}

        {doc.stays.length > 0 && (
          <Section title="Where you stay">
            <ul className="flex flex-col gap-3 text-sm text-on-surface-variant">
              {doc.stays.map((stay, index) => (
                <li key={index}>
                  <p className="font-semibold text-primary">
                    {stay.city} · {stay.nights} night{stay.nights === 1 ? '' : 's'}
                  </p>
                  <p>
                    {[stay.name, stay.category].filter(Boolean).join(' · ')}
                    {stay.similar ? ' or similar' : ''}
                  </p>
                </li>
              ))}
            </ul>
            {doc.similarPropertyNote && (
              <p className="text-xs text-on-surface-variant">{doc.similarPropertyNote}</p>
            )}
          </Section>
        )}

        {doc.inclusions.length > 0 && (
          <Section title="Included">
            <Bullets items={doc.inclusions} />
          </Section>
        )}
        {doc.exclusions.length > 0 && (
          <Section title="Not included">
            <Bullets items={doc.exclusions} />
          </Section>
        )}
        {doc.pickupPoints.length > 0 && (
          <Section title="Pickup points">
            <Bullets
              items={doc.pickupPoints.map((p) =>
                [p.name, p.time, p.location].filter(Boolean).join(' · '),
              )}
            />
          </Section>
        )}
        {(doc.terms.length > 0 || doc.cancellation) && (
          <Section title="Terms and cancellation">
            {doc.terms.length > 0 && <Bullets items={doc.terms} />}
            {doc.cancellation && (
              <div className="flex flex-col gap-2 text-sm text-on-surface-variant">
                {doc.cancellation.intro && <p>{doc.cancellation.intro}</p>}
                {doc.cancellation.paragraphs.map((text, index) => (
                  <p key={index}>{text}</p>
                ))}
                {doc.cancellation.items.length > 0 && <Bullets items={doc.cancellation.items} />}
              </div>
            )}
          </Section>
        )}

        {notice && (
          <p role="status" className={`${CARD} text-sm font-medium text-primary`}>
            {notice}
          </p>
        )}
        {error && (
          <div
            role="alert"
            className="flex flex-col gap-3 rounded-2xl border border-error/40 bg-error-container/40 p-4 text-sm text-error"
          >
            <p>{error}</p>
            <button type="button" onClick={() => void fetchQuotation()} className={SECONDARY}>
              Reload quotation
            </button>
          </div>
        )}

        {open && (
          <Section title="Accept this quotation">
            <form onSubmit={handleAccept} className="flex flex-col gap-4">
              <p className="text-sm text-on-surface-variant">
                {hasOptions ? `${selected.name}, ` : ''}
                <strong className="tabular-nums text-primary">{inr(selected.totalInr)}</strong> for{' '}
                {doc.seatCount} traveller{doc.seatCount === 1 ? '' : 's'}. Accepting takes no payment
                and does not reserve seats. Our team confirms both with you next.
              </p>
              <label className="flex flex-col gap-1 text-sm font-medium text-primary">
                Your full name
                <input
                  type="text"
                  required
                  minLength={2}
                  maxLength={150}
                  autoComplete="name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className={`${FIELD} min-h-[48px]`}
                />
              </label>
              <label className="flex items-start gap-3 text-sm text-on-surface-variant">
                <input
                  type="checkbox"
                  required
                  checked={agreed}
                  onChange={(e) => setAgreed(e.target.checked)}
                  className="mt-0.5 h-5 w-5 shrink-0 accent-primary"
                />
                I have read this quotation and its terms, and I accept them.
              </label>
              <button
                type="submit"
                disabled={busy !== null || !agreed || name.trim().length < 2}
                className={PRIMARY}
              >
                {busy === 'accept' ? 'Accepting…' : 'Accept quotation'}
              </button>
            </form>
            <div className="border-t border-champagne/40 pt-3">
              {data.changeRequestedAt && !notice && (
                <p className="mb-3 text-sm text-on-surface-variant">
                  You asked for changes. We will reply with an updated quotation.
                </p>
              )}
              {showChanges ? (
                <form onSubmit={handleChanges} className="flex flex-col gap-3">
                  <label className="flex flex-col gap-1 text-sm font-medium text-primary">
                    What would you like changed?
                    <textarea
                      required
                      rows={4}
                      minLength={5}
                      maxLength={1000}
                      value={changes}
                      onChange={(e) => setChanges(e.target.value)}
                      className={`${FIELD} py-2`}
                    />
                  </label>
                  <button
                    type="submit"
                    disabled={busy !== null || changes.trim().length < 5}
                    className={PRIMARY}
                  >
                    {busy === 'changes' ? 'Sending…' : 'Send request'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowChanges(false)}
                    className={SECONDARY}
                  >
                    Cancel
                  </button>
                </form>
              ) : (
                <button type="button" onClick={() => setShowChanges(true)} className={SECONDARY}>
                  Request changes
                </button>
              )}
            </div>
          </Section>
        )}

        <footer className="flex flex-col items-center gap-2 text-center text-sm text-on-surface-variant">
          {doc.company.whatsappUrl && (
            <a
              href={doc.company.whatsappUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-[44px] items-center gap-2 font-semibold text-primary underline underline-offset-4"
            >
              <MessageCircle className="h-4 w-4" aria-hidden="true" />
              Ask us on WhatsApp
            </a>
          )}
          <p>{[...doc.company.phones, doc.company.email].filter(Boolean).join(' · ')}</p>
        </footer>
      </div>
    </main>
  );
}
