import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { vi } from 'vitest';
import { AdminCustomersSection } from '../src/components/admin/customers/AdminCustomersSection';
import type { CustomerDetailResponse, CustomerListItem } from '../src/types/customers';

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

const CUSTOMER_1: CustomerListItem = {
  id: 'cust-1',
  phone: '+919845012345',
  fullName: 'Meera Krishnan',
  email: 'meera@example.com',
  tags: ['VIP', 'Repeat'],
  marketingConsent: true,
  bookingsCount: 3,
  tripsCompleted: 2,
  lastTripDate: '2026-11-10',
  outstandingBalanceInr: 1500,
  createdAt: '2026-01-10T09:00:00Z',
  updatedAt: '2026-11-12T09:00:00Z',
};

const DETAIL_1: CustomerDetailResponse = {
  id: 'cust-1',
  phone: '+919845012345',
  fullName: 'Meera Krishnan',
  email: 'meera@example.com',
  tags: ['VIP'],
  notes: 'Prefers window seat',
  marketingConsent: true,
  marketingConsentAt: '2026-10-01T10:30:00Z',
  marketingConsentSource: 'ADMIN',
  mergedIntoId: null,
  createdAt: '2026-01-10T09:00:00Z',
  updatedAt: '2026-11-12T09:00:00Z',
  lifetimeCapturedPaise: 1500000,
  lifetimeRefundedPaise: 200000,
  lifetimeNetPaise: 1300000,
  lifetimeNetInr: 13000,
  bookings: [
    {
      id: 'bk-1',
      publicReference: 'RE-ABC123',
      tripTitle: 'Netravathi Peak Trek',
      batchCode: 'NET-2026-11',
      startDate: '2026-11-10',
      endDate: '2026-11-11',
      seatCount: 2,
      status: 'CONFIRMED',
      totalAmountInr: 5000,
      balanceDueInr: 1500,
    },
  ],
  leads: [],
  quotations: [],
};

describe('AdminCustomersSection', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('uses POST search with debounce and ignores stale responses', async () => {
    vi.useFakeTimers();
    const searchResolvers: Array<(res: Response) => void> = [];
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
      const url = String(input);
      if (url.endsWith('/api/admin/customers/tags')) {
        return Promise.resolve(json(['VIP', 'Repeat']));
      }
      if (url.endsWith('/api/admin/customers/search') && init?.method === 'POST') {
        return new Promise<Response>((resolve) => {
          searchResolvers.push(resolve);
        });
      }
      return Promise.resolve(json([]));
    });

    render(
      <AdminCustomersSection
        getToken={async () => 'tok'}
        activeCustomerId={null}
        onOpenCustomer={() => {}}
        onCloseCustomer={() => {}}
      />,
    );

    // Initial search call (after async getToken resolves)
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(searchResolvers).toHaveLength(1);

    const input = screen.getByLabelText('Search customers by name, phone, or email');
    fireEvent.change(input, { target: { value: 'meera' } });
    await act(async () => {
      vi.advanceTimersByTime(260);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(searchResolvers).toHaveLength(2);

    // Resolve fresh (second) response first
    await act(async () => {
      searchResolvers[1](json({ items: [CUSTOMER_1], total: 1, page: 1, pageSize: 25 }));
      await Promise.resolve();
    });
    expect(screen.getAllByText('Meera Krishnan').length).toBeGreaterThan(0);

    // Resolve stale (first) response — must be ignored
    await act(async () => {
      searchResolvers[0](
        json({
          items: [{ ...CUSTOMER_1, id: 'cust-stale', fullName: 'Stale Traveller' }],
          total: 1,
          page: 1,
          pageSize: 25,
        }),
      );
      await Promise.resolve();
    });
    expect(screen.queryByText('Stale Traveller')).not.toBeInTheDocument();
    expect(screen.getAllByText('Meera Krishnan').length).toBeGreaterThan(0);

    // Ensure search sent phone/query via POST body, never query string
    const searchCall = fetchMock.mock.calls.find((c) => String(c[0]).includes('/customers/search'));
    expect(String(searchCall?.[0])).not.toContain('meera');
  });

  it('opens profile drawer with stats, marketing consent explanation, and booking open action', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/api/admin/customers/tags')) return json(['VIP']);
      if (url.endsWith('/api/admin/customers/search')) {
        return json({ items: [CUSTOMER_1], total: 1, page: 1, pageSize: 25 });
      }
      if (url.endsWith('/api/admin/customers/cust-1')) return json(DETAIL_1);
      if (url.endsWith('/api/admin/customers/cust-1/merge-candidates')) return json([]);
      return json([]);
    });

    const onOpenBooking = vi.fn();
    render(
      <AdminCustomersSection
        getToken={async () => 'tok'}
        activeCustomerId="cust-1"
        onOpenCustomer={() => {}}
        onCloseCustomer={() => {}}
        onOpenBooking={onOpenBooking}
      />,
    );

    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    // The dialog frame shows before the profile has loaded.
    expect(await screen.findByText(/Booking confirmations and trek updates are sent separately/i)).toBeInTheDocument();
    expect(screen.getByText('₹13,000')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Open' }));
    expect(onOpenBooking).toHaveBeenCalledWith('bk-1');
  });

  it('shows error with retry when search fails', async () => {
    let attempts = 0;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/api/admin/customers/tags')) return json([]);
      if (url.endsWith('/api/admin/customers/search')) {
        attempts += 1;
        if (attempts === 1) return json({ detail: 'Server busy' }, 500);
        return json({ items: [CUSTOMER_1], total: 1, page: 1, pageSize: 25 });
      }
      return json([]);
    });

    render(
      <AdminCustomersSection
        getToken={async () => 'tok'}
        activeCustomerId={null}
        onOpenCustomer={() => {}}
        onCloseCustomer={() => {}}
      />,
    );

    expect(await screen.findByRole('alert')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(screen.getAllByText('Meera Krishnan').length).toBeGreaterThan(0));
  });
});
