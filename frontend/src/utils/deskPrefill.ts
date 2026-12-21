import type {
  AdminBatch,
  AdminLead,
  AdminTrip,
  AdminWaitlistEntry,
  BookingSource,
} from '../types/admin';

/**
 * Details handed to the WhatsApp Desk when a lead or waitlist entry is converted
 * (Stitch "Convert to Desk" / "Convert to Booking"). The desk only fills its form; the
 * booking is created when the coordinator submits, and the server still validates it.
 */
export interface DeskPrefill {
  /** Changes on every conversion so the desk re-applies an identical prefill. */
  nonce: number;
  leadName: string;
  /** As stored, e.g. "+919845012345" or "98450 12345". */
  phone: string;
  email: string;
  batchId: string | null;
  seatCount: number;
  bookingSource: Exclude<BookingSource, 'WEBSITE'>;
  referral: string;
  /** Lead to mark CONVERTED after the booking is created. */
  leadId?: string;
  /** Waitlist entry to remove after the booking is created. */
  waitlistId?: string;
  /** Accepted quotation being converted at the desk (locks price, seats, and discounts). */
  quotationId?: string;
  quotationReference?: string;
  quotationRevision?: number;
  quoteTotalInr?: number;
  complimentarySeats?: number;
}

export const MAX_STAFF_SEATS = 500;

/** Lower bound of a lead's group-size bucket ("1", "2-3", "4-6", "7+"). */
export function seatsFromGroupSize(groupSize: string | null): number {
  const n = Number.parseInt(groupSize ?? '', 10);
  return Number.isFinite(n) && n > 0 ? Math.min(n, MAX_STAFF_SEATS) : 1;
}

const LEAD_CHANNEL_SOURCE: Record<string, Exclude<BookingSource, 'WEBSITE'>> = {
  INSTAGRAM: 'INSTAGRAM',
  META_AD: 'INSTAGRAM',
  WHATSAPP: 'WHATSAPP',
};

/** First open, not-yet-departed batch of the lead's trek, earliest departure first. */
function firstOpenBatch(batches: AdminBatch[], tripId: string | undefined): string | null {
  if (!tripId) return null;
  const today = new Date().toISOString().slice(0, 10);
  const open = batches
    .filter((b) => b.tripId === tripId && b.status === 'OPEN' && b.startDate >= today)
    .sort((a, b) => a.startDate.localeCompare(b.startDate));
  return open[0]?.id ?? null;
}

export function leadToPrefill(
  lead: AdminLead,
  trips: AdminTrip[],
  batches: AdminBatch[],
  nonce = Date.now(),
): DeskPrefill {
  const trip = trips.find((t) => t.slug === lead.interestedTripSlug);
  return {
    nonce,
    leadName: lead.fullName,
    phone: lead.phone,
    email: '',
    batchId: firstOpenBatch(batches, trip?.id),
    seatCount:
      lead.headcount && lead.headcount > 0
        ? Math.min(lead.headcount, MAX_STAFF_SEATS)
        : seatsFromGroupSize(lead.groupSize),
    bookingSource: LEAD_CHANNEL_SOURCE[lead.sourceChannel] ?? 'WHATSAPP',
    referral: '',
    leadId: lead.id,
  };
}

export function waitlistToPrefill(entry: AdminWaitlistEntry, nonce = Date.now()): DeskPrefill {
  return {
    nonce,
    leadName: entry.name,
    phone: entry.phone,
    email: entry.email,
    batchId: entry.batchId,
    seatCount: Math.max(1, Math.min(entry.seatsRequested, MAX_STAFF_SEATS)),
    bookingSource: 'WHATSAPP',
    referral: '',
    waitlistId: entry.id,
  };
}

/** Split a stored phone into one of the desk's dial codes and the local digits. */
export function splitDialCode(raw: string, dialCodes: string[]): { code: string; local: string } {
  const trimmed = raw.trim();
  if (trimmed.startsWith('+')) {
    const digits = `+${trimmed.replace(/\D/g, '')}`;
    // Longest code first so +971 wins over +9.
    const code = [...dialCodes].sort((a, b) => b.length - a.length).find((c) => digits.startsWith(c));
    if (code) return { code, local: digits.slice(code.length) };
  }
  return { code: dialCodes[0], local: trimmed.replace(/\D/g, '') };
}
