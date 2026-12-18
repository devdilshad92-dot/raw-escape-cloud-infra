import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { vi } from 'vitest';
import { CustomerProfileDrawer } from '../src/components/admin/customers/CustomerProfileDrawer';
import { CustomerMergeDialog } from '../src/components/admin/customers/CustomerMergeDialog';
import type { CustomerDetailResponse, CustomerMergeCandidate } from '../src/types/customers';

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

const SURVIVOR: CustomerDetailResponse = {
  id: 'cust-keep',
  phone: '+919845011111',
  fullName: 'Ananya Nair',
  email: 'ananya@example.com',
  tags: ['VIP'],
  notes: null,
  marketingConsent: true,
  marketingConsentAt: null,
  marketingConsentSource: null,
  mergedIntoId: null,
  createdAt: '2026-01-10T09:00:00Z',
  updatedAt: '2026-02-10T09:00:00Z',
  lifetimeCapturedPaise: 500000,
  lifetimeRefundedPaise: 0,
  lifetimeNetPaise: 500000,
  lifetimeNetInr: 5000,
  bookings: [],
  leads: [],
  quotations: [],
};

const DUPLICATE: CustomerMergeCandidate = {
  id: 'cust-dup',
  phone: '+919845022222',
  fullName: 'Ananya R Nair',
  email: 'ananya@example.com',
  matchReason: 'Same email address',
  createdAt: '2026-03-01T09:00:00Z',
};

describe('CustomerMergeDialog', () => {
  afterEach(() => vi.restoreAllMocks());

  it('requires reason and typed MERGE confirmation before submitting', async () => {
    const sent: Record<string, unknown>[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      if (String(input).endsWith('/api/admin/customers/cust-keep/merge') && init?.method === 'POST') {
        sent.push(JSON.parse(String(init.body)));
        return json({
          survivorId: 'cust-keep',
          duplicateId: 'cust-dup',
          bookingsMoved: 1,
          leadsMoved: 2,
          quotationsMoved: 0,
          marketingConsent: false,
          tags: ['VIP'],
        });
      }
      return json({});
    });

    const onMerged = vi.fn();
    render(
      <CustomerMergeDialog
        survivor={SURVIVOR}
        duplicate={DUPLICATE}
        getToken={async () => 'tok'}
        onClose={() => {}}
        onMerged={onMerged}
      />,
    );

    expect(screen.getByTestId('merge-survivor-card')).toHaveTextContent('Stays (kept)');
    expect(screen.getByTestId('merge-duplicate-card')).toHaveTextContent('Same email address');

    const submit = screen.getByRole('button', { name: /Merge into Ananya Nair/i });
    expect(submit).toBeDisabled();

    fireEvent.change(screen.getByLabelText('Reason for merging'), {
      target: { value: 'Same traveller used second SIM' },
    });
    expect(submit).toBeDisabled();

    fireEvent.change(screen.getByLabelText(/Type MERGE to confirm/i), {
      target: { value: 'merge' },
    });
    expect(submit).toBeEnabled();

    fireEvent.click(submit);
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toEqual({
      duplicateId: 'cust-dup',
      reason: 'Same traveller used second SIM',
    });
    await waitFor(() => expect(onMerged).toHaveBeenCalledTimes(1));
  });

  it('closes only the merge dialog on Escape or backdrop click, not the profile behind it', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) =>
      json(String(input).endsWith('/merge-candidates') ? [DUPLICATE] : SURVIVOR),
    );
    const onClose = vi.fn();
    render(
      <CustomerProfileDrawer customerId="cust-keep" getToken={async () => 'tok'} onClose={onClose} />,
    );
    const openMerge = async () => {
      fireEvent.click(await screen.findByRole('button', { name: /Review & merge/ }));
      return screen.findByRole('dialog', { name: 'Merge customer profiles' });
    };

    await openMerge();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Merge customer profiles' })).toBeNull();
    expect(onClose).not.toHaveBeenCalled();

    const dialog = await openMerge();
    fireEvent.click(dialog.parentElement as HTMLElement);
    expect(screen.queryByRole('dialog', { name: 'Merge customer profiles' })).toBeNull();
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
