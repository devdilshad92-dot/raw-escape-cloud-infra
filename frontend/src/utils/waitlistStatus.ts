import type { AdminWaitlistEntry } from '../types/admin';

/** Plain-language label for the stored notification outcome. */
export function describeWaitlistStatus(entry: AdminWaitlistEntry): string {
  const status = entry.notificationStatus;
  if (!entry.notifiedAt || !status) return 'Waiting';
  if (status === 'pending') return 'Notifying…';
  if (status.startsWith('sent:')) return 'Notified on WhatsApp';
  if (status === 'skipped:whatsapp_opt_in_false') return 'Seats opened (no WhatsApp consent): contact manually';
  if (status === 'skipped:whatsapp_unconfigured') return 'Seats opened (WhatsApp not set up): contact manually';
  if (status.startsWith('skipped:') || status === 'failed') {
    return 'Seats opened (message not sent): contact manually';
  }
  return status;
}
