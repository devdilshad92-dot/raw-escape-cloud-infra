import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ReservationPaymentButton } from '../src/components/booking/ReservationPaymentButton';
import * as bookingApi from '../src/services/bookingApi';
import * as razorpay from '../src/services/razorpayCheckout';
import type { BookingReservation } from '../src/types/booking';

vi.mock('../src/services/bookingApi', () => ({
  createPaymentOrder: vi.fn(),
  fetchBookingByReference: vi.fn(),
  verifyRazorpayPayment: vi.fn(),
}));
vi.mock('../src/services/razorpayCheckout', () => ({ openRazorpayCheckout: vi.fn() }));

const booking = {
  publicReference: 'RE-WAIT000001',
  seatCount: 1,
  leadName: 'Meera',
  leadEmail: 'meera@example.test',
  leadPhone: '+919845400002',
  status: 'RESERVED',
} as unknown as BookingReservation;

describe('ReservationPaymentButton', () => {
  beforeEach(() => vi.clearAllMocks());

  it('pays for the existing reservation and shows the confirmed booking only after verification', async () => {
    vi.mocked(bookingApi.createPaymentOrder).mockResolvedValue({
      keyId: 'rzp_sim_x',
      amountPaise: 300000,
      currency: 'INR',
      orderId: 'order_1',
    } as never);
    vi.mocked(bookingApi.verifyRazorpayPayment).mockResolvedValue({
      bookingStatus: 'CONFIRMED',
      paymentStatus: 'captured',
    } as never);
    const confirmed = { ...booking, status: 'CONFIRMED' } as BookingReservation;
    vi.mocked(bookingApi.fetchBookingByReference).mockResolvedValue(confirmed);
    vi.mocked(razorpay.openRazorpayCheckout).mockImplementation(async (options) => {
      await options.handler({
        razorpay_order_id: 'order_1',
        razorpay_payment_id: 'pay_1',
        razorpay_signature: 'sig',
      });
      return true;
    });
    const onUpdated = vi.fn();
    render(
      <ReservationPaymentButton booking={booking} auth={{ token: 'tok' }} onUpdated={onUpdated} />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Complete payment' }));

    await waitFor(() => expect(onUpdated).toHaveBeenCalledWith(confirmed));
    expect(bookingApi.createPaymentOrder).toHaveBeenCalledWith('RE-WAIT000001', { token: 'tok' });
    expect(bookingApi.verifyRazorpayPayment).toHaveBeenCalledWith(
      expect.objectContaining({ bookingReference: 'RE-WAIT000001', razorpayPaymentId: 'pay_1' }),
      { token: 'tok' },
    );
  });

  it('does not report success when the server has not confirmed the payment', async () => {
    vi.mocked(bookingApi.createPaymentOrder).mockResolvedValue({
      keyId: 'rzp_sim_x',
      amountPaise: 300000,
      currency: 'INR',
      orderId: 'order_2',
    } as never);
    vi.mocked(bookingApi.fetchBookingByReference).mockResolvedValue({
      ...booking,
      status: 'PAYMENT_PENDING',
    } as BookingReservation);
    vi.mocked(bookingApi.verifyRazorpayPayment).mockResolvedValue({
      bookingStatus: 'PAYMENT_PENDING',
      paymentStatus: 'authorized',
    } as never);
    vi.mocked(razorpay.openRazorpayCheckout).mockImplementation(async (options) => {
      await options.handler({
        razorpay_order_id: 'order_2',
        razorpay_payment_id: 'pay_2',
        razorpay_signature: 'sig',
      });
      return true;
    });
    const onUpdated = vi.fn();
    render(<ReservationPaymentButton booking={booking} auth={{ token: 't' }} onUpdated={onUpdated} />);
    fireEvent.click(screen.getByRole('button', { name: 'Complete payment' }));
    expect(await screen.findByText(/Do not pay again/)).toBeInTheDocument();
    expect(onUpdated).not.toHaveBeenCalledWith(expect.objectContaining({ status: 'CONFIRMED' }));
    expect(screen.getByRole('button', { name: 'Complete payment' })).toBeDisabled();
  });

  it('reloads the booking after a verification error so a held payment is not paid twice', async () => {
    vi.mocked(bookingApi.createPaymentOrder).mockResolvedValue({
      keyId: 'rzp_sim_x',
      amountPaise: 300000,
      currency: 'INR',
      orderId: 'order_3',
    } as never);
    vi.mocked(bookingApi.verifyRazorpayPayment).mockRejectedValue(new Error('Network down'));
    const pending = { ...booking, status: 'PAYMENT_PENDING' } as BookingReservation;
    vi.mocked(bookingApi.fetchBookingByReference).mockResolvedValue(pending);
    vi.mocked(razorpay.openRazorpayCheckout).mockImplementation(async (options) => {
      await options.handler({
        razorpay_order_id: 'order_3',
        razorpay_payment_id: 'pay_3',
        razorpay_signature: 'sig',
      });
      return true;
    });
    const onUpdated = vi.fn();
    render(<ReservationPaymentButton booking={booking} auth={{ token: 't' }} onUpdated={onUpdated} />);
    fireEvent.click(screen.getByRole('button', { name: 'Complete payment' }));
    await waitFor(() => expect(onUpdated).toHaveBeenCalledWith(pending));
  });

  it('reloads the booking when the payment window is closed', async () => {
    vi.mocked(bookingApi.createPaymentOrder).mockResolvedValue({
      keyId: 'rzp_sim_x',
      amountPaise: 300000,
      currency: 'INR',
      orderId: 'order_4',
    } as never);
    vi.mocked(bookingApi.fetchBookingByReference).mockResolvedValue(booking);
    vi.mocked(razorpay.openRazorpayCheckout).mockImplementation(async (options) => {
      options.modal?.ondismiss?.();
      return true;
    });
    const onUpdated = vi.fn();
    render(<ReservationPaymentButton booking={booking} auth={{ token: 't' }} onUpdated={onUpdated} />);
    fireEvent.click(screen.getByRole('button', { name: 'Complete payment' }));
    await waitFor(() => expect(bookingApi.fetchBookingByReference).toHaveBeenCalled());
    expect(onUpdated).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Complete payment' })).toBeEnabled();
  });
});
