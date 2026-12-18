import type { AdminBookingSummary } from '../types/admin';

/** Customer booking-page link carrying the booking's share token (roster self-fill). */
export function rosterShareUrl(
  booking: Pick<AdminBookingSummary, 'publicReference' | 'passAccessToken'>,
): string {
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const base = `${origin}/booking/${encodeURIComponent(booking.publicReference)}`;
  return booking.passAccessToken
    ? `${base}?token=${encodeURIComponent(booking.passAccessToken)}`
    : base;
}

export type RosterLinkBooking = Pick<
  AdminBookingSummary,
  'publicReference' | 'passAccessToken' | 'leadName' | 'leadPhone' | 'seatCount'
>;

/** Digits for a wa.me link; a bare 10-digit Indian mobile number gets its country code. */
export function whatsAppDigits(phone: string): string {
  const digits = phone.replace(/\D/g, '').replace(/^0+/, '');
  return digits.length === 10 ? `91${digits}` : digits;
}

export function rosterWhatsAppUrl(booking: RosterLinkBooking, tripTitle: string | null): string {
  const text =
    `Hi ${booking.leadName}, your ${tripTitle ?? 'trek'} booking ${booking.publicReference} is confirmed ` +
    `for ${booking.seatCount} seat(s). Please add your group's names, DOB and ID proof here ` +
    `(needed for forest permits): ${rosterShareUrl(booking)}`;
  return `https://wa.me/${whatsAppDigits(booking.leadPhone)}?text=${encodeURIComponent(text)}`;
}
