import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MotionConfig } from 'framer-motion';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { vi } from 'vitest';
import { rememberHold } from '../src/utils/checkoutHold';
import { CheckoutPage } from '../src/pages/CheckoutPage';
import type { BookingReservation, PaymentOrder, PaymentVerifyResult } from '../src/types/booking';
import type { SiteSettings, TripBatchCardData, TripDetail } from '../src/types/landing';
import { fillEmergencyContact } from './emergencyContact';

const MOCK_SETTINGS: SiteSettings = {
  siteTitle: 'Raw Escape',
  tagline: 'Tours & Expeditions',
  footerSummary: 'Raw Escape Tours & Expeditions • Bengaluru',
  whatsappUrl: 'https://wa.me/910000000000',
  socialLinks: [],
};

const MOCK_BATCH_CARDS: TripBatchCardData[] = [
  {
    id: 'batch-uuid-38',
    tripSlug: 'netravathi-peak',
    batchCode: 'Batch #38',
    title: 'Netravathi Peak Trek',
    locationSummary: 'Chikmagalur, Karnataka',
    durationLabel: '2D/1N',
    priceFormatted: '₹2,599',
    seatsLeft: 4,
    seatsFilled: 16,
    totalSeats: 20,
    imageUrl: 'https://example.com/netravathi.jpg',
    imageAlt: 'Netravathi Peak',
    categorySlugs: ['weekend'],
  },
];

const MOCK_TRIP_DETAIL: TripDetail = {
  id: 'trip-1',
  slug: 'netravathi-peak',
  title: 'Netravathi Peak Trek',
  locationSummary: 'Chikmagalur, Karnataka',
  durationLabel: '2D/1N',
  difficulty: 'Moderate',
  shortDescription: 'Shola forest trek.',
  description: null,
  basePriceInr: 2599,
  priceFormatted: '₹2,599',
  coverImageUrl: 'https://example.com/netravathi.jpg',
  coverImageAlt: 'Netravathi Peak',
  isFeatured: true,
  categories: [{ id: 'cat-1', slug: 'weekend', label: 'Weekend Treks' }],
  upcomingBatchesCount: 1,
  nextBatchDate: '2026-12-19',
  galleryImages: [],
  itinerary: [],
  inclusions: [],
  exclusions: [],
  pickupPoints: [
    { name: 'Indiranagar', time: '09:30 PM', location: 'Metro Station' },
    { name: 'Yeshwanthpur', time: '10:30 PM', location: 'Govardhan' },
  ],
  batches: [
    {
      id: 'batch-uuid-38',
      tripId: 'trip-1',
      batchCode: 'Batch #38',
      startDate: '2026-12-19',
      endDate: '2026-12-20',
      priceInr: 2599,
      priceFormatted: '₹2,599',
      totalSeats: 20,
      bookedSeats: 14,
      reservedSeats: 2,
      seatsFilled: 16,
      seatsLeft: 4,
      status: 'OPEN',
    },
  ],
};

function makeReservation(overrides: Partial<BookingReservation> = {}): BookingReservation {
  return {
    id: 'bk-1',
    publicReference: 'RE-TEST12345',
    lookupToken: 'signed-token-abc',
    status: 'RESERVED',
    seatCount: 2,
    unitPriceInr: 2599,
    totalAmountInr: 5198,
    totalFormatted: '₹5,198',
    currency: 'INR',
    leadName: 'Aarav Menon',
    leadEmail: 'aarav@example.com',
    leadPhone: '+919845000001',
    pickupPoint: 'Indiranagar • 09:30 PM',
    whatsappOptIn: true,
    reservedUntil: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
    confirmedAt: null,
    cancelledAt: null,
    batch: {
      id: 'batch-uuid-38',
      tripSlug: 'netravathi-peak',
      tripTitle: 'Netravathi Peak Trek',
      batchCode: 'Batch #38',
      startDate: '2026-12-19',
      endDate: '2026-12-20',
      locationSummary: 'Chikmagalur, Karnataka',
      durationLabel: '2D/1N',
    },
    travelers: [
      {
        id: 't-1',
        fullName: 'Aarav Menon',
        age: null,
        gender: null,
        phone: '+919845000001',
        emergencyContactName: null,
        emergencyContactPhone: null,
      },
      {
        id: 't-2',
        fullName: 'Meera Nair',
        age: 26,
        gender: null,
        phone: null,
        emergencyContactName: null,
        emergencyContactPhone: null,
      },
    ],
    statusHistory: [],
    ...overrides,
  };
}

