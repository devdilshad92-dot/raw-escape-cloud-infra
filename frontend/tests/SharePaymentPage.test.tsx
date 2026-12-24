import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { HelmetProvider } from 'react-helmet-async';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SharePaymentPage } from '../src/pages/SharePaymentPage';
import * as razorpay from '../src/services/razorpayCheckout';
import * as shareApi from '../src/services/sharePaymentsApi';

vi.mock('../src/services/sharePaymentsApi', () => ({
  resolveShareLink: vi.fn(),
  createShareOrder: vi.fn(),
  verifySharePayment: vi.fn(),
}));

vi.mock('../src/services/razorpayCheckout', () => ({
  openRazorpayCheckout: vi.fn(),
}));

const mockedResolve = vi.mocked(shareApi.resolveShareLink);
const mockedCreateOrder = vi.mocked(shareApi.createShareOrder);
const mockedVerify = vi.mocked(shareApi.verifySharePayment);
const mockedCheckout = vi.mocked(razorpay.openRazorpayCheckout);

const SHARE_DUE: shareApi.SharePaymentPublic = {
  tripTitle: 'Netravathi Peak',
  batchCode: 'NP-2027',
  startDate: '2027-01-10',
  endDate: '2027-01-12',
  label: 'Anu',
  amountInr: 2000,
  paidInr: 0,
  dueInr: 2000,
  linkExpiresAt: '2027-01-05T10:00:00Z',
  hasPendingPayment: false,
};

function renderPage() {
  return render(
    <HelmetProvider>
      <MemoryRouter initialEntries={['/pay']}>
        <SharePaymentPage />
      </MemoryRouter>
    </HelmetProvider>,
  );
}

describe('SharePaymentPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.history.replaceState(null, '', '/pay#t=tok_secret_123456789012345');
  });

  it('strips the token hash from the URL and renders the due summary', async () => {
    mockedResolve.mockResolvedValueOnce(SHARE_DUE);
    renderPage();

    expect(await screen.findByText('Netravathi Peak')).toBeInTheDocument();
    expect(window.location.hash).toBe('');
    expect(mockedResolve).toHaveBeenCalledWith(
      'tok_secret_123456789012345',
      expect.any(AbortSignal),
    );
    expect(screen.getByText('For Anu')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Pay ₹2,000' })).toBeEnabled();
  });

  it('calls verify after checkout callback and renders paid state from server response', async () => {
    mockedResolve.mockResolvedValueOnce(SHARE_DUE);
    mockedCreateOrder.mockResolvedValueOnce({
      paymentId: 'pay-1',
      bookingReference: '',
      provider: 'razorpay',
      orderId: 'order_123',
      amountPaise: 200000,
      currency: 'INR',
      keyId: 'rzp_test_1',
    });
    mockedCheckout.mockImplementationOnce(async (options) => {
      await options.handler({
        razorpay_order_id: 'order_123',
        razorpay_payment_id: 'pay_456',
        razorpay_signature: 'sig_789',
      });
      return true;
    });
    mockedVerify.mockResolvedValueOnce({
      ...SHARE_DUE,
      paidInr: 2000,
      dueInr: 0,
    });

    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Pay ₹2,000' }));

    await waitFor(() => {
      expect(mockedVerify).toHaveBeenCalledWith('tok_secret_123456789012345', {
        razorpayOrderId: 'order_123',
        razorpayPaymentId: 'pay_456',
        razorpaySignature: 'sig_789',
      });
    });
    expect(await screen.findByText('Nothing is due. Thank you!')).toBeInTheDocument();
  });

  it('re-resolves from server when verify fails and does not show success', async () => {
    mockedResolve.mockResolvedValueOnce(SHARE_DUE).mockResolvedValueOnce(SHARE_DUE);
    mockedCreateOrder.mockResolvedValueOnce({
      paymentId: 'pay-1',
      bookingReference: '',
      provider: 'razorpay',
      orderId: 'order_123',
      amountPaise: 200000,
      currency: 'INR',
      keyId: 'rzp_test_1',
    });
    mockedCheckout.mockImplementationOnce(async (options) => {
      await options.handler({
        razorpay_order_id: 'order_123',
        razorpay_payment_id: 'pay_456',
        razorpay_signature: 'sig_bad',
      });
      return true;
    });
    mockedVerify.mockRejectedValueOnce(new Error('Payment is not captured yet by Razorpay.'));

    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Pay ₹2,000' }));

    expect(
      await screen.findByText('Payment is not captured yet by Razorpay.'),
    ).toBeInTheDocument();
    expect(screen.queryByText('Nothing is due. Thank you!')).not.toBeInTheDocument();
    await waitFor(() => expect(mockedResolve).toHaveBeenCalledTimes(2));
  });

  it('shows pending message and disables pay button when payment is awaiting capture', async () => {
    mockedResolve.mockResolvedValueOnce({ ...SHARE_DUE, hasPendingPayment: true });
    renderPage();

    expect(
      await screen.findByText(
        'We are waiting for the bank to confirm your payment. Do not pay again.',
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Pay ₹2,000' })).toBeDisabled();
  });

  it('shows the server message for an invalid link', async () => {
    mockedResolve.mockRejectedValueOnce(
      new Error('This payment link is no longer valid. Ask the organiser for a new one.'),
    );
    renderPage();

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(
      'This payment link is no longer valid. Ask the organiser for a new one.',
    );
  });
});
