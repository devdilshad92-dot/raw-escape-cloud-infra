import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { HelmetProvider } from 'react-helmet-async';
import { MemoryRouter } from 'react-router-dom';
import { vi } from 'vitest';
import { QuotationPage } from '../src/pages/QuotationPage';
import type { QuotationDocOption, QuotationLinkResponse } from '../src/types/quotationLink';

const TOKEN = 'token-token-token-token-token';

const option = (key: string, name: string, totalInr: number): QuotationDocOption => ({
  key,
  name,
  description: '',
  recommended: key === 'B',
  items: [{ label: 'Trek', quantity: 2, unitAmountInr: totalInr / 2, amountInr: totalInr }],
  subtotalInr: totalInr,
  discountInr: 0,
  totalInr,
  schedule: [{ label: 'Advance', percent: 100, amountInr: totalInr, dueDate: null }],
});

const VIEW: QuotationLinkResponse = {
  state: 'OPEN',
  document: {
    reference: 'QT-ABCD1234',
    revision: 2,
    customerName: 'Kavya Nair',
    issuedOn: '2026-12-20',
    validUntil: '2099-01-05',
    tripTitle: 'Hampta Pass',
    tripLocation: 'Manali',
    tripDuration: '5 days',
    tripSummary: '',
    coverImageUrl: null,
    startDate: null,
    endDate: null,
    seatCount: 2,
    options: [option('A', 'Classic', 20000), option('B', 'Comfort', 30000)],
    note: '',
    itinerary: [{ day: 1, title: 'Drive to Jobra', description: '' }],
    stays: [],
    similarPropertyNote: '',
    inclusions: ['Meals'],
    exclusions: [],
    pickupPoints: [],
    terms: [],
    cancellation: null,
    company: { name: 'Raw Escape', email: null, phones: [], whatsappUrl: null },
  },
  acceptedOptionKey: null,
  acceptedAt: null,
  changeRequestedAt: null,
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

function renderPage(
  respond: (action: string, body: Record<string, unknown>) => Response,
  hash = `#${TOKEN}`,
) {
  window.location.hash = hash;
  const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const call = { url: String(input), body: JSON.parse(String(init?.body)) };
    calls.push(call);
    return respond(call.url.split('/').pop() ?? '', call.body);
  });
  render(
    <HelmetProvider>
      <MemoryRouter>
        <QuotationPage />
      </MemoryRouter>
    </HelmetProvider>,
  );
  return calls;
}

describe('QuotationPage', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    window.location.hash = '';
  });

  it('accepts the chosen package only after a name and agreement', async () => {
    const calls = renderPage((action) =>
      json(action === 'open' ? VIEW : { ...VIEW, state: 'ACCEPTED', acceptedOptionKey: 'A' }),
    );
    expect(await screen.findByRole('heading', { name: 'Hampta Pass' })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /Comfort/ })).toBeChecked();
    fireEvent.click(screen.getByRole('radio', { name: /Classic/ }));
    const accept = screen.getByRole('button', { name: 'Accept quotation' });
    expect(accept).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Your full name'), { target: { value: 'Kavya Nair' } });
    expect(accept).toBeDisabled();
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(accept);
    expect(await screen.findByText(/Quotation accepted/)).toBeInTheDocument();
    expect(calls[1].body).toEqual({
      token: TOKEN,
      revision: 2,
      optionKey: 'A',
      name: 'Kavya Nair',
      agreed: true,
    });
    expect(calls.every((call) => !call.url.includes(TOKEN))).toBe(true);
    expect(screen.queryByRole('button', { name: 'Accept quotation' })).not.toBeInTheDocument();
  });

  it('sends a change request and confirms it', async () => {
    const calls = renderPage((action) =>
      json(action === 'open' ? VIEW : { ...VIEW, changeRequestedAt: '2026-12-20T10:00:00Z' }),
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Request changes' }));
    fireEvent.change(screen.getByLabelText('What would you like changed?'), {
      target: { value: 'Add a rest day' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send request' }));
    expect(await screen.findByText(/Your request was sent/)).toBeInTheDocument();
    expect(calls[1].body).toEqual({ token: TOKEN, revision: 2, message: 'Add a rest day' });
  });

  it('offers a reload when the quotation changed while it was open', async () => {
    renderPage((action) =>
      action === 'open'
        ? json(VIEW)
        : json(
            { error: { code: 'conflict', message: 'This quotation has been updated.' } },
            409,
          ),
    );
    fireEvent.change(await screen.findByLabelText('Your full name'), { target: { value: 'Kavya' } });
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: 'Accept quotation' }));
    expect(await screen.findByRole('button', { name: 'Reload quotation' })).toBeInTheDocument();
  });

  it.each([
    ['EXPIRED', /passed its valid-until date/],
    ['UPDATING', /preparing an updated version/],
    ['DECLINED', /quotation is closed/],
  ] as const)('shows %s without reply buttons', async (state, text) => {
    renderPage(() => json({ ...VIEW, state }));
    expect(await screen.findByText(text)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Accept quotation' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Request changes' })).not.toBeInTheDocument();
  });

  it('explains a dead link and a missing one, and retries after a failure', async () => {
    let status = 500;
    renderPage(() => (status === 200 ? json(VIEW) : json({}, status)));
    const retry = await screen.findByRole('button', { name: 'Retry' });
    status = 404;
    fireEvent.click(retry);
    expect(await screen.findByText(/expired or was replaced/)).toBeInTheDocument();
  });

  it('does not call the server without a token', async () => {
    const calls = renderPage(() => json(VIEW), '');
    await waitFor(() => expect(screen.getByRole('alert')).toBeInTheDocument());
    expect(calls).toHaveLength(0);
  });
});
