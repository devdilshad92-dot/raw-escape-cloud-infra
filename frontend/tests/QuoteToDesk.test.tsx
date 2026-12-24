import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AdminOfflineBookingDesk } from '../src/components/admin/AdminOfflineBookingDesk';
import type { AdminBatch, AdminTrip } from '../src/types/admin';
import type { DeskPrefill } from '../src/utils/deskPrefill';

const TRIPS = [
  {
    id: 'trip-1',
    slug: 'netravathi',
    title: 'Netravathi Peak',
    packages: [{ id: 'pkg-base', name: 'Base', priceInr: 3000 }],
    gearItems: [],
  },
] as unknown as AdminTrip[];

const BATCHES = [
  {
    id: 'batch-1',
    tripId: 'trip-1',
    batchCode: 'NV-JAN',
    startDate: '2099-01-10',
    endDate: '2099-01-11',
    priceInr: 3000,
    totalSeats: 250,
    bookedSeats: 0,
    reservedSeats: 0,
    status: 'OPEN',
  },
] as unknown as AdminBatch[];

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status });
}

describe('AdminOfflineBookingDesk quote conversion & complimentary seats', () => {
  afterEach(() => vi.restoreAllMocks());

  it('shows locked banner, disables seat input, hides discount/package, and sends quotationId', async () => {
    let submittedBody: Record<string, unknown> | null = null;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      if (String(input).endsWith('/api/admin/bookings/offline') && init?.method === 'POST') {
        submittedBody = JSON.parse(String(init.body));
        return json(
          {
            id: 'bk-1',
            publicReference: 'RE-QUOTE1',
            batchId: 'batch-1',
            status: 'CONFIRMED',
            seatCount: 220,
            complimentarySeats: 10,
            quotationId: 'quote-1',
            quotationReference: 'QT-ABCDEFGH',
            balanceDueInr: 530000,
            bookingSource: 'WHATSAPP',
            leadName: 'College Coordinator',
            leadPhone: '+919845012345',
            passAccessToken: 'tok',
            travelers: [],
            createdAt: new Date().toISOString(),
          },
          201,
        );
      }
      return json([]);
    });

    const prefill: DeskPrefill = {
      nonce: 1,
      leadName: 'College Coordinator',
      phone: '+919845012345',
      email: '',
      batchId: 'batch-1',
      seatCount: 220,
      complimentarySeats: 10,
      bookingSource: 'WHATSAPP',
      referral: '',
      quotationId: 'quote-1',
      quotationReference: 'QT-ABCDEFGH',
      quotationRevision: 2,
      quoteTotalInr: 630000,
    };

    render(
      <AdminOfflineBookingDesk
        batches={BATCHES}
        trips={TRIPS}
        bookings={[]}
        getToken={async () => 'tok'}
        onBookingsChange={vi.fn()}
        canRecordBalance={false}
        prefill={prefill}
      />,
    );

    const banner = await screen.findByTestId('quoted-price-banner');
    expect(banner.textContent).toContain('Quoted price');
    expect(banner.textContent).toContain('6,30,000');
    expect(banner.textContent).toContain('220 travellers');
    expect(banner.textContent).toContain('QT-ABCDEFGH rev 2');

    const seatsInput = screen.getByRole('spinbutton', { name: 'Seats' }) as HTMLInputElement;
    expect(seatsInput).toBeDisabled();
    expect(screen.getByTestId('offline-booking-estimate').textContent).toContain('6,30,000');
    expect(screen.queryByLabelText(/Manual Discount/i)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/Package Tier/i)).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/Advance Paid/i), { target: { value: '100000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create Offline Booking' }));

    await waitFor(() => expect(submittedBody).not.toBeNull());
    expect(submittedBody).toMatchObject({
      quotationId: 'quote-1',
      seatCount: 220,
      complimentarySeats: 10,
      amountPaidInr: 100000,
      packageId: null,
      manualDiscountInr: 0,
    });
  });

  it('recomputes the estimate with complimentary seats on non-quote bookings', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => json([]));

    render(
      <AdminOfflineBookingDesk
        batches={BATCHES}
        trips={TRIPS}
        bookings={[]}
        getToken={async () => 'tok'}
        onBookingsChange={vi.fn()}
        canRecordBalance={false}
      />,
    );

    const seatsInput = (await screen.findByRole('spinbutton', { name: 'Seats' })) as HTMLInputElement;
    fireEvent.change(seatsInput, { target: { value: '220' } });
    expect(screen.getByTestId('offline-booking-estimate').textContent).toContain('6,60,000');

    fireEvent.click(screen.getByText(/More options: Discount, Pickup, Email/i));
    const compInput = screen.getByLabelText('Complimentary seats') as HTMLInputElement;
    fireEvent.change(compInput, { target: { value: '10' } });

    expect(screen.getByTestId('offline-booking-estimate').textContent).toContain('6,30,000');
  });
});
