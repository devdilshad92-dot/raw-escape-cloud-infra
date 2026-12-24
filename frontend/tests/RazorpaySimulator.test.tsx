import { fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { openRazorpayCheckout, type RazorpayCheckoutOptions } from '../src/services/razorpayCheckout';

function options(overrides: Partial<RazorpayCheckoutOptions> = {}): RazorpayCheckoutOptions {
  return {
    key: 'rzp_sim_local',
    amount: 300000,
    currency: 'INR',
    name: 'Raw Escape',
    description: 'Test booking',
    order_id: 'order_sim_abc',
    handler: vi.fn(),
    modal: { ondismiss: vi.fn() },
    ...overrides,
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

describe('local payment simulator', () => {
  it('opens without loading the Razorpay script and pays through the simulator', async () => {
    const callback = { razorpay_order_id: 'order_sim_abc', razorpay_payment_id: 'pay_sim_1', razorpay_signature: 'sig' };
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ callback, webhookResults: ['processed'] }) });
    vi.stubGlobal('fetch', fetchMock);
    const opts = options();

    expect(await openRazorpayCheckout(opts)).toBe(true);
    expect(document.querySelector('script[src*="checkout.razorpay.com"]')).toBeNull();
    expect(screen.getByRole('dialog', { name: 'Test payment (simulator)' })).toBeInTheDocument();
    expect(screen.getByText(/₹3,000/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Pay successfully' })).toHaveFocus();

    fireEvent.click(screen.getByRole('button', { name: 'Pay successfully' }));
    await waitFor(() => expect(opts.handler).toHaveBeenCalledWith(callback));
    expect(fetchMock.mock.calls[0][0]).toContain('/api/dev/payment-simulator/order_sim_abc');
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ outcome: 'captured' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('reports a simulated decline to the failure callback', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({ callback: null, webhookResults: ['processed'] }) }));
    const onFailure = vi.fn();
    await openRazorpayCheckout(options(), onFailure);
    fireEvent.click(screen.getByRole('button', { name: 'Decline payment' }));
    await waitFor(() => expect(onFailure).toHaveBeenCalledWith({ error: { description: 'Simulated decline', reason: 'payment_failed' } }));
  });

  it('cancels with the button or Escape and shows simulator errors', async () => {
    const opts = options();
    await openRazorpayCheckout(opts);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(opts.modal?.ondismiss).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).toBeNull();

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, json: async () => ({}) }));
    const second = options();
    await openRazorpayCheckout(second);
    fireEvent.click(screen.getByRole('button', { name: 'Pay successfully' }));
    expect(await screen.findByRole('status')).toHaveTextContent('The payment simulator is not available.');
    expect(second.handler).not.toHaveBeenCalled();
  });
});
