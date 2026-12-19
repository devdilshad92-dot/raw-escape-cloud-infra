import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { vi } from 'vitest';
import { AnalyticsSection } from '../src/components/admin/analytics/AnalyticsSection';

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status });
}

const SAMPLE_ANALYTICS = {
  fromDate: '2026-02-01',
  toDate: '2026-02-28',
  compare: 'previous',
  granularity: 'day',
  moneyVisible: true,
  summary: {
    bookings: 12,
    seats: 28,
    cancelledBookings: 2,
    cancellationRatePct: 14.3,
    uniqueCustomers: 10,
    repeatCustomers: 3,
    repeatCustomerSharePct: 30.0,
    leadsTotal: 20,
    leadsConverted: 5,
    leadConversionPct: 25.0,
    collectionsPaise: 1200000,
    refundsPaise: 200000,
    netCollectionsPaise: 1000000,
    avgBookingValuePaise: 83333,
  },
  previousFromDate: '2026-01-04',
  previousToDate: '2026-01-31',
  previous: {
    bookings: 10,
    seats: 20,
    cancelledBookings: 1,
    cancellationRatePct: 9.1,
    uniqueCustomers: 9,
    repeatCustomers: 2,
    repeatCustomerSharePct: 22.2,
    leadsTotal: 15,
    leadsConverted: 3,
    leadConversionPct: 20.0,
    collectionsPaise: 900000,
    refundsPaise: 100000,
    netCollectionsPaise: 800000,
    avgBookingValuePaise: 80000,
  },
  series: [
    {
      bucket: '2026-02-01',
      label: '01 Feb',
      bookings: 2,
      seats: 4,
      collectionsPaise: 200000,
      refundsPaise: 0,
      netCollectionsPaise: 200000,
      avgBookingValuePaise: 100000,
    },
  ],
  sources: [{ source: 'WEBSITE', bookings: 8, seats: 18, sharePct: 66.7 }],
  leadsBySource: [{ source: 'INSTAGRAM', total: 10, converted: 3, conversionPct: 30.0 }],
  occupancy: [
    {
      tripId: 't-1',
      tripTitle: 'Netravathi Peak',
      month: '2026-02',
      bookedSeats: 15,
      totalSeats: 20,
      occupancyPct: 75.0,
    },
  ],
  topTrips: [
    {
      tripId: 't-1',
      tripTitle: 'Netravathi Peak',
      bookings: 8,
      seats: 18,
      netCollectionsPaise: 700000,
    },
  ],
};

describe('AnalyticsSection', () => {
  afterEach(() => vi.restoreAllMocks());

  it('renders KPIs, deltas in words, SVG chart with table toggle, and saved reports', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/api/admin/analytics/saved-reports')) {
        return json([
          {
            id: 'rep-1',
            adminId: 'a-1',
            name: 'Ops Monthly',
            config: { presetDays: 30, compare: 'previous' },
            createdAt: '2026-02-01T00:00:00Z',
            updatedAt: '2026-02-01T00:00:00Z',
          },
        ]);
      }
      if (url.includes('/api/admin/analytics')) {
        return json(SAMPLE_ANALYTICS);
      }
      return json([]);
    });

    render(<AnalyticsSection getToken={async () => 'tok'} />);

    await waitFor(() => {
      expect(screen.getByText('Net collections')).toBeInTheDocument();
    });
    expect(screen.getByText('₹10,000')).toBeInTheDocument();
    expect(screen.getByText(/↑ up 25% vs previous/i)).toBeInTheDocument();
    expect(screen.getByText('Ops Monthly')).toBeInTheDocument();
    expect(screen.getAllByText('Netravathi Peak').length).toBeGreaterThanOrEqual(1);

    // Accessible chart toggle to table
    const tableToggles = screen.getAllByRole('button', { name: 'Show table' });
    fireEvent.click(tableToggles[0]);
    expect(screen.getByRole('cell', { name: '01 Feb' })).toBeInTheDocument();
  });

  it('hides money KPIs when moneyVisible is false', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/saved-reports')) return json([]);
      return json({
        ...SAMPLE_ANALYTICS,
        moneyVisible: false,
        summary: {
          ...SAMPLE_ANALYTICS.summary,
          collectionsPaise: null,
          refundsPaise: null,
          netCollectionsPaise: null,
          avgBookingValuePaise: null,
        },
      });
    });

    render(<AnalyticsSection getToken={async () => 'tok'} />);

    await waitFor(() => {
      expect(screen.getByText(/Money figures hidden for your role/i)).toBeInTheDocument();
    });
    expect(screen.queryByText('Net collections')).not.toBeInTheDocument();
    expect(screen.getAllByText('Bookings').length).toBeGreaterThanOrEqual(1);
  });

  it('shows error with retry on failed load', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/saved-reports')) return json([]);
      return json({ error: { message: 'Analytics unavailable' } }, 500);
    });

    render(<AnalyticsSection getToken={async () => 'tok'} />);

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Analytics unavailable');
    });
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
  });

  it('saves a preset as a rolling period and fixed dates as dates', async () => {
    const bodies: Array<{ config: Record<string, unknown> }> = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      if (init?.method === 'POST') {
        bodies.push(JSON.parse(String(init.body)));
        return json({}, 201);
      }
      return json(String(input).includes('/saved-reports') ? [] : SAMPLE_ANALYTICS);
    });
    render(<AnalyticsSection getToken={async () => 'tok'} />);
    const save = async (name: string) => {
      fireEvent.change(await screen.findByLabelText('Report name'), { target: { value: name } });
      fireEvent.click(screen.getByRole('button', { name: 'Save view' }));
    };

    await save('Rolling');
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0].config).toEqual({ presetDays: 30, compare: 'previous' });

    fireEvent.change(screen.getByLabelText('From (IST)'), { target: { value: '2026-01-01' } });
    await screen.findByText('Report saved.');
    await save('Fixed');
    await waitFor(() => expect(bodies).toHaveLength(2));
    expect(bodies[1].config).toMatchObject({ fromDate: '2026-01-01' });
    expect(bodies[1].config).not.toHaveProperty('presetDays');
  });
});
