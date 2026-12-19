import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { vi } from 'vitest';
import { ReconciliationSection } from '../src/components/admin/finance/ReconciliationSection';
import type { ReconciliationListResponse } from '../src/types/financeOps';

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status });
}

const OPEN_ROWS: ReconciliationListResponse = {
  providerChecked: false,
  rows: [
    {
      paymentId: 'pay-1',
      bookingId: 'bk-1',
      bookingReference: 'RE-201',
      bookingStatus: 'CONFIRMED',
      provider: 'razorpay',
      providerOrderId: 'order_1',
      providerPaymentId: null,
      amountPaise: 250000,
      capturedAt: '2026-12-18T10:00:00Z',
      reconciledAt: null,
      reconciledByAdminId: null,
      settlementReference: null,
      failureReason: null,
      amountMismatch: false,
      missingProviderId: true,
      bookingNotConfirmed: false,
      hasFailureReason: false,
    },
  ],
};

const NO_WEBHOOKS = { lastReceivedAt: null, total: 0, page: 1, pageSize: 25, items: [] };

describe('ReconciliationSection', () => {
  afterEach(() => vi.restoreAllMocks());

  it('shows the permanent disclosure, flags, and marks selected payments reconciled with settlement ref', async () => {
    const markedBodies: Array<Record<string, unknown>> = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes('/api/admin/payments/webhooks')) return json(NO_WEBHOOKS);
      if (url.includes('/api/admin/finance/reconciliation/mark') && init?.method === 'POST') {
        markedBodies.push(JSON.parse(String(init.body)));
        return json({ updated: 1, providerChecked: false });
      }
      if (url.includes('/api/admin/finance/reconciliation')) return json(OPEN_ROWS);
      return json([]);
    });

    render(<ReconciliationSection getToken={async () => 'tok'} />);

    expect(
      screen.getByText('This compares our own records. Check totals against the Razorpay settlement report.'),
    ).toBeInTheDocument();

    expect(await screen.findByText('RE-201')).toBeInTheDocument();
    expect(screen.getAllByText('Missing provider ID').length).toBeGreaterThanOrEqual(2);

    fireEvent.click(screen.getByRole('checkbox', { name: 'Select payment RE-201' }));
    fireEvent.change(screen.getByLabelText('Settlement reference'), {
      target: { value: 'SETL-DEC-19' },
    });
    const markButtons = screen.getAllByRole('button', { name: 'Mark reconciled' });
    fireEvent.click(markButtons[markButtons.length - 1]);

    await waitFor(() => expect(markedBodies.length).toBe(1));
    expect(markedBodies[0]).toEqual({
      paymentIds: ['pay-1'],
      settlementReference: 'SETL-DEC-19',
      reconciled: true,
    });
  });

  it('supports undoing a reconciled payment', async () => {
    const markedBodies: Array<Record<string, unknown>> = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes('/api/admin/payments/webhooks')) return json(NO_WEBHOOKS);
      if (url.includes('/api/admin/finance/reconciliation/mark') && init?.method === 'POST') {
        markedBodies.push(JSON.parse(String(init.body)));
        return json({ updated: 1, providerChecked: false });
      }
      if (url.includes('/api/admin/finance/reconciliation')) {
        return json({
          providerChecked: false,
          rows: [
            {
              ...OPEN_ROWS.rows[0],
              reconciledAt: '2026-12-19T05:00:00Z',
              settlementReference: 'SETL-1',
            },
          ],
        });
      }
      return json([]);
    });

    render(<ReconciliationSection getToken={async () => 'tok'} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Undo' }));

    await waitFor(() => expect(markedBodies.length).toBe(1));
    expect(markedBodies[0]).toEqual({
      paymentIds: ['pay-1'],
      settlementReference: null,
      reconciled: false,
    });
  });

  it('sends a large selection in batches of 200', async () => {
    const sizes: number[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      if (String(input).includes('/api/admin/payments/webhooks')) return json(NO_WEBHOOKS);
      if (String(input).includes('/reconciliation/mark')) {
        const ids = JSON.parse(String(init?.body)).paymentIds as string[];
        sizes.push(ids.length);
        return json({ updated: ids.length, providerChecked: false });
      }
      return json({
        providerChecked: false,
        rows: Array.from({ length: 205 }, (_, i) => ({ ...OPEN_ROWS.rows[0], paymentId: `pay-${i}` })),
      });
    });
    render(<ReconciliationSection getToken={async () => 'tok'} />);
    fireEvent.click(await screen.findByLabelText('Select all (205)'));
    const region = screen.getByRole('region', { name: 'Bulk reconciliation actions' });
    expect(within(region).getByRole('button', { name: 'Undo' })).toBeDisabled();
    fireEvent.click(within(region).getByRole('button', { name: 'Mark reconciled' }));
    expect(await screen.findByText('Marked 205 payment(s) as reconciled.')).toBeInTheDocument();
    expect(sizes).toEqual([200, 5]);
  });
});
