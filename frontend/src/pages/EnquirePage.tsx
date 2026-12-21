import { canBookOnline } from '../utils/batchSeats';
import { ArrowRight, CheckCircle2, Download, Map, MessageCircle, Zap } from 'lucide-react';
import { useEffect, useId, useMemo, useState, type FormEvent } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { RawEscapeMark } from '../components/common/Icons';
import { Seo } from '../components/seo/Seo';
import { fetchPublicBrochure } from '../services/brochureApi';
import {
  fetchPublicSettings,
  fetchPublicTripDetail,
  fetchPublicTrips,
  submitLead,
} from '../services/landingApi';
import type {
  LeadGroupSize,
  LeadSubmitInput,
  SiteSettings,
  TripDetail,
  TripSummary,
} from '../types/landing';
import { themeTemplateKey } from '../types/brochure';
import { saveBlob } from '../utils/download';
import { phoneError } from '../utils/phone';
import { formatInr } from '../utils/tripPackages';
import { buildWhatsAppPrefillUrl } from '../utils/whatsappPrefill';

type CampaignSource = NonNullable<LeadSubmitInput['campaignSource']>;

const CAMPAIGN_SOURCES: readonly CampaignSource[] = ['instagram', 'whatsapp', 'meta_ad'];
const GROUP_SIZES: readonly LeadGroupSize[] = ['1', '2-3', '4-6', '7+'];
const GROUP_SIZE_LABELS: Record<LeadGroupSize, string> = {
  '1': 'Just me',
  '2-3': '2–3',
  '4-6': '4–6',
  '7+': '7+',
};

type EnquiryType = 'ORDINARY' | 'COLLEGE' | 'COMPANY';
const ENQUIRY_TYPES: readonly { value: EnquiryType; label: string }[] = [
  { value: 'ORDINARY', label: 'Just us' },
  { value: 'COLLEGE', label: 'College' },
  { value: 'COMPANY', label: 'Company' },
];

// Stitch "Find your trek": pill-shaped fields on a soft card.
const FIELD_CLASS =
  'min-h-[48px] w-full rounded-full border border-stone-200 bg-surface-container-lowest px-5 font-body text-body-md text-on-surface placeholder:text-on-surface-variant/60 focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary';
const LABEL_CLASS = 'font-label text-label-sm text-on-surface';

function toCampaignSource(raw: string | null): CampaignSource | null {
  const value = raw?.trim().toLowerCase();
  return CAMPAIGN_SOURCES.find((source) => source === value) ?? null;
}

/** The next twelve months starting with the current one, as `{ value: 1-12, label }`. */
function upcomingMonths(now = new Date()): { value: number; label: string }[] {
  const formatter = new Intl.DateTimeFormat('en-IN', { month: 'long', year: 'numeric' });
  return Array.from({ length: 12 }, (_, offset) => {
    const date = new Date(now.getFullYear(), now.getMonth() + offset, 1);
    return { value: date.getMonth() + 1, label: formatter.format(date) };
  });
}

function fillTemplate(template: string, values: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) => values[key] ?? match);
}

interface PriceSummary {
  fromInr: number;
  tiers: { id: string; name: string; priceInr: number }[];
  advanceInr: number | null;
  nextDeparture: string | null;
  nextBatchId: string | null;
  nextBatchLine: string | null;
}

function summarisePrice(trip: TripDetail): PriceSummary {
  const tiers = (trip.packages ?? []).map(({ id, name, priceInr }) => ({ id, name, priceInr }));
  const openBatches = trip.batches.filter(canBookOnline);
  const next = openBatches[0] ?? null;
  const fromInr = tiers.length
    ? Math.min(...tiers.map((tier) => tier.priceInr))
    : (next?.priceInr ?? trip.basePriceInr);
  return {
    fromInr,
    tiers,
    advanceInr: next?.advanceAmountInr ?? null,
    nextBatchId: next?.id ?? null,
    nextBatchLine: next
      ? [next.batchCode, trip.durationLabel, `${next.seatsLeft} ${next.seatsLeft === 1 ? 'seat' : 'seats'} left`]
          .filter(Boolean)
          .join(' • ')
      : null,
    nextDeparture: next
      ? new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }).format(
          new Date(next.startDate),
        )
      : null,
  };
}