function renderCheckout(batchId = 'batch-uuid-38') {
  return render(
    <MotionConfig reducedMotion="user">
      <MemoryRouter initialEntries={[`/book/${batchId}`]}>
        <Routes>
          <Route path="/book/:batchId" element={<CheckoutPage />} />
          <Route
            path="/booking/:bookingId"
            element={<div data-testid="booking-confirmed-route">Confirmation Route Reached</div>}
          />
        </Routes>
      </MemoryRouter>
    </MotionConfig>,
  );
}

afterEach(() => sessionStorage.clear());

it('rechecks ownership after refresh and resumes the group without allocating seats again', async () => {
  const booking = makeReservation({ status: 'PAYMENT_PENDING', lookupToken: null });
  rememberHold({ ...booking, lookupToken: 'private-token' });
  const stored = JSON.stringify(sessionStorage);
  expect(stored).not.toContain('private-token');
  expect(stored).not.toContain(booking.leadEmail);
  const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = String(input);
    if (url.includes('/bookings/')) {
      const email = new Headers(init?.headers).get('X-Booking-Email');
      if (email !== booking.leadEmail) return new Response('{}', { status: 404 });
      return Response.json(booking);
    }
    if (url.includes('/batches')) return Response.json(MOCK_BATCH_CARDS);
    if (url.includes('/trips/')) return Response.json(MOCK_TRIP_DETAIL);
    return Response.json(MOCK_SETTINGS);
  });
  renderCheckout();
  const field = await screen.findByLabelText('Booking email');
  fireEvent.change(field, { target: { value: 'wrong@example.com' } });
  fireEvent.click(screen.getByText('Resume reservation'));
  expect(await screen.findByRole('alert')).toHaveTextContent(/retrieve your hold/);
  fireEvent.change(field, { target: { value: booking.leadEmail } });
  fireEvent.click(screen.getByText('Resume reservation'));
  expect(await screen.findByText('Pay ₹5,198 with Razorpay')).toBeInTheDocument();
  expect(fetchSpy.mock.calls.some(([url]) => String(url).endsWith('/bookings'))).toBe(false);
  fetchSpy.mockRestore();
});

