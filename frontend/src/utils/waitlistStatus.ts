import type { AdminWaitlistEntry } from '../types/admin';

/** Plain-language label for the offer lifecycle and notification outcome. */
export function describeWaitlistStatus(entry: AdminWaitlistEntry): string {
  const offer = entry.offerStatus ?? 'WAITING';
  const status = entry.notificationStatus;

  if (offer === 'ACCEPTED') {
    return entry.offerBookingReference
      ? `Accepted (${entry.offerBookingReference})`
      : 'Offer accepted';
  }
  if (offer === 'DECLINED') return 'Offer declined';
  if (offer === 'EXPIRED') return 'Offer expired';
  if (offer === 'OFFERED') {
    if (status === 'pending') return 'Offer active (sending…)';
    if (status === 'sent:whatsapp') return 'Offer sent on WhatsApp';
    if (status?.startsWith('sent:')) return `Offer active (sent via ${status.slice(5)})`;
    if (status === 'skipped:whatsapp_opt_in_false') {
      return 'Offer active (no WhatsApp consent): send link manually';
    }
    if (status === 'skipped:whatsapp_unconfigured') {
      return 'Offer active (WhatsApp not set up): send link manually';
    }
    if (status === 'skipped:offer_manual') {
      return 'Offer active: send link manually';
    }
    if (status?.startsWith('skipped:') || status === 'failed') {
      return 'Offer active (message not sent): send link manually';
    }
    return 'Offer active';
  }

  if (!entry.notifiedAt || !status) return 'Waiting';
  if (status === 'pending') return 'Notifying…';
  if (status === 'sent:whatsapp') return 'Notified on WhatsApp';
  if (status.startsWith('sent:')) return `Notified via ${status.slice(5)}`;
  if (status === 'skipped:whatsapp_opt_in_false') return 'Seats opened (no WhatsApp consent): contact manually';
  if (status === 'skipped:whatsapp_unconfigured') return 'Seats opened (WhatsApp not set up): contact manually';
  if (status.startsWith('skipped:') || status === 'failed') {
    return 'Seats opened (message not sent): contact manually';
  }
  return status;
}
