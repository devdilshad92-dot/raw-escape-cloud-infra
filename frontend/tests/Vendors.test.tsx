import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { vi } from 'vitest';
import { VendorsSection } from '../src/components/admin/finance/VendorsSection';
import type { VendorDetail, VendorSummary } from '../src/types/financeOps';

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status });
}

const VENDOR_SUMMARY: VendorSummary = {
  id: 'v-1',
  name: 'Malabar Travels',
  category: 'TRANSPORT',
  contactName: 'Raju Nair',
  phone: '+919845011111',
  paymentDetails: 'malabar@okaxis',
  notes: 'Tempo Traveller fleet',
  isActive: true,
  billedPaise: 1500000,
  paidPaise: 500000,
  outstandingPaise: 1000000,
  overduePaise: 1000000,
  createdAt: '2026-12-01T00:00:00Z',
  updatedAt: '2026-12-01T00:00:00Z',
};

const VENDOR_DETAIL: VendorDetail = {
  ...VENDOR_SUMMARY,
  bills: [
    {
      id: 'b-1',
      vendorId: 'v-1',
      batchId: null,
      billNumber: 'INV-101',
      description: 'Wayand Jeep Rental',
      amountPaise: 1500000,
      paidPaise: 500000,
      outstandingPaise: 1000000,
      billDate: '2026-12-01',
      dueDate: '2026-12-10',
      financeEntryId: 'fe-1',
      createdByAdminId: 'admin-1',
      cancelledAt: null,
      createdAt: '2026-12-01T00:00:00Z',
      updatedAt: '2026-12-01T00:00:00Z',
      payments: [
        {
          id: 'p-1',
          billId: 'b-1',
          amountPaise: 500000,
          method: 'UPI',
          reference: 'UTR-INIT',
          paidOn: '2026-12-02',
          idempotencyKey: 'init-key',
          createdByAdminId: 'admin-1',
          createdAt: '2026-12-02T00:00:00Z',
        },
      ],
    },
  ],
};

describe('VendorsSection', () => {
  afterEach(() => vi.restoreAllMocks());

  it('lists totals without exposing paymentDetails, and shows paymentDetails inside the vendor panel', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/api/admin/vendors/v-1')) return json(VENDOR_DETAIL);
      if (url.includes('/api/admin/vendors')) return json([VENDOR_SUMMARY]);
      return json([]);
    });

    render(<VendorsSection getToken={async () => 'tok'} />);
    expect(await screen.findByText('Malabar Travels')).toBeInTheDocument();
    // Payment details must NOT appear in the list view.
    expect(screen.queryByText('malabar@okaxis')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Open vendor' }));
    expect(await screen.findByText('malabar@okaxis')).toBeInTheDocument();
  });

  it('blocks double payment while in-flight and reuses the same Idempotency-Key on retry', async () => {
    const paymentCalls: Array<{ key: string | null; body: Record<string, unknown> }> = [];
    let failFirst = true;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes('/api/admin/vendors/bills/b-1/payments') && init?.method === 'POST') {
        const headers = new Headers(init.headers);
        paymentCalls.push({
          key: headers.get('Idempotency-Key'),
          body: JSON.parse(String(init.body)),
        });
        if (failFirst) {
          failFirst = false;
          return new Promise<Response>((resolve) => {
            window.setTimeout(() => resolve(json({ detail: 'Temporary gateway error' }, 500)), 20);
          });
        }
        return json(
          {
            id: 'p-2',
            billId: 'b-1',
            amountPaise: 500000,
            method: 'UPI',
            reference: 'UTR-99',
            paidOn: '2026-12-19',
            idempotencyKey: headers.get('Idempotency-Key') ?? '',
            createdByAdminId: 'admin-1',
            createdAt: '2026-12-19T00:00:00Z',
          },
          201,
        );
      }
      if (url.includes('/api/admin/vendors/v-1')) return json(VENDOR_DETAIL);
      if (url.includes('/api/admin/vendors')) return json([VENDOR_SUMMARY]);
      return json([]);
    });

    render(<VendorsSection getToken={async () => 'tok'} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Open vendor' }));
    fireEvent.click(await screen.findByRole('button', { name: /Record payment/i }));

    // Entering more than outstanding is rejected before confirmation.
    const amountInput = await screen.findByLabelText(/Payment amount/i);
    fireEvent.change(amountInput, { target: { value: '20000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Review payment' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/exceed outstanding/i);

    fireEvent.change(amountInput, { target: { value: '5000' } });
    fireEvent.change(screen.getByLabelText(/Reference/i), { target: { value: 'UTR-99' } });
    fireEvent.click(screen.getByRole('button', { name: 'Review payment' }));

    const confirmBtn = await screen.findByRole('button', { name: 'Confirm payment' });
    // Rapid double click must only fire one POST.
    fireEvent.click(confirmBtn);
    fireEvent.click(confirmBtn);

    await waitFor(() => expect(paymentCalls.length).toBe(1));
    expect(await screen.findByRole('alert')).toHaveTextContent(/Temporary gateway error/i);

    // Retry reuses the exact same Idempotency-Key.
    fireEvent.click(screen.getByRole('button', { name: 'Confirm payment' }));
    await waitFor(() => expect(paymentCalls.length).toBe(2));
    expect(paymentCalls[0].key).toBeTruthy();
    expect(paymentCalls[1].key).toBe(paymentCalls[0].key);
  });

  it('shows a failed bill cancellation inside its own dialog', async () => {
    const unpaid = {
      ...VENDOR_DETAIL,
      bills: [{ ...VENDOR_DETAIL.bills[0], paidPaise: 0, outstandingPaise: 1500000, payments: [] }],
    };
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/cancel')) return json({ detail: 'A payment was just recorded.' }, 409);
      return json(url.includes('/api/admin/vendors/v-1') ? unpaid : [VENDOR_SUMMARY]);
    });
    render(<VendorsSection getToken={async () => 'tok'} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Open vendor' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel bill' }));
    const dialog = await screen.findByRole('dialog', { name: 'Cancel unpaid bill?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel bill' }));
    expect(await within(dialog).findByRole('alert')).toBeInTheDocument();
    expect(screen.getAllByRole('alert')).toHaveLength(1);
  });
});
