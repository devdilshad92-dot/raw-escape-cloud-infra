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

export function rosterWhatsAppUrl(booking: AdminBookingSummary, tripTitle: string | null): string {
  const text =
    `Hi ${booking.leadName}, your ${tripTitle ?? 'trek'} booking ${booking.publicReference} is confirmed ` +
    `for ${booking.seatCount} seat(s). Please add your group's names, DOB and ID proof here ` +
    `(needed for forest permits): ${rosterShareUrl(booking)}`;
  const digits = booking.leadPhone.replace(/[^\d]/g, '');
  return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
}
