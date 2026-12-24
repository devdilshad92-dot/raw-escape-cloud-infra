import { render, screen, within } from '@testing-library/react';
import { vi } from 'vitest';
import { CustomerProfileDrawer } from '../src/components/admin/customers/CustomerProfileDrawer';
import type { CustomerDetailResponse } from '../src/types/customers';

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

const BASE = { templateName: null, campaignName: null, sentBy: null, createdAt: '2026-12-24T10:00:00Z' };
const DETAIL: CustomerDetailResponse = {
  id: 'cust-1',
  phone: '+919845011111',
  fullName: 'Ananya Nair',
  email: null,
  tags: [],
  notes: null,
  marketingConsent: true,
  marketingConsentAt: null,
  marketingConsentSource: null,
  mergedIntoId: null,
  createdAt: '2026-01-10T09:00:00Z',
  updatedAt: '2026-02-10T09:00:00Z',
  lifetimeCapturedPaise: 0,
  lifetimeRefundedPaise: 0,
  lifetimeNetPaise: 0,
  lifetimeNetInr: 0,
  bookings: [],
  leads: [],
  quotations: [],
  messages: [
    { ...BASE, id: 'm1', channel: 'WHATSAPP_API', status: 'SENT', deliveryStatus: 'READ' },
    { ...BASE, id: 'm2', channel: 'WHATSAPP_API', status: 'SENT', deliveryStatus: 'FAILED' },
    { ...BASE, id: 'm3', channel: 'WHATSAPP_API', status: 'SENT', deliveryStatus: 'SENT' },
    { ...BASE, id: 'm4', channel: 'WHATSAPP_MANUAL', status: 'OPENED', purpose: 'ABANDONED_CHECKOUT' },
  ],
};

describe('Customer message delivery', () => {
  afterEach(() => vi.restoreAllMocks());

  it('shows delivery only from Meta updates and names follow-ups', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) =>
      json(String(input).endsWith('/merge-candidates') ? [] : DETAIL),
    );
    render(<CustomerProfileDrawer customerId="cust-1" getToken={async () => 'tok'} onClose={() => {}} />);

    const heading = await screen.findByText('Recent messages');
    const rows = within(heading.closest('section') as HTMLElement).getAllByRole('listitem');
    expect(rows.map((r) => r.textContent)).toEqual([
      expect.stringMatching(/Automatic message.*Read$/),
      expect.stringMatching(/Automatic message.*Not delivered$/),
      // Accepted by Meta but no delivery update yet: never shown as delivered.
      expect.stringMatching(/Automatic message.*Sent$/),
      expect.stringMatching(/Checkout follow-up.*WhatsApp opened$/),
    ]);
  });
});
