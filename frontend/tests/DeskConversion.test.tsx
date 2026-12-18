import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { vi } from 'vitest';
import { AdminOfflineBookingDesk } from '../src/components/admin/AdminOfflineBookingDesk';
import { AdminWaitlistSection } from '../src/components/admin/AdminWaitlistSection';
import type {
  AdminBatch,
  AdminBookingSummary,
  AdminLead,
  AdminTrip,
  AdminWaitlistEntry,
} from '../src/types/admin';
import {
  leadToPrefill,
  seatsFromGroupSize,
  splitDialCode,
  waitlistToPrefill,
} from '../src/utils/deskPrefill';

const TRIPS = [
  { id: 'trip-1', slug: 'netravathi', title: 'Netravathi Peak Trek', packages: [], gearItems: [] },
] as unknown as AdminTrip[];

const batch = (id: string, startDate: string, status = 'OPEN') =>
  ({
    id,
    tripId: 'trip-1',
    batchCode: id.toUpperCase(),
    startDate,
    endDate: startDate,
    priceInr: 2599,
    totalSeats: 20,
    bookedSeats: 2,
    reservedSeats: 0,
    status,
  }) as unknown as AdminBatch;

const BATCHES = [batch('b-late', '2099-05-01'), batch('b-early', '2099-03-01'), batch('b-past', '2000-01-01')];

const LEAD = {
  id: 'lead-1',
  fullName: 'Meera Krishnan',
  phone: '+919447155290',
  interestedTripSlug: 'netravathi',
  groupSize: '4-6',
  sourceChannel: 'INSTAGRAM',
  status: 'NEW',
} as unknown as AdminLead;

const WAITING = {
  id: 'wl-1',
  batchId: 'b-late',
  batchCode: 'B-LATE',
  tripTitle: 'Netravathi Peak Trek',
  name: 'Arundhati Nair',
  email: 'arundhati@example.com',
  phone: '+971501234567',
  seatsRequested: 2,
} as unknown as AdminWaitlistEntry;

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status });
}

describe('desk prefill helpers', () => {
  it('maps a lead to the earliest open future batch, seats and channel', () => {
    const prefill = leadToPrefill(LEAD, TRIPS, BATCHES, 1);
    expect(prefill).toMatchObject({
      batchId: 'b-early',
      seatCount: 4,
      bookingSource: 'INSTAGRAM',
      leadId: 'lead-1',
    });
  });

  it('leaves the batch empty when the lead named no trek', () => {
    expect(leadToPrefill({ ...LEAD, interestedTripSlug: null }, TRIPS, BATCHES).batchId).toBeNull();
  });

  it('parses group sizes and dial codes', () => {
    expect(seatsFromGroupSize('7+')).toBe(7);
    expect(seatsFromGroupSize(null)).toBe(1);
    expect(splitDialCode('+971 50 123 4567', ['+91', '+971', '+1'])).toEqual({
      code: '+971',
      local: '501234567',
    });
    expect(splitDialCode('98450 12345', ['+91', '+971'])).toEqual({ code: '+91', local: '9845012345' });
  });
});

describe('WhatsApp Desk conversion', () => {
  afterEach(() => vi.restoreAllMocks());

  it('fills the desk from a waitlist entry and reports the booking back once', async () => {
    const posted: Record<string, unknown>[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/api/admin/bookings/offline') && init?.method === 'POST') {
        posted.push(JSON.parse(String(init.body)));
        return json(
          {
            id: 'bk-9',
            publicReference: 'RE-WL9',
            batchId: 'b-late',
            status: 'CONFIRMED',
            seatCount: 2,
            balanceDueInr: 0,
            bookingSource: 'WHATSAPP',
            leadName: 'Arundhati Nair',
            leadPhone: '+971501234567',
            passAccessToken: 'tok',
            travelers: [],
            createdAt: new Date().toISOString(),
          },
          201,
        );
      }
      return json([]);
    });
    const onPrefillBooked = vi.fn();
    render(
      <AdminOfflineBookingDesk
        batches={BATCHES}
        trips={TRIPS}
        bookings={[] as AdminBookingSummary[]}
        getToken={async () => 'tok'}
        onBookingsChange={() => {}}
        canRecordBalance
        prefill={waitlistToPrefill(WAITING, 7)}
        onPrefillBooked={onPrefillBooked}
      />,
    );

    expect(await screen.findByText(/Prefilled from waitlist/)).toBeInTheDocument();
    expect(screen.getByLabelText('Lead Name')).toHaveValue('Arundhati Nair');
    expect(screen.getByLabelText('Lead phone country code')).toHaveValue('+971');

    fireEvent.click(screen.getByRole('button', { name: 'Create Offline Booking' }));
    await waitFor(() => expect(posted).toHaveLength(1));
    expect(posted[0]).toMatchObject({
      batchId: 'b-late',
      seatCount: 2,
      leadPhone: '+971501234567',
      leadEmail: 'arundhati@example.com',
    });
    await waitFor(() => expect(onPrefillBooked).toHaveBeenCalledTimes(1));
    expect(onPrefillBooked.mock.calls[0][0]).toMatchObject({ waitlistId: 'wl-1' });
    expect(screen.queryByText(/Prefilled from waitlist/)).toBeNull();
  });
});

describe('Waitlist actions', () => {
  afterEach(() => vi.restoreAllMocks());

  it('offers Convert to Booking and a WhatsApp notify link per entry', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
      json([{ ...WAITING, startDate: '2099-05-01', seatsLeft: 1, whatsappOptIn: true, notifiedAt: null, notificationStatus: null, createdAt: '2026-12-10T12:50:00Z' }]),
    );
    const onConvert = vi.fn();
    render(<AdminWaitlistSection getToken={async () => 'tok'} onConvertToBooking={onConvert} />);

    fireEvent.click(await screen.findByRole('button', { name: 'Convert Arundhati Nair to booking' }));
    expect(onConvert).toHaveBeenCalledWith(expect.objectContaining({ id: 'wl-1' }));
    const notify = screen.getByRole('link', { name: 'Notify Arundhati Nair on WhatsApp' });
    const href = new URL(notify.getAttribute('href') ?? '');
    expect(href.pathname).toBe('/971501234567');
    expect(href.searchParams.get('text')).toContain('Netravathi Peak Trek (B-LATE)');
  });
});

describe('WhatsApp Desk overbooking option', () => {
  const desk = (canOverbook?: boolean) => (
    <AdminOfflineBookingDesk
      batches={BATCHES}
      trips={TRIPS}
      bookings={[] as AdminBookingSummary[]}
      getToken={async () => null}
      onBookingsChange={() => {}}
      canRecordBalance
      canOverbook={canOverbook}
    />
  );

  it('is offered only to staff who manage batches', () => {
    const { rerender } = render(desk());
    expect(screen.queryByLabelText(/Allow overbooking/)).not.toBeInTheDocument();
    rerender(desk(true));
    expect(screen.getByLabelText(/Allow overbooking/)).toBeInTheDocument();
  });
});