describe('CheckoutPage', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    delete window.Razorpay;
  });

  it('validates form fields, reserves seats, opens Razorpay checkout, and confirms on verified backend signature', async () => {
    const orderPayload: PaymentOrder = {
      paymentId: 'pay-1',
      bookingReference: 'RE-TEST12345',
      provider: 'razorpay',
      orderId: 'order_rzp_123',
      amountPaise: 519800,
      currency: 'INR',
      keyId: 'rzp_test_key',
    };
    const verifyPayload: PaymentVerifyResult = {
      bookingReference: 'RE-TEST12345',
      bookingStatus: 'CONFIRMED',
      paymentStatus: 'CAPTURED',
      signatureVerified: true,
    };

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/api/public/settings')) {
        return new Response(JSON.stringify(MOCK_SETTINGS), { status: 200 });
      }
      if (url.includes('/api/public/batches')) {
        return new Response(JSON.stringify(MOCK_BATCH_CARDS), { status: 200 });
      }
      if (url.includes('/api/public/trips/netravathi-peak')) {
        return new Response(JSON.stringify(MOCK_TRIP_DETAIL), { status: 200 });
      }
      if (url.endsWith('/api/public/bookings') && init?.method === 'POST') {
        return new Response(JSON.stringify(makeReservation()), { status: 201 });
      }
      if (url.includes('/api/public/payments/order')) {
        return new Response(JSON.stringify(orderPayload), { status: 201 });
      }
      if (url.includes('/api/public/payments/verify')) {
        return new Response(JSON.stringify(verifyPayload), { status: 200 });
      }
      if (url.includes('/api/public/bookings/RE-TEST12345')) {
        return new Response(JSON.stringify(makeReservation({ status: 'CONFIRMED' })), {
          status: 200,
        });
      }
      return new Response(JSON.stringify({ status: 'ok' }), { status: 200 });
    });

    window.Razorpay = class MockRazorpay {
      private options;
      constructor(options: ConstructorParameters<NonNullable<typeof window.Razorpay>>[0]) {
        this.options = options;
      }
      on() {
        // noop in happy path
      }
      open() {
        this.options.handler({
          razorpay_order_id: 'order_rzp_123',
          razorpay_payment_id: 'pay_rzp_456',
          razorpay_signature: 'verified_hmac_signature',
        });
      }
    };

    renderCheckout();

    expect(await screen.findByText('Netravathi Peak Trek')).toBeInTheDocument();
    expect(screen.getByTestId('checkout-total-payable')).toHaveTextContent('₹2,599');

    // Submit empty form validates lead name
    fireEvent.click(screen.getByRole('button', { name: /reserve seats & continue to payment/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/lead traveler full name/i);

    // Fill lead details and bump seat count to 2
    fireEvent.change(screen.getByPlaceholderText('As on government ID'), {
      target: { value: 'Aarav Menon' },
    });
    fireEvent.change(screen.getByPlaceholderText('you@example.com'), {
      target: { value: 'aarav@example.com' },
    });
    fireEvent.change(screen.getByPlaceholderText('+91 98450 00000'), {
      target: { value: '+919845000001' },
    });
    fillEmergencyContact();

    fireEvent.click(screen.getByRole('button', { name: 'Increase group size' }));
    expect(screen.getByTestId('group-size-display')).toHaveTextContent('2');
    expect(screen.getByTestId('checkout-total-payable')).toHaveTextContent('₹5,198');

    fireEvent.change(screen.getByPlaceholderText('Participant 2 name'), {
      target: { value: 'Meera Nair' },
    });
    fireEvent.change(screen.getByPlaceholderText('Participant 2 phone'), {
      target: { value: '+919845000002' },
    });
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: /reserve seats & continue to payment/i }));

    expect(await screen.findByText('Complete Payment for RE-TEST12345')).toBeInTheDocument();

    // Ensure Idempotency-Key header was sent
    const postBookingCall = fetchSpy.mock.calls.find(([url]) =>
      String(url).endsWith('/api/public/bookings'),
    );
    expect(postBookingCall?.[1]?.headers).toEqual(
      expect.objectContaining({
        'Idempotency-Key': expect.any(String),
      }),
    );

    fireEvent.click(screen.getByRole('button', { name: /pay ₹5,198 with razorpay/i }));

    expect(await screen.findByTestId('booking-confirmed-route')).toBeInTheDocument();
  });

  it('supports cancelling an active seat hold and restarting safely', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/api/public/settings')) {
        return new Response(JSON.stringify(MOCK_SETTINGS), { status: 200 });
      }
      if (url.includes('/api/public/batches')) {
        return new Response(JSON.stringify(MOCK_BATCH_CARDS), { status: 200 });
      }
      if (url.includes('/api/public/trips/netravathi-peak')) {
        return new Response(JSON.stringify(MOCK_TRIP_DETAIL), { status: 200 });
      }
      if (url.endsWith('/api/public/bookings') && init?.method === 'POST') {
        return new Response(JSON.stringify(makeReservation({ seatCount: 1, totalAmountInr: 2599, totalFormatted: '₹2,599' })), { status: 201 });
      }
      if (url.includes('/api/public/bookings/RE-TEST12345/cancel')) {
        return new Response(
          JSON.stringify(makeReservation({ status: 'CANCELLED', seatCount: 1 })),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ status: 'ok' }), { status: 200 });
    });

    renderCheckout();

    await screen.findByText('Netravathi Peak Trek');
    fireEvent.change(screen.getByPlaceholderText('As on government ID'), {
      target: { value: 'Aarav Menon' },
    });
    fireEvent.change(screen.getByPlaceholderText('you@example.com'), {
      target: { value: 'aarav@example.com' },
    });
    fireEvent.change(screen.getByPlaceholderText('+91 98450 00000'), {
      target: { value: '+919845000001' },
    });
    fillEmergencyContact();
    fireEvent.click(screen.getByRole('button', { name: /reserve seats & continue to payment/i }));

    expect(await screen.findByText('Complete Payment for RE-TEST12345')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /cancel hold & edit details/i }));

    expect(
      await screen.findByRole('button', { name: /reserve seats & continue to payment/i }),
    ).toBeInTheDocument();
  });

  it('handles expired seat holds cleanly without allowing payment', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/api/public/settings')) {
        return new Response(JSON.stringify(MOCK_SETTINGS), { status: 200 });
      }
      if (url.includes('/api/public/batches')) {
        return new Response(JSON.stringify(MOCK_BATCH_CARDS), { status: 200 });
      }
      if (url.includes('/api/public/trips/netravathi-peak')) {
        return new Response(JSON.stringify(MOCK_TRIP_DETAIL), { status: 200 });
      }
      if (url.endsWith('/api/public/bookings') && init?.method === 'POST') {
        return new Response(
          JSON.stringify(
            makeReservation({
              seatCount: 1,
              reservedUntil: new Date(Date.now() - 5000).toISOString(),
            }),
          ),
          { status: 201 },
        );
      }
      return new Response(JSON.stringify({ status: 'ok' }), { status: 200 });
    });

    renderCheckout();

    await screen.findByText('Netravathi Peak Trek');
    fireEvent.change(screen.getByPlaceholderText('As on government ID'), {
      target: { value: 'Aarav Menon' },
    });
    fireEvent.change(screen.getByPlaceholderText('you@example.com'), {
      target: { value: 'aarav@example.com' },
    });
    fireEvent.change(screen.getByPlaceholderText('+91 98450 00000'), {
      target: { value: '+919845000001' },
    });
    fillEmergencyContact();
    fireEvent.click(screen.getByRole('button', { name: /reserve seats & continue to payment/i }));

    expect(await screen.findByText('Hold Expired')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Start New Reservation' })).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.queryByRole('button', { name: /pay ₹/i })).not.toBeInTheDocument();
    });
  });
  it('shows the backend reason when seats can no longer be reserved', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/api/public/settings')) {
        return new Response(JSON.stringify(MOCK_SETTINGS), { status: 200 });
      }
      if (url.includes('/api/public/batches')) {
        return new Response(JSON.stringify(MOCK_BATCH_CARDS), { status: 200 });
      }
      if (url.includes('/api/public/trips/netravathi-peak')) {
        return new Response(JSON.stringify(MOCK_TRIP_DETAIL), { status: 200 });
      }
      if (url.endsWith('/api/public/bookings') && init?.method === 'POST') {
        return new Response(
          JSON.stringify({
            error: { code: 'conflict', message: 'Only 1 seat is left in this batch.' },
          }),
          { status: 409 },
        );
      }
      return new Response(JSON.stringify({ status: 'ok' }), { status: 200 });
    });

    renderCheckout();
    expect(await screen.findByText('Netravathi Peak Trek')).toBeInTheDocument();

    fireEvent.change(screen.getByPlaceholderText('As on government ID'), {
      target: { value: 'Aarav Menon' },
    });
    fireEvent.change(screen.getByPlaceholderText('you@example.com'), {
      target: { value: 'aarav@example.com' },
    });
    fireEvent.change(screen.getByPlaceholderText('+91 98450 00000'), {
      target: { value: '+919845000001' },
    });
    fillEmergencyContact();
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: /reserve seats & continue to payment/i }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Only 1 seat is left in this batch.',
    );
    expect(screen.queryByText(/HTTP 409/)).not.toBeInTheDocument();
  });
  it('marks and focuses the invalid field so assistive tech can find it', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/api/public/settings')) {
        return new Response(JSON.stringify(MOCK_SETTINGS), { status: 200 });
      }
      if (url.includes('/api/public/batches')) {
        return new Response(JSON.stringify(MOCK_BATCH_CARDS), { status: 200 });
      }
      if (url.includes('/api/public/trips/netravathi-peak')) {
        return new Response(JSON.stringify(MOCK_TRIP_DETAIL), { status: 200 });
      }
      return new Response(JSON.stringify({ status: 'ok' }), { status: 200 });
    });

    renderCheckout();
    expect(await screen.findByText('Netravathi Peak Trek')).toBeInTheDocument();

    const nameInput = screen.getByPlaceholderText('As on government ID');
    const emailInput = screen.getByPlaceholderText('you@example.com');
    fireEvent.change(nameInput, { target: { value: 'Aarav Menon' } });
    fireEvent.change(emailInput, { target: { value: 'not-an-email' } });
    fireEvent.click(screen.getByRole('button', { name: /reserve seats & continue to payment/i }));

    const alert = await screen.findByRole('alert');
    expect(emailInput).toHaveAttribute('aria-invalid', 'true');
    expect(emailInput).toHaveAttribute('aria-describedby', alert.id);
    expect(emailInput).toHaveFocus();
    expect(nameInput).toHaveAttribute('aria-invalid', 'false');
    expect(nameInput).not.toHaveAttribute('aria-describedby');
  });
});


