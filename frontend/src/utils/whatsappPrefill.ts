const PREFILL_HOSTS = new Set(['wa.me', 'api.whatsapp.com', 'web.whatsapp.com', 'whatsapp.com']);

/**
 * Add a pre-filled message to the CMS WhatsApp link. Only click-to-chat links (`wa.me`,
 * `api.whatsapp.com/send`, …) accept a `text` parameter; anything else (a group invite,
 * a catalogue link, an unparsable value) is returned unchanged.
 */
export function buildWhatsAppPrefillUrl(baseUrl: string, message: string): string {
  let url: URL;
  try {
    url = new URL(baseUrl);
  } catch {
    return baseUrl;
  }
  const host = url.hostname.replace(/^www\./, '');
  if (url.protocol !== 'https:' || !PREFILL_HOSTS.has(host)) return baseUrl;
  if (host !== 'wa.me' && !url.pathname.startsWith('/send')) return baseUrl;
  url.searchParams.set('text', message);
  return url.toString();
}

interface TripEnquiry {
  siteTitle?: string | null;
  tripTitle: string;
  /** Human-readable date range of the chosen batch, if one is selected. */
  batchDates?: string | null;
  batchCode?: string | null;
  /** Name of the chosen trip package, if the trip has packages. */
  packageName?: string | null;
  travellers: number;
}

/** Enquiry text naming the trip, the chosen departure, and the group size. */
export function buildTripEnquiryMessage({
  siteTitle,
  tripTitle,
  batchDates,
  batchCode,
  packageName,
  travellers,
}: TripEnquiry): string {
  const greeting = siteTitle ? `Hi ${siteTitle}!` : 'Hi!';
  const departure = batchDates
    ? ` for the ${batchDates} departure${batchCode ? ` (${batchCode})` : ''}`
    : '';
  const pkg = packageName ? ` with the ${packageName} package` : '';
  const group = `${travellers} ${travellers === 1 ? 'traveller' : 'travellers'}`;
  return `${greeting} I'm interested in ${tripTitle}${departure}${pkg}. We are ${group}. Could you share the details?`;
}