/**
 * `/enquire` — the link shared from Instagram bios, WhatsApp replies and Meta ads. A short
 * qualification form records the lead (`ENQUIRE_LINK`, tagged with `?source=`), then unlocks
 * the trek brochure, a starting-price breakdown and a pre-filled WhatsApp chat.
 */
export function EnquirePage() {
  const [searchParams] = useSearchParams();
  const location = useLocation();
  const formId = useId();
  const campaignSource = toCampaignSource(searchParams.get('source'));
  const requestedTrip = searchParams.get('trip');
  const months = useMemo(() => upcomingMonths(), []);

  const [settings, setSettings] = useState<SiteSettings | null>(null);
  const [trips, setTrips] = useState<TripSummary[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [tripSlug, setTripSlug] = useState('');
  const [month, setMonth] = useState('');
  const [enquiryType, setEnquiryType] = useState<EnquiryType>('ORDINARY');
  const [organization, setOrganization] = useState('');
  const [headcount, setHeadcount] = useState('');
  const [groupSize, setGroupSize] = useState<LeadGroupSize | ''>('');
  const [error, setError] = useState<string | null>(null);
  const [isSending, setIsSending] = useState(false);
  const [isUnlocked, setIsUnlocked] = useState(false);

  const [tripDetail, setTripDetail] = useState<TripDetail | null>(null);
  const [isDownloading, setIsDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    Promise.all([
      fetchPublicSettings(controller.signal),
      fetchPublicTrips({}, controller.signal).catch(() => [] as TripSummary[]),
    ])
      .then(([nextSettings, nextTrips]) => {
        setSettings(nextSettings);
        setTrips(nextTrips);
        if (requestedTrip && nextTrips.some((trip) => trip.slug === requestedTrip)) {
          setTripSlug(requestedTrip);
        }
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        setLoadError(err instanceof Error ? err.message : 'Unable to load this page.');
      });
    return () => controller.abort();
  }, [requestedTrip]);

  useEffect(() => {
    if (!isUnlocked || !tripSlug) return undefined;
    const controller = new AbortController();
    fetchPublicTripDetail(tripSlug, controller.signal)
      .then(setTripDetail)
      .catch(() => setTripDetail(null));
    return () => controller.abort();
  }, [isUnlocked, tripSlug]);

  const page = settings?.enquiryPage ?? null;
  const selectedTrip = trips.find((trip) => trip.slug === tripSlug) ?? null;
  const price = tripDetail ? summarisePrice(tripDetail) : null;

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
    const isInstitutional = enquiryType !== 'ORDINARY';
    const trimmedOrg = organization.trim();
    const parsedCount = /^\d+$/.test(headcount.trim()) ? Number.parseInt(headcount.trim(), 10) : NaN;
    if (isInstitutional) {
      if (trimmedOrg.length < 2 || trimmedOrg.length > 150) {
        setError('Enter the college or company name.');
        return;
      }
      if (!Number.isInteger(parsedCount) || parsedCount < 1 || parsedCount > 500) {
        setError('Enter the number of people (1–500).');
        return;
      }
    }
    setError(null);
    setIsSending(true);
    try {
      const payload: LeadSubmitInput = {
        fullName: name,
        phone,
        interestedTripSlug: tripSlug || null,
        preferredMonth: month ? Number(month) : null,
        groupSize: isInstitutional ? null : groupSize || null,
        sourceChannel: 'ENQUIRE_LINK',
        campaignSource,
        sourcePage: `${location.pathname}${location.search}`.slice(0, 300),
      };
      if (isInstitutional) {
        payload.organization = trimmedOrg;
        payload.organizationType = enquiryType;
        payload.headcount = parsedCount;
      }
      await submitLead(payload);
      setIsUnlocked(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'We could not send your details.');
    } finally {
      setIsSending(false);
    }
  };

  const handleBrochure = async () => {
    if (!tripSlug) return;
    setIsDownloading(true);
    setDownloadError(null);
    try {
      // Leads get the CMS "Top Pick" edition; without one, the trip's own saved theme.
      const featured = settings?.featuredBrochureTemplate;
      const file = await fetchPublicBrochure(tripSlug, featured ? themeTemplateKey(featured) : null);
      saveBlob(file.blob, file.filename);
    } catch (err) {
      setDownloadError(
        err instanceof Error && err.message ? err.message : 'The brochure is not ready yet.',
      );
    } finally {
      setIsDownloading(false);
    }
  };

  const whatsappHref =
    settings?.whatsappUrl && page
      ? buildWhatsAppPrefillUrl(
          settings.whatsappUrl,
          fillTemplate(page.whatsappMessage, {
            name: fullName.trim(),
            trip: selectedTrip?.title ?? '',
          }),
        )
      : null;

  return (
    <div className="min-h-dvh bg-background text-on-surface flex flex-col">
      <Seo title={page?.heading ?? 'Enquire'} siteTitle={settings?.siteTitle} />
      <header className="border-b border-stone-200/70 bg-surface">
        <div className="mx-auto flex h-14 max-w-3xl items-center justify-center px-page-margin">
          <Link to="/" className="group inline-flex items-center gap-2 font-display text-title-md text-on-surface">
            {settings?.logoUrl ? (
              <img src={settings.logoUrl} alt="" className="h-8 w-8 rounded-full object-cover" />
            ) : (
              <span className="flex h-8 w-8 items-center justify-center rounded-full bg-primary text-on-primary transition-colors group-hover:bg-secondary">
                <RawEscapeMark className="h-4 w-4" />
              </span>
            )}
            {settings?.siteTitle}
          </Link>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-lg flex-1 flex-col sm:justify-center px-page-margin py-gutter-lg pb-24">
        {loadError ? (
          <p role="alert" className="font-body text-body-md text-error">
            {loadError}
          </p>
        ) : !settings || !page ? (
          <div aria-busy="true" aria-label="Loading" className="flex flex-col gap-3">
            <div className="h-9 w-3/4 rounded bg-surface-container animate-pulse" />
            <div className="h-64 rounded-3xl bg-surface-container-low animate-pulse" />
          </div>
        ) : isUnlocked ? (
          <section
            aria-labelledby={`${formId}-done`}
            data-testid="enquire-unlocked"
            className="flex flex-col gap-gutter-md"
          >
            <div className="flex items-start gap-3">
              <CheckCircle2 className="mt-1 h-7 w-7 shrink-0 text-primary" aria-hidden="true" />
              <div className="flex flex-col gap-1">
                <h1 id={`${formId}-done`} className="font-display text-headline-md text-balance">
                  {page.successHeading}
                </h1>
                <p role="status" className="font-body text-body-md text-on-surface-variant">
                  {page.successMessage}
                </p>
              </div>
            </div>

            {selectedTrip && (
              <article className="flex flex-col gap-gutter-md rounded-3xl border border-stone-200 bg-surface-container-low p-5 shadow-card md:p-6">
                <div className="flex items-start justify-between gap-3 rounded-2xl border border-stone-200 bg-surface-container-lowest p-4">
                  <div className="flex min-w-0 flex-col gap-1">
                    <span className="inline-flex items-center gap-1.5 font-mono text-mono-sm text-secondary">
                      <span className="h-2 w-2 rounded-full bg-success" aria-hidden="true" />
                      Brochure &amp; Pricing Unlocked
                    </span>
                    <h2 className="font-display text-title-lg text-on-surface">{selectedTrip.title}</h2>
                    {price?.nextBatchLine && (
                      <span className="font-mono text-mono-sm text-on-surface-variant tabular-nums">
                        {price.nextBatchLine}
                      </span>
                    )}
                  </div>
                  <span className="shrink-0 font-display text-title-lg tabular-nums text-primary">
                    {price ? formatInr(price.fromInr) : selectedTrip.priceFormatted}
                  </span>
                </div>
                {price && (
                  <dl className="flex flex-col gap-2 px-1 font-body text-body-md" data-testid="enquire-price">
                    <div className="flex items-baseline justify-between gap-3">
                      <dt className="text-on-surface-variant">Starting from</dt>
                      <dd className="tabular-nums text-on-surface">
                        {formatInr(price.fromInr)}
                        <span className="font-body text-body-sm text-on-surface-variant"> / person</span>
                      </dd>
                    </div>
                    {price.tiers.map((tier) => (
                      <div key={tier.id} className="flex justify-between gap-3">
                        <dt className="text-on-surface-variant">{tier.name}</dt>
                        <dd className="tabular-nums">{formatInr(tier.priceInr)}</dd>
                      </div>
                    ))}
                    {price.advanceInr !== null && (
                      <div className="flex justify-between gap-3">
                        <dt className="text-on-surface-variant">Advance to reserve</dt>
                        <dd className="tabular-nums">{formatInr(price.advanceInr)}</dd>
                      </div>
                    )}
                    {price.nextDeparture && (
                      <div className="flex justify-between gap-3">
                        <dt className="text-on-surface-variant">Next departure</dt>
                        <dd className="tabular-nums">{price.nextDeparture}</dd>
                      </div>
                    )}
                  </dl>
                )}
                <div className={`grid grid-cols-1 gap-gutter-sm ${price?.nextBatchId ? 'sm:grid-cols-2' : ''}`}>
                  <Link
                    to={`/destinations/${selectedTrip.slug}`}
                    className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-full bg-secondary px-5 font-label text-label-lg text-on-secondary transition-[background-color,transform] hover:bg-primary active:scale-[0.98]"
                  >
                    <Map className="h-4 w-4" aria-hidden="true" />
                    View Itinerary
                  </Link>
                  {price?.nextBatchId && (
                    <Link
                      to={`/book/${price.nextBatchId}`}
                      className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-full border border-stone-200 bg-surface-container-lowest px-5 font-label text-label-lg text-on-surface transition-[background-color,transform] hover:bg-surface-container active:scale-[0.98]"
                    >
                      <Zap className="h-4 w-4" aria-hidden="true" />
                      Reserve Seats
                    </Link>
                  )}
                </div>
                {/* One stable brochure button so it never remounts when pricing arrives. */}
                <button
                  type="button"
                  onClick={() => void handleBrochure()}
                  disabled={isDownloading}
                  className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-full bg-pine-gradient px-6 font-label text-label-lg text-on-primary shadow-card transition-transform active:scale-[0.98] disabled:opacity-60"
                >
                  <Download className="h-4 w-4" aria-hidden="true" />
                  {isDownloading ? 'Preparing brochure…' : page.brochureCtaLabel}
                </button>
                {downloadError && (
                  <p role="alert" className="font-body text-body-sm text-error">
                    {downloadError}
                  </p>
                )}
              </article>
            )}

            {whatsappHref && (
              <a
                href={whatsappHref}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-[52px] items-center justify-center gap-2 rounded-full bg-accent px-6 font-label text-label-lg text-on-accent shadow-card transition-transform active:scale-[0.98]"
              >
                <MessageCircle className="h-5 w-5" aria-hidden="true" />
                {page.whatsappCtaLabel}
              </a>
            )}
          </section>
        ) : (
          <section aria-labelledby={`${formId}-title`} className="flex flex-col gap-gutter-md">
            <div className="flex flex-col gap-1.5">
              <h1 id={`${formId}-title`} className="font-display text-headline-lg text-balance">
                {page.heading}
              </h1>
              <p className="font-body text-body-md text-on-surface-variant">{page.subtitle}</p>
            </div>

            <form
              onSubmit={handleSubmit}
              noValidate
              className="flex flex-col gap-gutter-md rounded-3xl border border-stone-200 bg-surface-container-low p-5 shadow-card md:p-6"
            >
              <label className="flex flex-col gap-1">
                <span className={LABEL_CLASS}>Full name</span>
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
                <span className={LABEL_CLASS}>WhatsApp number</span>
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
              {trips.length > 0 && (
                <label className="flex flex-col gap-1">
                  <span className={LABEL_CLASS}>Preferred trek</span>
                  <select
                    value={tripSlug}
                    onChange={(e) => setTripSlug(e.target.value)}
                    className={FIELD_CLASS}
                  >
                    <option value="">Not sure yet</option>
                    {trips.map((trip) => (
                      <option key={trip.slug} value={trip.slug}>
                        {trip.title}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <label className="flex flex-col gap-1">
                <span className={LABEL_CLASS}>Preferred month</span>
                <select value={month} onChange={(e) => setMonth(e.target.value)} className={FIELD_CLASS}>
                  <option value="">Flexible</option>
                  {months.map((option) => (
                    <option key={option.label} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>
              <fieldset className="flex flex-col gap-1.5">
                <legend className={`mb-1 ${LABEL_CLASS}`}>Who is travelling?</legend>
                <div className="grid grid-cols-3 gap-2">
                  {ENQUIRY_TYPES.map((option) => (
                    <label
                      key={option.value}
                      className={`relative flex min-h-[44px] cursor-pointer items-center justify-center rounded-full border px-2 font-label text-label-sm transition-[background-color,transform] active:scale-[0.96] focus-within:ring-2 focus-within:ring-primary ${
                        enquiryType === option.value
                          ? 'border-primary bg-primary text-on-primary'
                          : 'border-stone-200 bg-surface-container-lowest text-on-surface hover:bg-surface-container'
                      }`}
                    >
                      <input
                        type="radio"
                        name="enquiry-type"
                        value={option.value}
                        checked={enquiryType === option.value}
                        onChange={() => {
                          setEnquiryType(option.value);
                          setError(null);
                        }}
                        className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
                      />
                      {option.label}
                    </label>
                  ))}
                </div>
              </fieldset>
              {enquiryType !== 'ORDINARY' ? (
                <>
                  <label className="flex flex-col gap-1">
                    <span className={LABEL_CLASS}>Organization name</span>
                    <input
                      type="text"
                      required
                      minLength={2}
                      maxLength={150}
                      value={organization}
                      onChange={(e) => setOrganization(e.target.value)}
                      className={FIELD_CLASS}
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className={LABEL_CLASS}>Exact number of people</span>
                    <input
                      type="number"
                      inputMode="numeric"
                      required
                      min={1}
                      max={500}
                      step={1}
                      value={headcount}
                      onChange={(e) => setHeadcount(e.target.value)}
                      className={`${FIELD_CLASS} tabular-nums`}
                    />
                  </label>
                </>
              ) : (
                <fieldset className="flex flex-col gap-1.5">
                  <legend className={`mb-1 ${LABEL_CLASS}`}>Group size</legend>
                  <div className="grid grid-cols-4 gap-2">
                    {GROUP_SIZES.map((size) => (
                      <label
                        key={size}
                        className={`relative flex min-h-[44px] cursor-pointer items-center justify-center rounded-full border px-2 font-label text-label-sm transition-[background-color,transform] active:scale-[0.96] focus-within:ring-2 focus-within:ring-primary ${
                          groupSize === size
                            ? 'border-primary bg-primary text-on-primary'
                            : 'border-stone-200 bg-surface-container-lowest text-on-surface hover:bg-surface-container'
                        }`}
                      >
                        <input
                          type="radio"
                          name="group-size"
                          value={size}
                          checked={groupSize === size}
                          onChange={() => setGroupSize(size)}
                          className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
                        />
                        {GROUP_SIZE_LABELS[size]}
                      </label>
                    ))}
                  </div>
                </fieldset>
              )}
              {error && (
                <p role="alert" className="font-body text-body-sm text-error">
                  {error}
                </p>
              )}
              <button
                type="submit"
                disabled={isSending}
                className="mt-1 inline-flex min-h-[48px] items-center justify-center gap-2 rounded-full bg-primary px-6 font-label text-label-lg text-on-primary transition-[background-color,transform] hover:bg-secondary active:scale-[0.98] disabled:opacity-60"
              >
                {isSending ? 'Sending…' : page.submitLabel}
                {!isSending && <ArrowRight className="h-5 w-5" aria-hidden="true" />}
              </button>
            </form>
          </section>
        )}
      </main>
    </div>
  );
}
