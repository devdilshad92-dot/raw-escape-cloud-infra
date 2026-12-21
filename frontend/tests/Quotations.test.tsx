import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, vi } from 'vitest';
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
  complimentarySeats: 0,
  bookingId: null,
  bookingReference: null,
  items: [{ label: 'Netravathi Peak Trek', quantity: 2, unitAmountInr: 2799 }],
  discountInr: 200,
  totalInr: 5398,
  validUntil: '2099-01-05',
  status: 'DRAFT',
  expired: false,
  note: null,
  design: 'SIMPLE',
  options: [],
  paymentSchedule: [],
  revision: 1,
  acceptedOptionKey: null,
  acceptedAt: null,
  shareExpiresAt: null,
  activity: {
    openCount: 0,
    lastOpenedAt: null,
    downloadCount: 0,
    changeRequest: null,
    changeRequestedAt: null,
  },
  versions: [],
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
    expect(screen.queryByRole('button', { name: 'Book this quote' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Open in desk' })).not.toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: 'Mark accepted' }));
    await waitFor(() => expect(statuses).toEqual(['SENT', 'ACCEPTED']));
    fireEvent.click(await screen.findByRole('button', { name: 'Book this quote' }));
    expect(onOpenInDesk).toHaveBeenCalledWith(expect.objectContaining({ id: 'q-1', status: 'ACCEPTED' }));
  });

  const SENT_QUOTE: QuotationResponse = {
    ...DRAFT_QUOTE,
    status: 'SENT',
    options: ['Classic', 'Comfort'].map((name, index) => ({
      key: 'AB'[index],
      name,
      description: '',
      recommended: index === 1,
      items: DRAFT_QUOTE.items,
      discountInr: 0,
      totalInr: 5598 + index * 1000,
    })),
    versions: [
      {
        revision: 1,
        issuedAt: '2026-12-02T10:00:00Z',
        totalInr: 6598,
        validUntil: '2099-01-05',
        pdfSizeBytes: 1000,
      },
    ],
  };

  function renderWith(
    rows: QuotationResponse[],
    handler: (url: string, body: Record<string, unknown> | null) => Response | undefined,
  ) {
    const calls: string[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (init?.method && init.method !== 'GET') {
        calls.push(`${init.method} ${url.replace(/^.*\/quotations/, '')}`);
        const response = handler(url, init.body ? JSON.parse(String(init.body)) : null);
        if (response) return response;
      }
      return json(url.includes('/api/admin/quotations') ? rows : []);
    });
    render(<AdminQuotationsSection trips={TRIPS} batches={BATCHES} getToken={async () => 'tok'} />);
    return calls;
  }

  it('sends package options and a payment schedule without separate items', async () => {
    let posted: Record<string, unknown> | null = null;
    renderWith([], (_url, body) => {
      posted = body;
      return json(DRAFT_QUOTE, 201);
    });
    await screen.findByText(/No quotations match/);
    fireEvent.click(screen.getByRole('button', { name: 'New quotation' }));
    fireEvent.change(screen.getByLabelText('Customer name'), { target: { value: 'Kavya' } });
    fireEvent.click(screen.getByRole('button', { name: 'Offer a choice of packages' }));
    fireEvent.change(screen.getByLabelText('Package 1 name'), { target: { value: 'Classic' } });
    fireEvent.change(screen.getByLabelText('Package 2 name'), { target: { value: 'classic' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save quotation' }));
    expect(await screen.findByText('Each package needs its own name.')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Package 2 name'), { target: { value: 'Comfort' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add payment' }));
    fireEvent.change(screen.getByLabelText('Payment 1'), { target: { value: 'Advance' } });
    fireEvent.change(screen.getByLabelText('Percent'), { target: { value: '40' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save quotation' }));
    expect(await screen.findByText(/must add up to 100%/)).toBeInTheDocument();
    expect(posted).toBeNull();

    fireEvent.change(screen.getByLabelText('Percent'), { target: { value: '100' } });
    fireEvent.change(screen.getByLabelText('PDF design'), {
      target: { value: 'signature_editorial' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save quotation' }));
    await waitFor(() => expect(posted).not.toBeNull());
    expect(posted).toMatchObject({
      items: [],
      design: 'signature_editorial',
      options: [
        { name: 'Classic', recommended: true },
        { name: 'Comfort', recommended: false },
      ],
      paymentSchedule: [{ label: 'Advance', percent: 100, dueDate: null }],
    });
  });

  it('sends a draft, shows its private link once and puts it in the WhatsApp message', async () => {
    const openSpy = vi.spyOn(window, 'open').mockReturnValue({} as Window);
    const calls = renderWith([DRAFT_QUOTE], (url) =>
      url.endsWith('/status')
        ? json({ ...SENT_QUOTE, options: [] })
        : json({ path: '/quotation#secret-token', expiresAt: '2099-01-01T00:00:00Z' }),
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Send with private link' }));
    const field = await screen.findByLabelText(/Private link for QT-ABCD1234/);
    expect((field as HTMLInputElement).value).toMatch(/\/quotation#secret-token$/);
    expect(calls).toEqual(['POST /q-1/status', 'POST /q-1/share']);
    fireEvent.click(screen.getByRole('button', { name: 'Send link on WhatsApp' }));
    expect(decodeURIComponent(String(openSpy.mock.calls[0][0]))).toContain('/quotation#secret-token');
  });

  it('keeps the customer link when a revision is sent', async () => {
    const shared = { ...SENT_QUOTE, shareExpiresAt: '2099-01-01T00:00:00Z', revision: 2 };
    const calls = renderWith([{ ...shared, status: 'DRAFT' }], () => json(shared));
    fireEvent.click(await screen.findByRole('button', { name: 'Send this revision' }));
    expect(await screen.findByText(/link now shows this revision/)).toBeInTheDocument();
    expect(calls).toEqual(['POST /q-1/status']);
  });

  it('asks which package was accepted', async () => {
    let body: Record<string, unknown> | null = null;
    renderWith([SENT_QUOTE], (_url, sent) => {
      body = sent;
      return json({ ...SENT_QUOTE, status: 'ACCEPTED', acceptedOptionKey: 'A' });
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Mark accepted' }));
    expect(screen.getByRole('button', { name: 'Confirm accepted' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Package the customer accepted'), {
      target: { value: 'A' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm accepted' }));
    await waitFor(() => expect(body).toEqual({ status: 'ACCEPTED', optionKey: 'A' }));
    expect(await screen.findByText(/· accepted/)).toBeInTheDocument();
  });

  it('shows customer activity, change requests and quotes without a kept copy', async () => {
    renderWith(
      [
        {
          ...SENT_QUOTE,
          activity: {
            openCount: 2,
            lastOpenedAt: '2026-12-03T10:00:00Z',
            downloadCount: 1,
            changeRequest: 'Please add a rest day.',
            changeRequestedAt: '2026-12-03T10:05:00Z',
          },
        },
        { ...SENT_QUOTE, id: 'q-2', reference: 'QT-OLD', versions: [] },
      ],
      () => undefined,
    );
    expect(await screen.findByText('Please add a rest day.')).toBeInTheDocument();
    expect(screen.getByText(/Opened 2 times/)).toBeInTheDocument();
    expect(screen.getByText(/Sent before copies were kept/)).toBeInTheDocument();
  });
});

describe('complimentary seats in the quotation editor', () => {
  it('keeps the per-traveller line in step with complimentary seats', async () => {
    const { QuotationEditor } = await import('../src/components/admin/quotations/QuotationEditor');
    const quote: QuotationResponse = {
      ...DRAFT_QUOTE,
      seatCount: 220,
      items: [{ label: 'Trek package', quantity: 220, unitAmountInr: 3000 }],
      totalInr: 660000,
    };
    render(
      <QuotationEditor
        trips={TRIPS as unknown as AdminTrip[]}
        batches={BATCHES as unknown as AdminBatch[]}
        getToken={async () => 'token'}
        initialQuotation={quote}
        onClose={() => {}}
        onSaved={() => {}}
      />,
    );
    const comp = screen.getByLabelText(/Complimentary seats/i);
    const qty = () => (screen.getAllByLabelText(/^Qty/i)[0] as HTMLInputElement).value;
    expect(qty()).toBe('220');
    fireEvent.change(comp, { target: { value: '10' } });
    expect(qty()).toBe('210');
    fireEvent.change(comp, { target: { value: '12' } });
    expect(qty()).toBe('208');
  });
});
