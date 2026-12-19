import { canBookOnline } from './batchSeats';
import type { TripDetail } from '../types/landing';
import { toAbsoluteUrl } from './seo';

const SCHEMA_IN_STOCK = 'https://schema.org/InStock';
const SCHEMA_SOLD_OUT = 'https://schema.org/SoldOut';

interface TouristTripOptions {
  siteTitle?: string | null;
  /** Public site origin from `getPublicSiteUrl()`; URLs are omitted when null. */
  origin: string | null;
}

function withoutEmpty(record: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(record).filter(
      ([, value]) =>
        value !== undefined &&
        value !== null &&
        value !== '' &&
        !(Array.isArray(value) && value.length === 0),
    ),
  );
}

/**
 * Build schema.org `TouristTrip` structured data for a trek detail page from API data:
 * itinerary days, per-batch INR offers with live seat availability, and the operator.
 */
export function buildTouristTripJsonLd(
  trip: TripDetail,
  { siteTitle, origin }: TouristTripOptions,
): Record<string, unknown> {
  const pageUrl = origin ? `${origin}/destinations/${trip.slug}` : null;
  const imageUrls = [trip.coverImageUrl, ...trip.galleryImages.map((image) => image.url)]
    .map((url) => toAbsoluteUrl(url, origin))
    .filter((url): url is string => Boolean(url));

  const itinerary =
    trip.itinerary.length > 0
      ? {
          '@type': 'ItemList',
          numberOfItems: trip.itinerary.length,
          itemListElement: [...trip.itinerary]
            .sort((a, b) => a.day - b.day)
            .map((day) =>
              withoutEmpty({
                '@type': 'ListItem',
                position: day.day,
                name: `Day ${day.day}: ${day.title}`,
                description: day.description,
              }),
            ),
        }
      : null;

  const offers = trip.batches.map((batch) =>
    withoutEmpty({
      '@type': 'Offer',
      name: batch.batchCode,
      price: batch.priceInr,
      priceCurrency: 'INR',
      availability:
        batch.status === 'OPEN' && canBookOnline(batch) ? SCHEMA_IN_STOCK : SCHEMA_SOLD_OUT,
      validThrough: batch.startDate,
      url: pageUrl,
    }),
  );

  const provider = siteTitle
    ? withoutEmpty({ '@type': 'Organization', name: siteTitle, url: origin })
    : null;

  return withoutEmpty({
    '@context': 'https://schema.org',
    '@type': 'TouristTrip',
    name: trip.title,
    description: trip.shortDescription || trip.description,
    url: pageUrl,
    image: imageUrls,
    touristType: trip.difficulty ? `${trip.difficulty} trekkers` : null,
    itinerary,
    offers,
    provider,
  });
}
