import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { vi } from 'vitest';
import { BookingDetailDrawer } from '../src/components/admin/bookings/BookingDetailDrawer';
import type { AdminBatch, AdminBookingSummary, AdminTrip } from '../src/types/admin';

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

const TRIPS = [
  { id: 'trip-1', slug: 'netravathi', title: 'Netravathi Peak Trek', packages: [], gearItems: [] },
] as unknown as AdminTrip[];

const BATCHES: AdminBatch[] = [
  {
    id: 'batch-1',
    tripId: 'trip-1',
    batchCode: 'NETRA-20260101',
    startDate: '2026-01-01',
    endDate: '2026-01-03',
    priceInr: 2500,
    originalPriceInr: null,
    totalSeats: 20,
    bookedSeats: 5,
    reservedSeats: 0,
    seatsLeft: 15,
    status: 'OPEN',
    isPublished: true,
    createdAt: '2025-12-01T00:00:00Z',
    updatedAt: '2025-12-01T00:00:00Z',
  },
  {
    id: 'batch-2',
    tripId: 'trip-1',
    batchCode: 'NETRA-20990501',
    startDate: '2099-05-01',
    endDate: '2099-05-03',
    priceInr: 2500,
    originalPriceInr: null,
    totalSeats: 20,
    bookedSeats: 4,
    reservedSeats: 0,
    seatsLeft: 16,
    status: 'OPEN',
    isPublished: true,
    createdAt: '2025-12-01T00:00:00Z',
    updatedAt: '2025-12-01T00:00:00Z',
  },
];

const BOOKING: AdminBookingSummary = {
  id: 'bk-1',
  publicReference: 'RE-ABC123',
  batchId: 'batch-1',
  status: 'CONFIRMED',
  seatCount: 2,
  totalAmountInr: 5000,
  balanceDueInr: 0,
  leadName: 'Asha Menon',
  leadEmail: 'asha@example.com',
  leadPhone: '+919845012345',
  pickupPoint: 'Kozhikode',
  bookingSource: 'WHATSAPP',
  forestPermitTaken: true,
  checkedInAt: null,
  travelers: [
    { id: 'tr-1', fullName: 'Asha Menon', forestPermitTaken: true, checkedInAt: null, noShowAt: null },
    { id: 'tr-2', fullName: 'Kiran Nair', forestPermitTaken: true, checkedInAt: '2026-01-01T06:00:00Z', noShowAt: null },
  ],
  reservedUntil: null,
  confirmedAt: '2025-12-10T00:00:00Z',
  createdAt: '2025-12-10T00:00:00Z',
};

