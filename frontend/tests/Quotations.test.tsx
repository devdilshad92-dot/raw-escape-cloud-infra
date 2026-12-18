import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { vi } from 'vitest';
import { AdminQuotationsSection } from '../src/components/admin/quotations/AdminQuotationsSection';
import type { AdminBatch, AdminTrip } from '../src/types/admin';
import type { QuotationResponse } from '../src/types/customers';

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

const TRIPS = [
  { id: 'trip-1', slug: 'netravathi', title: 'Netravathi Peak Trek', basePriceInr: 2599 },
] as unknown as AdminTrip[];

const BATCHES = [
  {
    id: 'batch-1',
    tripId: 'trip-1',
    batchCode: 'NET-2099-01',
    startDate: '2099-01-10',
    endDate: '2099-01-11',
    priceInr: 2799,
    status: 'OPEN',
  },
] as unknown as AdminBatch[];

const DRAFT_QUOTE: QuotationResponse = {
  id: 'q-1',
  reference: 'QT-ABCD1234',
  leadId: 'lead-1',
  customerId: 'cust-1',
  customerName: 'Kavya Nair',
  customerPhone: '+919845012345',
  tripId: 'trip-1',
  tripTitle: 'Netravathi Peak Trek',
  batchId: 'batch-1',
  batchCode: 'NET-2099-01',
  batchStartDate: '2099-01-10',
  batchEndDate: '2099-01-11',
  seatCount: 2,
  items: [{ label: 'Netravathi Peak Trek', quantity: 2, unitAmountInr: 2799 }],
  discountInr: 200,
  totalInr: 5398,
  validUntil: '2099-01-05',
  status: 'DRAFT',
  expired: false,
  note: null,
  sentAt: null,
  createdByAdminId: 'adm-1',
  createdAt: '2026-12-01T10:00:00Z',
  updatedAt: '2026-12-01T10:00:00Z',
};

describe('AdminQuotationsSection & QuotationEditor', () => {
  afterEach(() => vi.restoreAllMocks());

  it('creates a quotation with live estimate total and non-binding seat notice', async () => {
    const posted: Record<string, unknown>[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/api/admin/quotations') && init?.method === 'POST') {
        posted.push(JSON.parse(String(init.body)));
        return json(DRAFT_QUOTE, 201);
      }
      if (url.includes('/api/admin/quotations')) return json([]);
      return json([]);
    });

    render(
      <AdminQuotationsSection
        trips={TRIPS}
        batches={BATCHES}
        getToken={async () => 'tok'}
      />,
    );

    expect((await screen.findAllByText(/A quote does not hold seats/i)).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: 'New quotation' }));

    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    expect(screen.getByText(/Estimate until saved/i)).toBeInTheDocument();
    expect(screen.getByText(/This quotation does not hold seats/i)).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Customer name'), { target: { value: 'Kavya Nair' } });
    fireEvent.change(screen.getByLabelText('Discount (₹)'), { target: { value: '299' } });
    expect(screen.getByTestId('quotation-estimate-total')).toHaveTextContent('₹2,500');

    fireEvent.click(screen.getByRole('button', { name: 'Save quotation' }));
    await waitFor(() => expect(posted).toHaveLength(1));
    expect(posted[0]).toMatchObject({
      customerName: 'Kavya Nair',
      tripId: 'trip-1',
      batchId: 'batch-1',
      discountInr: 299,
    });
  });

  it('opens WhatsApp without noopener, clears opener, and prompts to mark as sent', async () => {
    const fakePopup = { opener: window } as unknown as Window;
    const openSpy = vi.spyOn(window, 'open').mockReturnValue(fakePopup);
    const statuses: string[] = [];

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/api/admin/quotations/q-1/status') && init?.method === 'POST') {
        const body = JSON.parse(String(init.body)) as { status: string };
        statuses.push(body.status);
        return json({ ...DRAFT_QUOTE, status: body.status });
      }
      if (url.includes('/api/admin/quotations')) return json([DRAFT_QUOTE]);
      return json([]);
    });

    const onOpenInDesk = vi.fn();
    render(
      <AdminQuotationsSection
        trips={TRIPS}
        batches={BATCHES}
        getToken={async () => 'tok'}
        onOpenInDesk={onOpenInDesk}
      />,
    );

    await screen.findByText('QT-ABCD1234');
    fireEvent.click(screen.getByRole('button', { name: 'Send on WhatsApp' }));

    expect(openSpy).toHaveBeenCalledTimes(1);
    const [href, target, features] = openSpy.mock.calls[0];
    expect(String(href)).toContain('https://wa.me/919845012345');
    expect(target).toBe('_blank');
    expect(features).toBeUndefined();
    expect(fakePopup.opener).toBeNull();

    expect(await screen.findByText('Mark QT-ABCD1234 as sent?')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Yes, mark sent' }));

    await waitFor(() => expect(statuses).toEqual(['SENT']));
    fireEvent.click(await screen.findByRole('button', { name: 'Open in desk' }));
    expect(onOpenInDesk).toHaveBeenCalledWith(expect.objectContaining({ id: 'q-1', status: 'SENT' }));
  });
});
