import type { BookingReservation } from '../types/booking';

function toCompactDate(isoDate: string): string {
  return isoDate.replace(/-/g, '');
}

function addOneDayCompact(isoDate: string): string {
  const parsed = new Date(`${isoDate}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) {
    return toCompactDate(isoDate);
  }
  parsed.setUTCDate(parsed.getUTCDate() + 1);
  return parsed.toISOString().slice(0, 10).replace(/-/g, '');
}

function escapeIcsText(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r?\n/g, '\\n');
}

function formatUtcTimestamp(date = new Date()): string {
  return date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
}

/** RFC 5545 line folding: lines over 75 octets continue on lines starting with a space. */
function foldIcsLine(line: string): string {
  const encoder = new TextEncoder();
  const parts: string[] = [];
  let current = '';
  for (const char of line) {
    const limit = parts.length === 0 ? 75 : 74;
    if (encoder.encode(current + char).length > limit) {
      parts.push(current);
      current = char;
    } else {
      current += char;
    }
  }
  parts.push(current);
  return parts.join('\r\n ');
}

/** Meeting point as one line ("Bengaluru, Majestic bus stand · 9:00 PM"), or null. */
function meetingPointText(booking: BookingReservation): string | null {
  const point = booking.meetingPoint;
  if (!point) return null;
  const place = [point.name, point.location].filter(Boolean).join(', ');
  return point.time ? `${place} · ${point.time}` : place;
}

/** Google Maps link for the meeting point, when it has coordinates. */
export function meetingPointMapUrl(booking: BookingReservation): string | null {
  const point = booking.meetingPoint;
  if (point?.latitude == null || point.longitude == null) return null;
  return `https://www.google.com/maps/search/?api=1&query=${point.latitude},${point.longitude}`;
}

/**
 * Build an RFC 5545 iCalendar (.ics) payload for an expedition booking.
 */
export function buildCalendarIcsContent(
  booking: BookingReservation,
  siteTitle = 'Raw Escape',
): string {
  const dtStart = toCompactDate(booking.batch.startDate);
  const dtEnd = addOneDayCompact(booking.batch.endDate);
  const summary = `${booking.batch.tripTitle} (${booking.batch.batchCode})`;
  const meeting = meetingPointText(booking);
  const mapUrl = meetingPointMapUrl(booking);
  const point = booking.meetingPoint;
  const description = [
    `Booking Reference: ${booking.publicReference}`,
    `Status: ${booking.status}`,
    `Lead Traveler: ${booking.leadName}`,
    `Seats Reserved: ${booking.seatCount}`,
    `Pickup Point: ${meeting ?? booking.pickupPoint ?? 'To be coordinated'}`,
    ...(mapUrl ? [`Meeting point map: ${mapUrl}`] : []),
    `Total Amount: ${booking.totalFormatted}`,
  ].join('\n');

  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    `PRODID:-//${escapeIcsText(siteTitle)}//Trek Booking Pass//EN`,
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${booking.publicReference}@rawescape.in`,
    `DTSTAMP:${formatUtcTimestamp()}`,
    `DTSTART;VALUE=DATE:${dtStart}`,
    `DTEND;VALUE=DATE:${dtEnd}`,
    `SUMMARY:${escapeIcsText(summary)}`,
    `LOCATION:${escapeIcsText(meeting ?? booking.batch.locationSummary)}`,
    ...(point?.latitude != null && point.longitude != null
      ? [`GEO:${point.latitude};${point.longitude}`]
      : []),
    `DESCRIPTION:${escapeIcsText(description)}`,
    'STATUS:CONFIRMED',
    'END:VEVENT',
    'END:VCALENDAR',
  ]
    .map(foldIcsLine)
    .join('\r\n')
    .concat('\r\n');
}

/**
 * Build a prefilled Google Calendar event template URL for the booked dates.
 */
export function buildGoogleCalendarUrl(
  booking: BookingReservation,
  siteTitle = 'Raw Escape',
): string {
  const start = toCompactDate(booking.batch.startDate);
  const end = addOneDayCompact(booking.batch.endDate);
  const params = new URLSearchParams({
    action: 'TEMPLATE',
    text: `${siteTitle}: ${booking.batch.tripTitle} (${booking.batch.batchCode})`,
    dates: `${start}/${end}`,
    location: meetingPointText(booking) ?? booking.batch.locationSummary,
    details: [
      `Booking Ref: ${booking.publicReference} | Seats: ${booking.seatCount} | Pickup: ${
        meetingPointText(booking) ?? booking.pickupPoint ?? 'TBA'
      }`,
      meetingPointMapUrl(booking),
    ]
      .filter(Boolean)
      .join('\n'),
  });
  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}

/**
 * Trigger browser download of a `.ics` calendar file for the booking.
 */
export function downloadCalendarIcs(
  booking: BookingReservation,
  siteTitle = 'Raw Escape',
): void {
  const content = buildCalendarIcsContent(booking, siteTitle);
  const blob = new Blob([content], { type: 'text/calendar;charset=utf-8' });
  const objectUrl = URL.createObjectURL(blob);

  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = `${booking.publicReference}.ics`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);

  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
}

/**
 * Generate and trigger browser download of the confirmed PDF pass.
 */
export async function downloadBookingPassPdf(
  booking: BookingReservation,
  siteTitle = 'Raw Escape',
): Promise<void> {
  // jsPDF is large, so it loads only when a traveller asks for the PDF.
  const { buildBookingPdfDocument } = await import('./passPdf');
  const doc = buildBookingPdfDocument(booking, siteTitle);
  doc.save(`${booking.publicReference}-pass.pdf`);
}