describe('CheckoutPage promo codes and group discounts', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const GROUP_TRIP: TripDetail = {
    ...MOCK_TRIP_DETAIL,
    groupDiscountMinSeats: 2,
    groupDiscountPercent: 10,
  };

  /** Mirrors the backend pricing maths for the fake quote endpoint. */
  function fakeQuote(body: { batchId: string; seatCount: number; promoCode?: string | null }) {
    const unit = 2599;
    const subtotal = unit * body.seatCount;
    const groupPercent = body.seatCount >= 2 ? 10 : 0;
    const groupDiscount = Math.floor((subtotal * groupPercent) / 100);
    const valid = body.promoCode === 'SAVE200';
    const promoDiscount = valid ? 200 : 0;
    const total = subtotal - groupDiscount - promoDiscount;
    return {
      batchId: body.batchId,
      seatCount: body.seatCount,
      unitPriceInr: unit,
      subtotalInr: subtotal,
      groupDiscountPercent: groupPercent || null,
      groupDiscountInr: groupDiscount,
      groupDiscountMinSeats: 2,
      promoCode: valid ? body.promoCode : null,
      promoDiscountInr: promoDiscount,
      promoError: body.promoCode && !valid ? 'This promo code is not valid for this booking.' : null,
      totalInr: total,
      totalFormatted: `₹${total.toLocaleString('en-IN')}`,
    };
  }

  function mockApi() {
    return vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/api/public/settings')) {
        return new Response(JSON.stringify(MOCK_SETTINGS), { status: 200 });
      }
      if (url.includes('/api/public/batches')) {
        return new Response(JSON.stringify(MOCK_BATCH_CARDS), { status: 200 });
      }
      if (url.includes('/api/public/trips/netravathi-peak')) {
        return new Response(JSON.stringify(GROUP_TRIP), { status: 200 });
      }
      if (url.endsWith('/api/public/pricing/quote')) {
        return new Response(JSON.stringify(fakeQuote(JSON.parse(String(init?.body)))), {
          status: 200,
        });
      }
      if (url.endsWith('/api/public/bookings') && init?.method === 'POST') {
        return new Response(
          JSON.stringify(
            makeReservation({
              subtotalInr: 5198,
              groupDiscountPercent: 10,
              groupDiscountInr: 519,
              promoCode: 'SAVE200',
              promoDiscountInr: 200,
              totalAmountInr: 4479,
              totalFormatted: '₹4,479',
            }),
          ),
          { status: 201 },
        );
      }
      return new Response(JSON.stringify({ status: 'ok' }), { status: 200 });
    });
  }

  it('shows the group hint, applies group and promo discounts, and sends the code on reserve', async () => {
    const fetchSpy = mockApi();
    renderCheckout();

    expect(await screen.findByTestId('checkout-group-hint')).toHaveTextContent(
      'Book 2 or more seats to save 10% automatically.',
    );

    fireEvent.click(screen.getByRole('button', { name: 'Increase group size' }));
    expect(await screen.findByTestId('checkout-group-discount')).toHaveTextContent('−₹519');
    expect(screen.queryByTestId('checkout-group-hint')).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Promo code (optional)'), {
      target: { value: 'save200' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    expect(await screen.findByText(/applied: you save ₹200/)).toBeInTheDocument();
    expect(screen.getByTestId('checkout-promo-discount')).toHaveTextContent('−₹200');
    expect(screen.getByTestId('checkout-total-payable')).toHaveTextContent('₹4,479');

    fireEvent.change(screen.getByPlaceholderText('As on government ID'), {
      target: { value: 'Aarav Menon' },
    });
    fireEvent.change(screen.getByPlaceholderText('you@example.com'), {
      target: { value: 'aarav@example.com' },
    });
    fireEvent.change(screen.getByPlaceholderText('+91 98450 00000'), {
      target: { value: '+919845000001' },
    });
    fillEmergencyContact();
    fireEvent.change(screen.getByPlaceholderText('Participant 2 name'), {
      target: { value: 'Meera Nair' },
    });
    fireEvent.change(screen.getByPlaceholderText('Participant 2 phone'), {
      target: { value: '+919845000002' },
    });
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: /reserve seats & continue to payment/i }));

    expect(await screen.findByText('Complete Payment for RE-TEST12345')).toBeInTheDocument();
    const reserveCall = fetchSpy.mock.calls.find(
      ([url, init]) => String(url).endsWith('/api/public/bookings') && init?.method === 'POST',
    );
    expect(JSON.parse(String(reserveCall?.[1]?.body))).toMatchObject({ promoCode: 'SAVE200', seatCount: 2 });
    // The reservation's own breakdown is now authoritative.
    expect(screen.getByTestId('checkout-total-payable')).toHaveTextContent('₹4,479');
  });

  it('shows a rejected code and lets the traveller clear it', async () => {
    mockApi();
    renderCheckout();
    await screen.findByText('Netravathi Peak Trek');

    fireEvent.change(screen.getByLabelText('Promo code (optional)'), {
      target: { value: 'BOGUS' },
    });
    fireEvent.keyDown(screen.getByLabelText('Promo code (optional)'), { key: 'Enter' });
    expect(await screen.findByText(/not valid for this booking/)).toBeInTheDocument();
    expect(screen.queryByTestId('checkout-promo-discount')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    await waitFor(() =>
      expect(screen.queryByText(/not valid for this booking/)).not.toBeInTheDocument(),
    );
    expect(screen.getByTestId('checkout-total-payable')).toHaveTextContent('₹2,599');
  });
});

