import { jsPDF } from 'jspdf';
import QRCode from 'qrcode';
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
 * Build a vector PDF digital booking pass including a scannable vector QR matrix.
 */
export function buildBookingPdfDocument(
  booking: BookingReservation,
  siteTitle = 'Raw Escape',
): jsPDF {
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();

  // Forest green banner
  doc.setFillColor(27, 59, 43);
  doc.rect(0, 0, pageWidth, 128, 'F');

  doc.setTextColor(202, 234, 213);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.text(`${siteTitle.toUpperCase()} • DIGITAL ADVENTURE PASS`, 40, 38);

  doc.setTextColor(255, 255, 255);
  doc.setFontSize(22);
  doc.text(booking.batch.tripTitle, 40, 68);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(11);
  doc.text(
    `${booking.batch.batchCode} • ${booking.batch.locationSummary} • ${booking.batch.durationLabel}`,
    40,
    92,
  );
  doc.text(`${booking.batch.startDate} to ${booking.batch.endDate}`, 40, 110);

  // Vector QR code drawn in top-right box
  const qrPayload = JSON.stringify({
    ref: booking.publicReference,
    batch: booking.batch.batchCode,
    seats: booking.seatCount,
    status: booking.status,
  });
  const qrModel = QRCode.create(qrPayload, { errorCorrectionLevel: 'M' });
  const moduleCount = qrModel.modules.size;
  const qrBoxSize = 84;
  const qrX = pageWidth - 40 - qrBoxSize;
  const qrY = 22;

  doc.setFillColor(248, 247, 244);
  doc.rect(qrX - 4, qrY - 4, qrBoxSize + 8, qrBoxSize + 8, 'F');
  doc.setFillColor(27, 59, 43);
  const cellSize = qrBoxSize / moduleCount;
  for (let row = 0; row < moduleCount; row += 1) {
    for (let col = 0; col < moduleCount; col += 1) {
      if (qrModel.modules.get(row, col)) {
        doc.rect(
          qrX + col * cellSize,
          qrY + row * cellSize,
          cellSize + 0.1,
          cellSize + 0.1,
          'F',
        );
      }
    }
  }

  // Details Grid
  doc.setTextColor(31, 41, 35);
  let y = 172;
  const rows: Array<[string, string]> = [
    ['Booking Reference', booking.publicReference],
    ['Booking Status', booking.status],
    ['Lead Traveler', booking.leadName],
    ['Email Address', booking.leadEmail],
    ['Phone Number', booking.leadPhone],
    ['Seats Reserved', `${booking.seatCount}`],
    ['Pickup Point', booking.pickupPoint ?? 'Coordinated by trip captain'],
    ['Total Amount', `${booking.currency} ${booking.totalAmountInr.toLocaleString('en-IN')}`],
    [
      'Participants',
      booking.travelers.length > 0
        ? booking.travelers.map((t) => t.fullName).join(', ')
        : booking.leadName,
    ],
  ];

  for (const [label, val] of rows) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.setTextColor(90, 102, 95);
    doc.text(label, 40, y);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(12);
    doc.setTextColor(25, 34, 28);
    doc.text(val, 190, y, { maxWidth: pageWidth - 230 });
    y += 28;
  }

  doc.setFontSize(9);
  doc.setTextColor(110, 120, 114);
  doc.text('Present this pass and a valid government ID at your pickup point.', 40, y + 20);

  return doc;
}

/**
 * Generate and trigger browser download of the confirmed PDF pass.
 */
export function downloadBookingPassPdf(
  booking: BookingReservation,
  siteTitle = 'Raw Escape',
): void {
  const doc = buildBookingPdfDocument(booking, siteTitle);
  doc.save(`${booking.publicReference}-pass.pdf`);
}

