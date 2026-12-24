import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { vi } from 'vitest';
import { BookingDetailDrawer } from '../src/components/admin/bookings/BookingDetailDrawer';
import { CustomerRosterCard } from '../src/components/booking/CustomerRosterCard';
import type { AdminBatch, AdminBookingSummary, AdminTrip } from '../src/types/admin';
import type { BookingReservation } from '../src/types/booking';

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

const STALE = {
  error: {
    code: 'roster_stale',
    message:
      'Someone else changed this traveller list after you opened it. Reload to see the latest details, then make your change again.',
  },
};

const customerBooking = (revision: number, name: string) =>
  ({
    publicReference: 'RE-STALE1',
    seatCount: 2,
    forestPermitTaken: false,
    rosterRevision: revision,
    travelers: [
      { id: 'tr-1', fullName: name, dob: null, idProofType: null, idProofNumber: null, forestPermitTaken: false },
    ],
  }) as unknown as BookingReservation;

function CustomerHarness({ initial }: { initial: BookingReservation }) {
  const [booking, setBooking] = useState(initial);
  return <CustomerRosterCard booking={booking} shareToken="pass-tok" onUpdated={setBooking} />;
}

describe('CustomerRosterCard stale saves', () => {
  afterEach(() => vi.restoreAllMocks());

  it('sends the revision the rows were built from', async () => {
    const bodies: Record<string, unknown>[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
      bodies.push(JSON.parse(String(init?.body)));
      return json(customerBooking(4, 'Ameen K'));
    });
    render(<CustomerHarness initial={customerBooking(3, 'Ameen')} />);
    fireEvent.change(screen.getByLabelText('Traveller 1 full name'), { target: { value: 'Ameen K' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save group details' }));
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0].expectedRosterRevision).toBe(3);
  });

  it('keeps typed rows on a stale save and reloads the latest on request', async () => {
    const bodies: Record<string, unknown>[] = [];
    let saves = 0;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (init?.method === 'PUT') {
        bodies.push(JSON.parse(String(init.body)));
        saves += 1;
        return saves === 1 ? json(STALE, 409) : json(customerBooking(5, 'Mine Again'));
      }
      if (url.endsWith('/api/public/bookings/RE-STALE1')) {
        return json(customerBooking(4, 'Changed By Coordinator'));
      }
      return json({});
    });
    render(<CustomerHarness initial={customerBooking(3, 'Ameen')} />);
    const input = screen.getByLabelText('Traveller 1 full name') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'My Typed Name' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save group details' }));

    expect(await screen.findByText(/Someone else changed this traveller list/)).toBeInTheDocument();
    expect((screen.getByLabelText('Traveller 1 full name') as HTMLInputElement).value).toBe('My Typed Name');

    fireEvent.click(screen.getByRole('button', { name: 'Reload latest' }));
    await waitFor(() =>
      expect((screen.getByLabelText('Traveller 1 full name') as HTMLInputElement).value).toBe(
        'Changed By Coordinator',
      ),
    );
    expect(screen.queryByRole('button', { name: 'Reload latest' })).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Traveller 1 full name'), { target: { value: 'Mine Again' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save group details' }));
    await waitFor(() => expect(bodies).toHaveLength(2));
    expect(bodies[1].expectedRosterRevision).toBe(4);
  });
});

const TRIPS = [
  { id: 'trip-1', slug: 'netravathi', title: 'Netravathi Peak Trek', packages: [], gearItems: [] },
] as unknown as AdminTrip[];

const BATCHES = [
  {
    id: 'batch-1',
    tripId: 'trip-1',
    batchCode: 'NETRA-20990501',
    startDate: '2099-05-01',
    endDate: '2099-05-03',
    priceInr: 2500,
    totalSeats: 20,
    bookedSeats: 2,
    reservedSeats: 0,
    seatsLeft: 18,
    status: 'OPEN',
    isPublished: true,
  },
] as unknown as AdminBatch[];

const adminBooking = (revision: number, name: string) =>
  ({
    id: 'bk-1',
    publicReference: 'RE-ABC123',
    batchId: 'batch-1',
    status: 'CONFIRMED',
    seatCount: 1,
    totalAmountInr: 2500,
    balanceDueInr: 0,
    leadName: 'Asha Menon',
    leadEmail: 'asha@example.com',
    leadPhone: '+919845012345',
    bookingSource: 'WHATSAPP',
    forestPermitTaken: false,
    rosterRevision: revision,
    travelers: [{ id: 'tr-1', fullName: name, forestPermitTaken: false, checkedInAt: null, noShowAt: null }],
    createdAt: '2025-12-10T00:00:00Z',
  }) as unknown as AdminBookingSummary;

function DrawerHarness() {
  const [booking, setBooking] = useState(adminBooking(5, 'Asha Menon'));
  return (
    <BookingDetailDrawer
      booking={booking}
      batches={BATCHES}
      trips={TRIPS}
      getToken={async () => 'tok'}
      onClose={() => {}}
      onBookingUpdated={setBooking}
      canUpdateStatus
      canToggleFieldOps={false}
      canViewIdPhotos={false}
      canInitiateRefund={false}
      canRecordBalance={false}
      canTransferBookings={false}
      canMarkNoShow={false}
      canDownloadReceipts={false}
    />
  );
}

describe('BookingDetailDrawer stale roster saves', () => {
  afterEach(() => vi.restoreAllMocks());

  it('sends the built revision, shows Reload latest on 409 and reloads the booking', async () => {
    const bodies: Record<string, unknown>[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/api/admin/bookings/bk-1/roster') && init?.method === 'PATCH') {
        bodies.push(JSON.parse(String(init.body)));
        return bodies.length === 1 ? json(STALE, 409) : json(adminBooking(7, 'Asha M'));
      }
      if (url.endsWith('/api/admin/bookings/search')) {
        return json([adminBooking(6, 'Asha From Leader')]);
      }
      return json([]);
    });
    render(<DrawerHarness />);

    fireEvent.change(await screen.findByLabelText('Traveler 1 Name'), { target: { value: 'Asha Typed' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Roster & Permits' }));
    expect(await screen.findByText(/Someone else changed this traveller list/)).toBeInTheDocument();
    expect(bodies[0].expectedRosterRevision).toBe(5);
    expect((screen.getByLabelText('Traveler 1 Name') as HTMLInputElement).value).toBe('Asha Typed');

    fireEvent.click(screen.getByRole('button', { name: 'Reload latest' }));
    await waitFor(() =>
      expect((screen.getByLabelText('Traveler 1 Name') as HTMLInputElement).value).toBe(
        'Asha From Leader',
      ),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Save Roster & Permits' }));
    await waitFor(() => expect(bodies).toHaveLength(2));
    expect(bodies[1].expectedRosterRevision).toBe(6);
  });
});
