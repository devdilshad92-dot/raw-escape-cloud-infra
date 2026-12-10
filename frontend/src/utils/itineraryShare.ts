import type { BatchAvailability, TripDetail, TripPackage } from '../types/landing';
import { formatInr } from './tripPackages';

interface ItineraryShareOptions {
  /** Absolute link to the trek page, appended last. */
  pageUrl?: string | null;
  siteTitle?: string | null;
  pkg?: TripPackage | null;
  batch?: BatchAvailability | null;
  /** Human-readable dates of the chosen batch. */
  batchDates?: string | null;
  /** Per-seat price of the current choice and its genuine reference price. */
  unitPriceInr: number;
  originalPriceInr?: number | null;
  /** Per-seat advance from `effectiveAdvanceInr`, if any. */
  advanceInr?: number | null;
}

/**
 * Plain-text WhatsApp message for a trek, built only from CMS data: the English details
 * (price, advance split, reporting time, itinerary, inclusions, pickups) followed by the
 * trip's Malayalam summary when one is set. `*text*` renders bold in WhatsApp.
 */
export function buildItineraryShareMessage(
  trip: TripDetail,
  {
    pageUrl,
    siteTitle,
    pkg,
    batchDates,
    unitPriceInr,
    originalPriceInr,
    advanceInr,
  }: ItineraryShareOptions,
): string {
  const lines: string[] = [];
  lines.push(`*${trip.title}*${siteTitle ? ` | ${siteTitle}` : ''}`);
  lines.push(`${trip.locationSummary} • ${trip.durationLabel} • ${trip.difficulty}`);
  if (pkg) lines.push(`Package: ${pkg.name}`);
  if (batchDates) lines.push(`Departure: ${batchDates}`);

  const reference =
    originalPriceInr && originalPriceInr > unitPriceInr ? ` (MRP ${formatInr(originalPriceInr)})` : '';
  lines.push(`Offer price: ${formatInr(unitPriceInr)} per person${reference}`);
  if (advanceInr && advanceInr < unitPriceInr) {
    lines.push(
      `Reserve with ${formatInr(advanceInr)} advance • Balance ${formatInr(unitPriceInr - advanceInr)} at camp`,
    );
  }
  if (trip.groupDiscountLabel) lines.push(trip.groupDiscountLabel);
  if (trip.reportingTimeLabel) lines.push(`Reporting: ${trip.reportingTimeLabel}`);

  if (trip.itinerary.length > 0) {
    lines.push('', '*Itinerary*');
    for (const day of trip.itinerary) lines.push(`Day ${day.day}: ${day.title}`);
  }
  if (trip.inclusions.length > 0) {
    lines.push('', '*Inclusions*');
    for (const item of trip.inclusions) lines.push(`• ${item}`);
  }
  if (trip.pickupPoints.length > 0) {
    lines.push('', '*Pickup points*');
    for (const point of trip.pickupPoints) {
      lines.push(`• ${point.name} – ${point.time}${point.location ? ` (${point.location})` : ''}`);
    }
  }
  const malayalam = trip.malayalamSummary?.trim();
  if (malayalam) lines.push('', '*മലയാളം*', malayalam);
  if (pageUrl) lines.push('', pageUrl);
  return lines.join('\n');
}

/** WhatsApp share link (no recipient) carrying the message. */
export function whatsappShareUrl(message: string): string {
  return `https://wa.me/?text=${encodeURIComponent(message)}`;
}
