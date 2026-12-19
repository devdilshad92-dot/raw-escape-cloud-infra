import { fireEvent, render, screen } from '@testing-library/react';
import { vi } from 'vitest';
import { ReceivablesSection } from '../src/components/admin/finance/ReceivablesSection';
import type { ReceivablesResponse } from '../src/types/financeOps';

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status });
}

const DATA: ReceivablesResponse = {
  asOfDate: '2026-12-19',
  totalBalancePaise: 700000,
  buckets: [
    { bucket: 'overdue', count: 1, totalBalancePaise: 300000 },
    { bucket: '0-3', count: 1, totalBalancePaise: 400000 },
    { bucket: '4-7', count: 0, totalBalancePaise: 0 },
    { bucket: '8-30', count: 0, totalBalancePaise: 0 },
    { bucket: 'later', count: 0, totalBalancePaise: 0 },
  ],
  rows: [
    {
      bookingId: 'bk-1',
      reference: 'RE-101',
      leadName: 'Asha Menon',
      phone: '+919845012345',
      tripTitle: 'Netravathi Peak',
      batchCode: 'NET-DEC',
      startDate: '2026-12-18',
      daysToDeparture: -1,
      bucket: 'overdue',
      totalPaise: 500000,
      paidPaise: 200000,
      balancePaise: 300000,
    },
    {
      bookingId: 'bk-2',
      reference: 'RE-102',
      leadName: 'Binu Joseph',
      phone: '+919845067890',
      tripTitle: 'Kedarkantha Trek',
      batchCode: 'KK-DEC',
      startDate: '2026-12-21',
      daysToDeparture: 2,
      bucket: '0-3',
      totalPaise: 900000,
      paidPaise: 500000,
      balancePaise: 400000,
    },
  ],
};

describe('ReceivablesSection', () => {
  afterEach(() => vi.restoreAllMocks());

  it('shows bucket tiles, filters rows, builds WhatsApp link from balance template, and opens booking drawer', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      if (String(input).includes('/api/admin/finance/receivables')) return json(DATA);
      return json([]);
    });

    const onOpenBooking = vi.fn();
    render(
      <ReceivablesSection
        getToken={async () => 'tok'}
        whatsappTemplates={{
          bookingConfirmed: 'Confirmed',
          balanceReminder: 'Hello {name}, balance ₹{balance} due for {trip}.',
          pickupDetails: 'Pickup',
          certificateReady: 'Cert',
        }}
        onOpenBooking={onOpenBooking}
      />,
    );

    expect(await screen.findByText('Asha Menon')).toBeInTheDocument();
    expect(screen.getByText('Binu Joseph')).toBeInTheDocument();

    const waLink = screen.getByRole('link', { name: 'WhatsApp reminder to Asha Menon' });
    expect(waLink.getAttribute('href')).toContain(
      encodeURIComponent('Hello Asha Menon, balance ₹3,000 due for Netravathi Peak.'),
    );

    // Filter by overdue bucket
    fireEvent.click(screen.getByRole('button', { name: /Overdue \(1\)/i }));
    expect(screen.getByText('Asha Menon')).toBeInTheDocument();
    expect(screen.queryByText('Binu Joseph')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Open' }));
    expect(onOpenBooking).toHaveBeenCalledWith('bk-1');
  });
});
