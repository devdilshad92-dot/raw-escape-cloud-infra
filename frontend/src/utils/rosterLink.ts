import type { AdminBookingSummary } from '../types/admin';
import { isTravelling } from './bookingStatus';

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

export type PaymentLinkBooking = RosterLinkBooking &
  Pick<AdminBookingSummary, 'balanceDueInr' | 'status'>;

/** True when a booking has a balance due and its status allows online balance payment. */
export function canSharePaymentLink(
  booking: Pick<AdminBookingSummary, 'balanceDueInr' | 'status'>,
): boolean {
  return (booking.balanceDueInr ?? 0) > 0 && isTravelling(booking.status);
}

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

export function paymentLinkWhatsAppUrl(
  booking: PaymentLinkBooking,
  tripTitle: string | null,
  dateRange: string | null,
): string {
  const balance = `₹${(booking.balanceDueInr ?? 0).toLocaleString('en-IN')}`;
  const tripPart = tripTitle ?? 'trek';
  const datePart = dateRange ? ` (${dateRange})` : '';
  const text =
    `Hi ${booking.leadName}, here is your payment link for ${tripPart}${datePart}, ` +
    `booking ${booking.publicReference}. Balance due: ${balance}. ` +
    `Pay securely here: ${rosterShareUrl(booking)}`;
  return `https://wa.me/${whatsAppDigits(booking.leadPhone)}?text=${encodeURIComponent(text)}`;
}
