import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { vi } from 'vitest';
import { AdminBookingsSection } from '../src/components/admin/AdminBookingsSection';
import type { AdminBatch, AdminBookingSummary, AdminTrip } from '../src/types/admin';

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

const TRIPS = [
  { id: 'trip-1', slug: 'netravathi', title: 'Netravathi Peak', isPublished: true },
] as unknown as AdminTrip[];

const BATCHES = [
  {
    id: 'batch-1',
    tripId: 'trip-1',
    batchCode: 'NETRA-01',
    startDate: '2099-03-01',
    endDate: '2099-03-03',
    priceInr: 2500,
    totalSeats: 20,
    bookedSeats: 4,
    reservedSeats: 0,
    status: 'OPEN',
  },
] as unknown as AdminBatch[];

const BOOKINGS: AdminBookingSummary[] = [
  {
    id: 'bk-1',
    publicReference: 'RE-ONE',
    batchId: 'batch-1',
    status: 'CONFIRMED',
    seatCount: 2,
    totalAmountInr: 5000,
    leadName: 'Asha',
    leadEmail: 'asha@example.com',
    leadPhone: '+919800000001',
    pickupPoint: 'Kozhikode',
    forestPermitTaken: false,
    reservedUntil: null,
    confirmedAt: '2026-01-01T00:00:00Z',
    createdAt: '2026-01-01T00:00:00Z',
  },
  {
    id: 'bk-2',
    publicReference: 'RE-TWO',
    batchId: 'batch-1',
    status: 'CANCELLED',
    seatCount: 1,
    totalAmountInr: 2500,
    leadName: 'Ravi',
    leadEmail: 'ravi@example.com',
    leadPhone: '+919800000002',
    pickupPoint: 'Kozhikode',
    forestPermitTaken: false,
    reservedUntil: null,
    confirmedAt: null,
    createdAt: '2026-01-01T00:00:00Z',
  },
];

describe('AdminBookingsSection bulk actions', () => {
  afterEach(() => vi.restoreAllMocks());

  it('selects page, runs bulk check-in, reports per-booking failures with references, and clears on filter change', async () => {
    const bulkCalls: unknown[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/api/admin/bookings/bulk') && init?.method === 'POST') {
        bulkCalls.push(JSON.parse(String(init.body)));
        return json({
          results: [
            { id: 'bk-1', ok: true, error: null },
            { id: 'bk-2', ok: false, error: 'Booking is not confirmed.' },
          ],
        });
      }
      if (url.includes('/api/admin/bookings')) return json(BOOKINGS);
      return json([]);
    });

    render(
      <AdminBookingsSection
        bookings={BOOKINGS}
        batches={BATCHES}
        trips={TRIPS}
        canUpdateStatus
        canInitiateRefund={false}
        canToggleFieldOps
        canBulkBookingOps
        getToken={async () => 'tok'}
        onBookingsChange={() => {}}
      />,
    );

    // Select page checkbox selects both bookings
    fireEvent.click(screen.getByLabelText('Select all bookings on this page'));
    expect(screen.getByText('2 selected')).toBeInTheDocument();

    // Changing a filter clears selection
    fireEvent.change(screen.getByLabelText('Filter bookings by status'), {
      target: { value: 'CONFIRMED' },
    });
    expect(screen.queryByText('2 selected')).toBeNull();

    // Reset filter and select both again
    fireEvent.change(screen.getByLabelText('Filter bookings by status'), {
      target: { value: 'ALL' },
    });
    fireEvent.click(screen.getByLabelText('Select all bookings on this page'));
    expect(screen.getByText('2 selected')).toBeInTheDocument();

    // Trigger bulk check-in
    fireEvent.click(screen.getByRole('button', { name: 'Check in' }));
    await waitFor(() => expect(bulkCalls).toHaveLength(1));
    expect(bulkCalls[0]).toEqual({ action: 'check_in', bookingIds: ['bk-1', 'bk-2'] });

    // Failure displays booking reference
    expect(await screen.findByText(/RE-TWO: Booking is not confirmed\./)).toBeInTheDocument();
  });
});
