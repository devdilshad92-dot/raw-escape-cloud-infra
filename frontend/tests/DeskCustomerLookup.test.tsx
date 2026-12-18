import { act, fireEvent, render, screen } from '@testing-library/react';
import { vi } from 'vitest';
import { AdminOfflineBookingDesk } from '../src/components/admin/AdminOfflineBookingDesk';
import type { AdminBatch, AdminTrip } from '../src/types/admin';

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

const TRIPS = [
  { id: 'trip-1', slug: 'netravathi', title: 'Netravathi Peak', packages: [], gearItems: [] },
] as unknown as AdminTrip[];

const BATCHES = [
  {
    id: 'batch-1',
    tripId: 'trip-1',
    batchCode: 'NV-01',
    startDate: '2099-05-01',
    endDate: '2099-05-03',
    priceInr: 2599,
    totalSeats: 20,
    bookedSeats: 2,
    reservedSeats: 0,
    status: 'OPEN',
  },
] as unknown as AdminBatch[];

describe('Desk customer lookup', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('fills only empty fields from saved details and warns on duplicate without blocking save', async () => {
    const fetchMock = vi.fn((url: string) => {
      if (url.includes('/api/admin/customers/lookup')) {
        return Promise.resolve(
          json({
            found: true,
            name: 'Saved Name',
            email: 'saved@example.com',
            lastPickupPoint: 'Aluva',
            tripsCount: 3,
            bookingsCount: 3,
            lastTripTitle: 'Kedarkantha Trek',
            activeOnBatch: [
              { id: 'bk-dup', publicReference: 'RE-DUP1', seatCount: 2, status: 'CONFIRMED' },
            ],
          }),
        );
      }
      if (url.includes('/referral-sources')) {
        return Promise.resolve(json([]));
      }
      return Promise.resolve(json({}));
    });
    vi.stubGlobal('fetch', fetchMock);

    render(
      <AdminOfflineBookingDesk
        batches={BATCHES}
        trips={TRIPS}
        bookings={[]}
        getToken={async () => 'tok'}
        onBookingsChange={() => {}}
        canRecordBalance
        canLookupCustomers
      />,
    );

    const nameInput = screen.getByLabelText('Lead Name') as HTMLInputElement;
    const phoneInput = screen.getByLabelText('Lead Phone') as HTMLInputElement;
    const emailInput = screen.getByLabelText('Lead Email') as HTMLInputElement;
    const pickupInput = screen.getByLabelText('Pickup Point') as HTMLInputElement;

    // Type a custom name first — saved details must NOT overwrite it.
    fireEvent.change(nameInput, { target: { value: 'Typed Name' } });
    fireEvent.change(phoneInput, { target: { value: '9876543210' } });

    await act(async () => {
      vi.advanceTimersByTime(450);
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(screen.getByTestId('desk-returning-customer')).toHaveTextContent(
      'Returning customer · 3 trips · last: Kedarkantha Trek',
    );
    expect(screen.getByTestId('desk-duplicate-warning')).toHaveTextContent('RE-DUP1');
    expect(screen.getByTestId('desk-duplicate-warning')).toHaveTextContent('2 seats');

    // Submit button must remain enabled despite the duplicate warning.
    expect(screen.getByRole('button', { name: 'Create Offline Booking' })).toBeEnabled();

    fireEvent.click(screen.getByRole('button', { name: 'Use saved details' }));
    expect(nameInput.value).toBe('Typed Name');
    expect(emailInput.value).toBe('saved@example.com');
    expect(pickupInput.value).toBe('Aluva');
  });
});
