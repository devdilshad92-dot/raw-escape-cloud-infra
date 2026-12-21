import type { BookingReservation } from '../types/booking';

const key = (batchId: string) => `rawescape:hold:${batchId}`;

// Keep only a pointer in this tab. Ownership must be verified again after reload.
export function rememberHold(booking: BookingReservation) {
  try {
    if (!booking.reservedUntil || !['RESERVED', 'PAYMENT_PENDING'].includes(booking.status)) return;
    sessionStorage.setItem(key(booking.batch.id), JSON.stringify({
      reference: booking.publicReference,
      expires: Date.parse(booking.reservedUntil),
    }));
  } catch {
    // A browser with storage disabled can still complete checkout.
  }
}

export function readHold(batchId: string) {
  try {
    const raw = sessionStorage.getItem(key(batchId));
    if (!raw) return null;
    const { reference, expires } = JSON.parse(raw);
    if (typeof reference === 'string' && reference && typeof expires === 'number' && expires > Date.now()) {
      return { reference, expires };
    }
    sessionStorage.removeItem(key(batchId));
  } catch {
    return null;
  }
  return null;
}

export function forgetHold(booking: BookingReservation) {
  const id = booking.batch.id;
  if (readHold(id)?.reference !== booking.publicReference) return;
  try {
    sessionStorage.removeItem(key(id));
  } catch {
    // The server still validates status and expiry.
  }
}
