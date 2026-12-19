import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { vi } from 'vitest';
import { AdminOfflineBookingDesk } from '../src/components/admin/AdminOfflineBookingDesk';
import type { AdminBatch, AdminTrip } from '../src/types/admin';

const TRIPS = [
  { id: 'trip-1', slug: 'netravathi', title: 'Netravathi Peak Trek', packages: [], gearItems: [] },
] as unknown as AdminTrip[];
const batch = (id: string, status = 'OPEN') =>
  ({
    id,
    tripId: 'trip-1',
    batchCode: id.toUpperCase(),
    startDate: '2099-03-01',
    endDate: '2099-03-02',
    priceInr: 2599,
    totalSeats: 20,
    bookedSeats: 2,
    reservedSeats: 0,
    status,
    coordinatorAdminId: 'leader-other',
  }) as unknown as AdminBatch;
const BATCHES = [batch('b-first'), batch('b-second'), batch('b-closed', 'CLOSED')];

const draft = (batchId: string | null) => ({
  id: 'd-1',
  batchId,
  label: 'Asha Nair',
  payload: { leadName: 'Asha Nair', leadPhone: '9876543210', countryCode: '+91', seatCount: 2 },
  createdAt: '2026-12-19T03:00:00Z',
  updatedAt: '2026-12-19T03:00:00Z',
  expiresAt: '2026-12-26T03:00:00Z',
});

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status });
}

function mockApi(batchId: string | null) {
  const calls: Array<{ method: string; url: string; body: Record<string, unknown> | null }> = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    calls.push({ method, url, body: init?.body ? JSON.parse(String(init.body)) : null });
    if (url.includes('/desk/drafts')) {
      if (method === 'GET') return json([draft(batchId)]);
      if (method === 'PUT') return json({ error: { message: 'Draft was not found.' } }, 404);
      if (method === 'POST') return json({ ...draft(batchId), id: 'd-2' }, 201);
      return new Response(null, { status: 204 });
    }
    if (url.endsWith('/online-booking')) return json({ enabled: true, razorpayConfigured: true });
    if (url.endsWith('/bookings/offline')) {
      return json(
        {
          id: 'bk-1',
          publicReference: 'RE-D1',
          batchId: 'b-second',
          status: 'CONFIRMED',
          seatCount: 2,
          balanceDueInr: 5198,
          bookingSource: 'WHATSAPP',
          leadName: 'Asha Nair',
          leadPhone: '+919876543210',
          passAccessToken: 'tok',
          createdAt: '2026-12-19T03:00:00Z',
          latestOfflinePaymentId: 'pay-1',
        },
        201,
      );
    }
    return json([]);
  });
  return calls;
}

function renderDesk(leaderAdminId: string | null = null) {
  return render(
    <AdminOfflineBookingDesk
      batches={BATCHES}
      trips={TRIPS}
      bookings={[]}
      getToken={async () => 'tok'}
      onBookingsChange={() => {}}
      canRecordBalance
      leaderAdminId={leaderAdminId}
    />,
  );
}

async function openDraft() {
  fireEvent.click(await screen.findByRole('button', { name: 'Drafts (1)' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Open' }));
}

describe('WhatsApp Desk drafts', () => {
  afterEach(() => vi.restoreAllMocks());

  it.each([null, 'b-closed', 'b-deleted'])(
    'never falls back to another batch when the saved one is unusable (%s)',
    async (batchId) => {
      mockApi(batchId);
      renderDesk();
      await openDraft();
      expect(screen.getAllByDisplayValue('Asha Nair')[0]).toBeInTheDocument();
      expect(screen.getByText(/everything else is kept/i)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Create Offline Booking' })).toBeDisabled();
    },
  );

  it('books an opened draft on its batch, deletes it, and offers the payment link', async () => {
    const calls = mockApi('b-second');
    renderDesk();
    await openDraft();
    fireEvent.click(screen.getByRole('button', { name: 'Create Offline Booking' }));
    expect(await screen.findByRole('button', { name: /Send payment link/ })).toBeInTheDocument();
    expect(screen.getByText('Attach payment proof')).toBeInTheDocument();
    expect(calls.find((c) => c.url.endsWith('/bookings/offline'))?.body?.batchId).toBe('b-second');
    await waitFor(() =>
      expect(calls.some((c) => c.method === 'DELETE' && c.url.endsWith('/drafts/d-1'))).toBe(true),
    );
  });

  it('hides payment actions from a leader who does not run the departure', async () => {
    mockApi('b-second');
    renderDesk('leader-me');
    await openDraft();
    fireEvent.click(screen.getByRole('button', { name: 'Create Offline Booking' }));
    expect((await screen.findAllByText(/RE-D1/)).length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: /Send payment link/ })).not.toBeInTheDocument();
    expect(screen.queryByText('Attach payment proof')).not.toBeInTheDocument();
  });

  it('asks before replacing typed text and saves a new draft when the old one is gone', async () => {
    const calls = mockApi('b-second');
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    renderDesk();
    await openDraft();
    fireEvent.change(screen.getAllByDisplayValue('Asha Nair')[0], { target: { value: 'Asha K' } });
    await openDraft();
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(screen.getAllByDisplayValue('Asha K')[0]).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Close drafts' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
    expect(await screen.findByText(/saved\. Drafts hold no seats/)).toBeInTheDocument();
    expect(calls.filter((c) => c.method === 'POST').map((c) => c.body?.label)).toEqual(['Asha K']);
  });

  it.each([
    [false, '₹4,679'],
    [true, '₹5,198'],
  ])('prices a group at the desk with the discount paused: %s', async (paused, total) => {
    mockApi('b-second');
    const base = vi.mocked(globalThis.fetch).getMockImplementation()!;
    vi.mocked(globalThis.fetch).mockImplementation(async (input, init) =>
      String(input).endsWith('/online-booking')
        ? json({ enabled: true, razorpayConfigured: true, groupDiscountsPaused: paused })
        : base(input, init),
    );
    render(
      <AdminOfflineBookingDesk
        batches={BATCHES}
        trips={TRIPS.map((t) => ({ ...t, groupDiscountMinSeats: 2, groupDiscountPercent: 10 }))}
        bookings={[]}
        getToken={async () => 'tok'}
        onBookingsChange={() => {}}
        canRecordBalance
        leaderAdminId={null}
      />,
    );
    await openDraft();
    await waitFor(() => expect(document.body.textContent).toContain(total));
  });
});