describe('BookingDetailDrawer', () => {
  afterEach(() => vi.restoreAllMocks());

  it('renders tabs, adds a note with character counter, and handles transfer', async () => {
    const noteCalls: unknown[] = [];
    const transferCalls: unknown[] = [];

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/waivers')) {
        return json({ waiver: null, canSign: false, unnamedSeats: 0, travelers: [] });
      }
      if (url.endsWith('/api/admin/bookings/bk-1/notes') && init?.method === 'POST') {
        const body = JSON.parse(String(init.body));
        noteCalls.push(body);
        return json(
          {
            id: 'note-1',
            bookingId: 'bk-1',
            authorAdminId: 'adm-1',
            authorName: 'Ops User',
            body: body.body,
            createdAt: '2026-01-01T05:00:00Z',
          },
          201,
        );
      }
      if (url.endsWith('/api/admin/bookings/bk-1/notes')) return json([]);
      if (url.endsWith('/api/admin/bookings/bk-1/transfer') && init?.method === 'POST') {
        transferCalls.push(JSON.parse(String(init.body)));
        return json({ ...BOOKING, batchId: 'batch-2', forestPermitTaken: false, checkedInAt: null });
      }
      if (url.endsWith('/api/admin/bookings/bk-1/payments')) {
        return json({
          payments: [
            { id: 'p1', purpose: 'BOOKING', provider: 'UPI (offline)', amountPaise: 300000, capturedAt: '2025-12-10T20:00:00Z' },
          ],
          refunds: [],
          offlineRefundablePaise: 250000,
        });
      }
      return json([]);
    });

    const onUpdated = vi.fn();
    render(
      <BookingDetailDrawer
        booking={BOOKING}
        batches={BATCHES}
        trips={TRIPS}
        getToken={async () => 'tok'}
        onClose={() => {}}
        onBookingUpdated={onUpdated}
        canUpdateStatus
        canToggleFieldOps
        canViewIdPhotos
        canInitiateRefund
        canRecordBalance
        canTransferBookings
        canMarkNoShow
        canDownloadReceipts
      />,
    );

    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByText('RE-ABC123')).toBeInTheDocument();

    // Transfer action explains price/payments stay and check-in/permits cleared
    fireEvent.click(screen.getByRole('button', { name: /Transfer to another batch/i }));
    expect(screen.getByText(/Price and payments stay unchanged/i)).toBeInTheDocument();
    expect(screen.getByText(/16 seats left/i)).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Target batch'), { target: { value: 'batch-2' } });
    fireEvent.change(screen.getByLabelText(/Reason/), { target: { value: 'Moved to May batch' } });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm Transfer' }));

    await waitFor(() => expect(transferCalls).toHaveLength(1));
    expect(transferCalls[0]).toEqual({ targetBatchId: 'batch-2', reason: 'Moved to May batch' });
    expect(onUpdated).toHaveBeenCalledTimes(1);

    // Notes tab with 1000-char counter
    fireEvent.click(screen.getByRole('tab', { name: 'Notes' }));
    const noteInput = await screen.findByLabelText('Add internal note');
    expect(screen.getByText('0 / 1000')).toBeInTheDocument();
    fireEvent.change(noteInput, { target: { value: 'Vegetarian meal requested' } });
    expect(screen.getByText('25 / 1000')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Add Note' }));
    await waitFor(() => expect(noteCalls).toHaveLength(1));
    expect(await screen.findByText('Vegetarian meal requested')).toBeInTheDocument();
  });

  it('skips group invitation calls for roles without desk access', async () => {
    const urls: string[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      urls.push(String(input));
      return json([]);
    });

    render(
      <BookingDetailDrawer
        booking={BOOKING}
        batches={BATCHES}
        trips={TRIPS}
        getToken={async () => 'tok'}
        onClose={() => {}}
        onBookingUpdated={() => {}}
        canUpdateStatus={false}
        canToggleFieldOps={false}
        canViewIdPhotos={false}
        canInitiateRefund={false}
        canRecordBalance
        canTransferBookings={false}
        canMarkNoShow={false}
        canDownloadReceipts={false}
        canManageInvitations={false}
        initialTab="group"
      />,
    );

    await waitFor(() => expect(urls.length).toBeGreaterThan(0));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(urls.some((url) => url.includes('/invitations') || url.includes('/group-progress'))).toBe(
      false,
    );
  });

  it('reuses Idempotency-Key when retrying a failed offline refund', async () => {
    const keys: string[] = [];
    let attempt = 0;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/waivers')) {
        return json({ waiver: null, canSign: false, unnamedSeats: 0, travelers: [] });
      }
      if (url.endsWith('/api/admin/bookings/bk-1/payments')) {
        return json({
          payments: [
            { id: 'p1', purpose: 'BOOKING', provider: 'UPI (offline)', amountPaise: 300000, capturedAt: '2025-12-10T20:00:00Z' },
          ],
          refunds: [],
          offlineRefundablePaise: 250000,
        });
      }
      if (url.endsWith('/api/admin/bookings/bk-1/offline-refund') && init?.method === 'POST') {
        attempt += 1;
        const headers = init.headers as Record<string, string>;
        keys.push(headers['Idempotency-Key']);
        if (attempt === 1) {
          return json({ detail: 'Temporary gateway error' }, 500);
        }
        return json({
          bookingId: 'bk-1',
          bookingStatus: 'PARTIALLY_REFUNDED',
          refundedPaise: 100000,
          refundIds: ['ref-1'],
          idempotentReplay: false,
        });
      }
      return json([]);
    });

    render(
      <BookingDetailDrawer
        booking={BOOKING}
        batches={BATCHES}
        trips={TRIPS}
        getToken={async () => 'tok'}
        onClose={() => {}}
        onBookingUpdated={() => {}}
        canUpdateStatus
        canToggleFieldOps
        canViewIdPhotos
        canInitiateRefund
        canRecordBalance
        canTransferBookings
        canMarkNoShow
        canDownloadReceipts
        initialTab="payments"
      />,
    );

    expect(await screen.findByText(/Booking payment: ₹3,000/)).toBeInTheDocument();
    // 20:00 UTC is the next day in India, and the limit comes from the server.
    expect(screen.getByText(/11 Dec 2025/)).toBeInTheDocument();
    expect(screen.getByText('₹2,500')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Payment statement' })).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Amount (₹)'), { target: { value: '1000' } });
    fireEvent.change(screen.getByLabelText(/Reason/), { target: { value: 'Customer cancelled 1 seat' } });
    fireEvent.click(screen.getByRole('button', { name: 'Review offline refund' }));

    expect(screen.getByText(/Confirm recording offline refund of/i)).toBeInTheDocument();

    // First attempt fails
    fireEvent.click(screen.getByRole('button', { name: 'Confirm refund' }));
    expect(await screen.findByText(/Temporary gateway error/i)).toBeInTheDocument();

    // Second attempt retries with the exact same Idempotency-Key
    fireEvent.click(screen.getByRole('button', { name: 'Confirm refund' }));
    await waitFor(() => expect(keys).toHaveLength(2));
    expect(keys[0]).toBeTruthy();
    expect(keys[1]).toBe(keys[0]);
  });

  it('toggles no-show for non-checked-in traveller from start date', async () => {
    const sent: unknown[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/waivers')) {
        return json({ waiver: null, canSign: false, unnamedSeats: 0, travelers: [] });
      }
      if (url.endsWith('/api/admin/bookings/bk-1/no-show') && init?.method === 'PATCH') {
        sent.push(JSON.parse(String(init.body)));
        return json(BOOKING);
      }
      return json([]);
    });

    render(
      <BookingDetailDrawer
        booking={BOOKING}
        batches={BATCHES}
        trips={TRIPS}
        getToken={async () => 'tok'}
        onClose={() => {}}
        onBookingUpdated={() => {}}
        canUpdateStatus
        canToggleFieldOps
        canViewIdPhotos={false}
        canInitiateRefund={false}
        canRecordBalance={false}
        canTransferBookings={false}
        canMarkNoShow
        canDownloadReceipts={false}
      />,
    );

    const buttons = screen.getAllByRole('button', { name: 'Mark No-show' });
    // First traveller (not checked in) is enabled; second (checked in) is disabled.
    expect(buttons[0]).toBeEnabled();
    expect(buttons[1]).toBeDisabled();

    fireEvent.click(buttons[0]);
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toEqual({ travelerId: 'tr-1', noShow: true });
  });
});
