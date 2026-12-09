import { jsPDF } from 'jspdf';
import QRCode from 'qrcode';
import type { BookingReservation } from '../types/booking';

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
  doc.setFillColor(20, 51, 38);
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
  doc.setFillColor(20, 51, 38);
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

