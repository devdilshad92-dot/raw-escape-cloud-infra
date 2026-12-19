import type { BookingReservation } from '../types/booking';

/**
 * Query string for the booking page. Without a signed token the page asks for the email itself;
 * an email address never travels in a URL, where history and server logs would keep it.
 */
export function buildBookingLookupQuery(
  reservation: Pick<BookingReservation, 'lookupToken' | 'leadEmail'>,
): string {
  return reservation.lookupToken ? `?token=${encodeURIComponent(reservation.lookupToken)}` : '';
}