describe('CheckoutPage advance deposit', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const DEPOSIT_TRIP: TripDetail = {
    ...MOCK_TRIP_DETAIL,
    batches: [{ ...MOCK_TRIP_DETAIL.batches[0], advanceAmountInr: 1000 }],
  };

  function mockDepositApi(depositAvailable = true) {
    return vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/api/public/settings')) {
        return new Response(JSON.stringify(MOCK_SETTINGS), { status: 200 });
      }
      if (url.includes('/api/public/batches')) {
        return new Response(JSON.stringify(MOCK_BATCH_CARDS), { status: 200 });
      }
      if (url.includes('/api/public/trips/netravathi-peak')) {
        return new Response(JSON.stringify(DEPOSIT_TRIP), { status: 200 });
      }
      if (url.endsWith('/api/public/pricing/quote')) {
        const body = JSON.parse(String(init?.body)) as { batchId: string; seatCount: number };
        const total = 2599 * body.seatCount;
        const advance = depositAvailable ? 1000 * body.seatCount : null;
        return new Response(
          JSON.stringify({
            batchId: body.batchId,
            seatCount: body.seatCount,
            unitPriceInr: 2599,
            subtotalInr: total,
            groupDiscountPercent: null,
            groupDiscountInr: 0,
            groupDiscountMinSeats: null,
            promoCode: null,
            promoDiscountInr: 0,
            promoError: null,
            totalInr: total,
            totalFormatted: `₹${total.toLocaleString('en-IN')}`,
            advanceAmountInr: 1000,
            advanceTotalInr: advance,
            balanceAfterAdvanceInr: advance === null ? null : total - advance,
          }),
          { status: 200 },
        );
      }
      if (url.endsWith('/api/public/bookings') && init?.method === 'POST') {
        return new Response(
          JSON.stringify(
            makeReservation({
              seatCount: 1,
              totalAmountInr: 2599,
              totalFormatted: '₹2,599',
              paymentOption: 'ADVANCE',
              upfrontAmountInr: 1000,
              upfrontFormatted: '₹1,000',
              balanceDueInr: 1599,
              travelers: [makeReservation().travelers[0]],
            }),
          ),
          { status: 201 },
        );
      }
      return new Response(JSON.stringify({ status: 'ok' }), { status: 200 });
    });
  }

  it('lets the traveller pay a deposit and charges only the upfront amount', async () => {
    const fetchSpy = mockDepositApi();
    renderCheckout();

    expect(await screen.findByText('Pay Advance Deposit')).toBeInTheDocument();
    expect(screen.getByLabelText(/Pay Full Amount/)).toBeChecked();
    expect(screen.queryByTestId('checkout-due-now')).not.toBeInTheDocument();

    fireEvent.click(screen.getByLabelText(/Pay Advance Deposit/));
    expect(await screen.findByText(/₹1,000 now, ₹1,599 balance before departure/)).toBeInTheDocument();
    expect(screen.getByTestId('checkout-due-now')).toHaveTextContent('₹1,000');
    expect(screen.getByTestId('checkout-balance-later')).toHaveTextContent('₹1,599');

    fireEvent.change(screen.getByPlaceholderText('As on government ID'), {
      target: { value: 'Aarav Menon' },
    });
    fireEvent.change(screen.getByPlaceholderText('you@example.com'), {
      target: { value: 'aarav@example.com' },
    });
    fireEvent.change(screen.getByPlaceholderText('+91 98450 00000'), {
      target: { value: '+919845000001' },
    });
    fillEmergencyContact();
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: /reserve seats & continue to payment/i }));

    expect(
      await screen.findByRole('button', { name: 'Pay ₹1,000 with Razorpay' }),
    ).toBeInTheDocument();
    const reserveCall = fetchSpy.mock.calls.find(
      ([url, init]) => String(url).endsWith('/api/public/bookings') && init?.method === 'POST',
    );
    expect(JSON.parse(String(reserveCall?.[1]?.body))).toMatchObject({ paymentOption: 'ADVANCE' });
  });

  it('hides the deposit option when the quote says it is not below the total', async () => {
    mockDepositApi(false);
    renderCheckout();
    await screen.findByText('Netravathi Peak Trek');
    await waitFor(() => expect(screen.queryByText('Pay Advance Deposit')).not.toBeInTheDocument());
  });

  it('hides the code box only when promo and squad codes are both off', async () => {
    let settings: SiteSettings = {
      ...MOCK_SETTINGS,
      promoCodesEnabled: false,
      enableSquadReferrals: true,
    };
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      const body = url.endsWith('/api/public/settings')
        ? settings
        : url.includes('/api/public/batches')
          ? MOCK_BATCH_CARDS
          : url.includes('/api/public/trips/netravathi-peak')
            ? MOCK_TRIP_DETAIL
            : { status: 'ok' };
      return new Response(JSON.stringify(body), { status: 200 });
    });

    const first = renderCheckout();
    expect(await screen.findByLabelText(/promo/i)).toBeInTheDocument();
    first.unmount();

    settings = { ...settings, enableSquadReferrals: false };
    renderCheckout();
    await screen.findByPlaceholderText('As on government ID');
    await waitFor(() => expect(screen.queryByLabelText(/promo/i)).not.toBeInTheDocument());
  });

  it.each([
    { onlineBookingEnabled: false },
    { onlineBookingEnabled: true, onlinePaymentsEnabled: false },
  ])('shows the paused notice and hides the reservation form for %o', async (paused) => {
    const pausedSettings: SiteSettings = {
      ...MOCK_SETTINGS,
      ...paused,
      onlineBookingPausedMessage: 'Bookings are paused while we finalize permits.',
    };
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/api/public/settings')) {
        return new Response(JSON.stringify(pausedSettings), { status: 200 });
      }
      if (url.includes('/api/public/batches')) {
        return new Response(JSON.stringify(MOCK_BATCH_CARDS), { status: 200 });
      }
      if (url.includes('/api/public/trips/netravathi-peak')) {
        return new Response(JSON.stringify(MOCK_TRIP_DETAIL), { status: 200 });
      }
      return new Response(JSON.stringify({ status: 'ok' }), { status: 200 });
    });

    renderCheckout();

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Online booking is paused');
    expect(alert).toHaveTextContent('Bookings are paused while we finalize permits.');
    expect(screen.queryByPlaceholderText('As on government ID')).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /reserve seats & continue to payment/i }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Contact on WhatsApp' })).toHaveAttribute(
      'href',
      MOCK_SETTINGS.whatsappUrl,
    );
    expect(screen.getByRole('link', { name: 'Back to trek' })).toHaveAttribute(
      'href',
      '/destinations/netravathi-peak',
    );
  });

  it('asks for consent to the refund rules, and again when they changed meanwhile', async () => {
    const rules = (policyId: string, refundPercent: number) => ({
      policyId,
      name: 'Standard',
      effectiveFrom: '2026-01-01',
      rules: {
        tiers: [{ minDaysBefore: 0, refundPercent }],
        operatorRefundPercent: 100,
        weatherRefundPercent: 100,
        noShowRefundPercent: 0,
      },
    });
    let current = rules('p-1', 50);
    const bodies: Array<{ acceptedPolicyId: string | null }> = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
      if (url.endsWith('/api/public/settings')) return json(MOCK_SETTINGS);
      if (url.includes('/api/public/batches')) return json(MOCK_BATCH_CARDS);
      if (url.endsWith('/refund-rules')) return json(current);
      if (url.includes('/api/public/trips/netravathi-peak')) return json(MOCK_TRIP_DETAIL);
      if (url.endsWith('/api/public/bookings') && init?.method === 'POST') {
        bodies.push(JSON.parse(String(init.body)));
        if (bodies.length === 1) {
          current = rules('p-2', 30);
          return json(
            { error: { code: 'refund_policy_not_accepted', message: 'The refund rules changed.' } },
            409,
          );
        }
        return json(makeReservation(), 201);
      }
      return json({}, 404);
    });
    renderCheckout();
    fireEvent.change(await screen.findByLabelText(/Full Name/i), { target: { value: 'Aarav Menon' } });
    fireEvent.change(screen.getByLabelText(/Email/i), { target: { value: 'aarav@example.com' } });
    fireEvent.change(screen.getByLabelText(/Phone \/ WhatsApp/i), { target: { value: '9845000001' } });
    fillEmergencyContact();
    const submit = screen.getByRole('button', { name: /Reserve Seats/ });
    fireEvent.click(submit);
    expect(await screen.findByRole('alert')).toHaveTextContent('accept the refund rules');
    expect(bodies).toHaveLength(0);

    const box = () => screen.getByRole('checkbox', { name: /accept these refund rules/ });
    fireEvent.click(box());
    fireEvent.click(submit);
    expect(await screen.findByText('Any time before the trek: 30% refund')).toBeInTheDocument();
    expect(box()).not.toBeChecked();
    fireEvent.click(box());
    fireEvent.click(submit);
    await waitFor(() => expect(bodies.map((b) => b.acceptedPolicyId)).toEqual(['p-1', 'p-2']));
  });
});
