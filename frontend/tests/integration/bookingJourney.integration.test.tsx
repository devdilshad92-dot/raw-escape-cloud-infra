import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MotionConfig } from 'framer-motion';
import { HelmetProvider } from 'react-helmet-async';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppRoutes } from '../../src/App';
import type { RazorpayCheckoutOptions } from '../../src/services/razorpayCheckout';
import type { BookingReservation } from '../../src/types/booking';
import type { SiteSettings, TripBatchCardData, TripDetail } from '../../src/types/landing';
import { apiError, createFakeApi, json, type FakeApi } from './fakeApi';
import { fillEmergencyContact } from '../emergencyContact';

/**
 * Customer journey across real routes (trek detail -> checkout -> Razorpay -> pass page)
 * against a stateful fake of the FastAPI booking and payment endpoints.
 */

const SETTINGS: SiteSettings = {
  siteTitle: 'Raw Escape',
  tagline: 'Tours & Expeditions',
  footerSummary: 'Small-batch treks',
  whatsappUrl: null,
  socialLinks: [],
};

const BATCH_ID = 'batch-38';
const REFERENCE = 'RE-JOURNEY01';
const LOOKUP_TOKEN = 'signed-lookup-token';
const VALID_SIGNATURE = 'valid_hmac_signature';

const TRIP: TripDetail = {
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
  categories: [],
  upcomingBatchesCount: 1,
  nextBatchDate: '2026-12-19',
  galleryImages: [],
  itinerary: [],
  inclusions: [],
  exclusions: [],
  pickupPoints: [],
  batches: [
    {
      id: BATCH_ID,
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

const BATCH_CARDS: TripBatchCardData[] = [
  {
    id: BATCH_ID,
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
    categorySlugs: [],
  },
];

function makeBooking(status: string, overrides: Partial<BookingReservation> = {}): BookingReservation {
  return {
    id: 'bk-1',
    publicReference: REFERENCE,
    lookupToken: LOOKUP_TOKEN,
    status,
    seatCount: 1,
    unitPriceInr: 2599,
    totalAmountInr: 2599,
    totalFormatted: '₹2,599',
    currency: 'INR',
    leadName: 'Aarav Menon',
    leadEmail: 'aarav@example.com',
    leadPhone: '+919845000001',
    pickupPoint: null,
    whatsappOptIn: false,
    reservedUntil: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
    confirmedAt: status === 'CONFIRMED' ? new Date().toISOString() : null,
    cancelledAt: null,
    batch: {
      id: BATCH_ID,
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
    ],
    statusHistory: [],
    ...overrides,
  };
}

interface BackendState {
  booking: BookingReservation | null;
  /** Idempotency-Key -> booking reference, mirroring the server-side replay table. */
  idempotencyKeys: Map<string, string>;
  holdExpired: boolean;
}

/** Fake of the public catalog, booking, and payment endpoints with server-side state. */
function createBookingBackend(): { api: FakeApi; state: BackendState } {
  const state: BackendState = { booking: null, idempotencyKeys: new Map(), holdExpired: false };
  const api = createFakeApi();

  api
    .on('GET', '/api/public/settings', () => json(SETTINGS))
    .on('GET', '/api/public/trips/netravathi-peak', () => json(TRIP))
    .on('GET', '/api/public/batches', () => json(BATCH_CARDS))
    .on('POST', '/api/public/bookings', (req) => {
      const key = req.headers['Idempotency-Key'];
      if (key && state.idempotencyKeys.has(key) && state.booking) {
        return json(state.booking, 200);
      }
      state.booking = makeBooking('RESERVED');
      if (key) state.idempotencyKeys.set(key, REFERENCE);
      return json(state.booking, 201);
    })
    .on('GET', `/api/public/bookings/${REFERENCE}`, (req) => {
      if (req.headers['X-Booking-Token'] !== LOOKUP_TOKEN) {
        return apiError(404, 'not_found', 'Booking was not found.');
      }
      return state.booking ? json(state.booking) : apiError(404, 'not_found', 'Not found.');
    })
    .on('POST', '/api/public/payments/order', () => {
      if (state.holdExpired) {
        return apiError(409, 'conflict', 'Reservation hold has expired. Please reserve again.');
      }
      return json(
        {
          paymentId: 'pay-1',
          bookingReference: REFERENCE,
          provider: 'razorpay',
          orderId: 'order_rzp_1',
          amountPaise: 259900,
          currency: 'INR',
          keyId: 'rzp_test_key',
        },
        201,
      );
    })
    .on('POST', '/api/public/payments/verify', (req) => {
      const body = req.body as { razorpaySignature?: string };
      if (body.razorpaySignature !== VALID_SIGNATURE) {
        return apiError(401, 'unauthorized', 'Payment signature verification failed.');
      }
      state.booking = makeBooking('CONFIRMED');
      return json({
        bookingReference: REFERENCE,
        bookingStatus: 'CONFIRMED',
        paymentStatus: 'CAPTURED',
        signatureVerified: true,
      });
    });

  return { api, state };
}

type GatewayOutcome = 'success' | 'tampered' | 'failed' | 'dismissed';

/** Fake Razorpay Checkout that plays one scripted outcome per `open()`. */
function installRazorpay(outcomes: GatewayOutcome[]) {
  const opened: RazorpayCheckoutOptions[] = [];
  window.Razorpay = class FakeRazorpay {
    private failureHandler: ((event: { error?: { description?: string } }) => void) | null =
      null;
    constructor(private readonly options: RazorpayCheckoutOptions) {}
    on(event: string, callback: (event: { error?: { description?: string } }) => void) {
      if (event === 'payment.failed') this.failureHandler = callback;
    }
    open() {
      opened.push(this.options);
      const outcome = outcomes.shift() ?? 'dismissed';
      if (outcome === 'success' || outcome === 'tampered') {
        void this.options.handler({
          razorpay_order_id: this.options.order_id,
          razorpay_payment_id: 'pay_rzp_1',
          razorpay_signature: outcome === 'success' ? VALID_SIGNATURE : 'forged_signature',
        });
      } else if (outcome === 'failed') {
        this.failureHandler?.({ error: { description: 'Card declined by issuing bank.' } });
      } else {
        this.options.modal?.ondismiss?.();
      }
    }
  };
  return opened;
}

function renderApp(path: string) {
  return render(
    <HelmetProvider>
      <MotionConfig reducedMotion="user">
        <MemoryRouter initialEntries={[path]}>
          <AppRoutes />
        </MemoryRouter>
      </MotionConfig>
    </HelmetProvider>,
  );
}

async function fillLeadDetailsAndReserve() {
  fireEvent.change(await screen.findByPlaceholderText('As on government ID'), {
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
  await screen.findByText(`Complete Payment for ${REFERENCE}`);
}

const payButton = () => screen.getByRole('button', { name: /pay ₹2,599 with razorpay/i });

afterEach(() => {
  sessionStorage.clear();
  vi.restoreAllMocks();
  delete window.Razorpay;
});

describe('customer booking journey (integration)', () => {
  it('goes from trek detail to a confirmed pass only after server-side signature verification', async () => {
    const { api, state } = createBookingBackend();
    api.install();
    const opened = installRazorpay(['success']);

    renderApp('/destinations/netravathi-peak');

    fireEvent.click(await screen.findByRole('link', { name: 'Book Now' }));
    await fillLeadDetailsAndReserve();
    expect(state.booking?.status).toBe('RESERVED');

    fireEvent.click(payButton());

    // The real confirmation route renders the verified booking fetched with the lookup token.
    expect(await screen.findByText(REFERENCE)).toBeInTheDocument();
    expect(await screen.findByText('CONFIRMED')).toBeInTheDocument();
    expect(
      await screen.findByRole('img', { name: `Boarding QR Code for ${REFERENCE}` }),
    ).toBeInTheDocument();

    expect(opened).toHaveLength(1);
    expect(opened[0]).toMatchObject({ order_id: 'order_rzp_1', amount: 259900, currency: 'INR' });
    const [verify] = api.callsTo('POST', '/api/public/payments/verify');
    expect(verify.headers['X-Booking-Token']).toBe(LOOKUP_TOKEN);
    expect(verify.body).toEqual({
      bookingReference: REFERENCE,
      razorpayOrderId: 'order_rzp_1',
      razorpayPaymentId: 'pay_rzp_1',
      razorpaySignature: VALID_SIGNATURE,
    });
  });

  it('never confirms on a forged gateway callback the server rejects', async () => {
    const { api, state } = createBookingBackend();
    api.install();
    installRazorpay(['tampered']);

    renderApp(`/book/${BATCH_ID}`);
    await fillLeadDetailsAndReserve();
    fireEvent.click(payButton());

    expect(await screen.findByText('Payment signature verification failed.')).toBeInTheDocument();
    expect(state.booking?.status).toBe('RESERVED');
    expect(screen.queryByText('CONFIRMED')).toBeNull();
    // The traveller can retry payment while the hold is still active.
    expect(payButton()).toBeEnabled();
  });

  it('recovers from a declined payment and confirms on retry', async () => {
    const { api } = createBookingBackend();
    api.install();
    const opened = installRazorpay(['failed', 'success']);

    renderApp(`/book/${BATCH_ID}`);
    await fillLeadDetailsAndReserve();

    fireEvent.click(payButton());
    expect(await screen.findByText('Card declined by issuing bank.')).toBeInTheDocument();
    expect(api.callsTo('POST', '/api/public/payments/verify')).toHaveLength(0);

    fireEvent.click(payButton());
    expect(await screen.findByText('CONFIRMED')).toBeInTheDocument();
    expect(opened).toHaveLength(2);
  });

  it('keeps the hold and re-enables payment when the checkout modal is dismissed', async () => {
    const { api, state } = createBookingBackend();
    api.install();
    installRazorpay(['dismissed']);

    renderApp(`/book/${BATCH_ID}`);
    await fillLeadDetailsAndReserve();
    fireEvent.click(payButton());

    await waitFor(() => expect(payButton()).toBeEnabled());
    expect(screen.queryByRole('alert')).toBeNull();
    expect(api.callsTo('POST', '/api/public/payments/verify')).toHaveLength(0);
    expect(state.booking?.status).toBe('RESERVED');
  });

  it('blocks payment when the server reports the hold has expired', async () => {
    const { api, state } = createBookingBackend();
    api.install();
    const opened = installRazorpay(['success']);

    renderApp(`/book/${BATCH_ID}`);
    await fillLeadDetailsAndReserve();
    state.holdExpired = true;
    fireEvent.click(payButton());

    expect(
      await screen.findByText('Reservation hold has expired. Please reserve again.'),
    ).toBeInTheDocument();
    expect(opened).toHaveLength(0);
  });

  it('switches to the expired state when the local hold timer runs out', async () => {
    const { api } = createBookingBackend();
    api.on('POST', '/api/public/bookings', () =>
      json(makeBooking('RESERVED', { reservedUntil: new Date(Date.now() + 1500).toISOString() }), 201),
    );
    api.install();
    const opened = installRazorpay(['success']);

    renderApp(`/book/${BATCH_ID}`);
    await fillLeadDetailsAndReserve();

    expect(
      await screen.findByText(/temporary reservation hold has expired/i, {}, { timeout: 4000 }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /pay ₹2,599 with razorpay/i })).toBeNull();
    expect(screen.getByRole('button', { name: 'Start New Reservation' })).toBeInTheDocument();
    expect(opened).toHaveLength(0);
  });

  it('sends one reservation for a double click and replays the same idempotency key on retry', async () => {
    const { api, state } = createBookingBackend();
    let failNext = true;
    api.on('POST', '/api/public/bookings', async (req) => {
      if (failNext) {
        failNext = false;
        // Simulate a gateway timeout after the server may already have created the hold.
        const key = req.headers['Idempotency-Key'];
        state.booking = makeBooking('RESERVED');
        state.idempotencyKeys.set(key, REFERENCE);
        return apiError(504, 'gateway_timeout', 'Upstream timed out.');
      }
      const key = req.headers['Idempotency-Key'];
      return state.idempotencyKeys.has(key) ? json(state.booking, 200) : apiError(409, 'conflict', 'New hold.');
    });
    api.install();

    renderApp(`/book/${BATCH_ID}`);
    fireEvent.change(await screen.findByPlaceholderText('As on government ID'), {
      target: { value: 'Aarav Menon' },
    });
    fireEvent.change(screen.getByPlaceholderText('you@example.com'), {
      target: { value: 'aarav@example.com' },
    });
    fireEvent.change(screen.getByPlaceholderText('+91 98450 00000'), {
      target: { value: '+919845000001' },
    });
    fillEmergencyContact();

    const reserve = screen.getByRole('button', { name: /reserve seats & continue to payment/i });
    act(() => {
      fireEvent.click(reserve);
      fireEvent.click(reserve);
    });

    expect(await screen.findByText('Upstream timed out.')).toBeInTheDocument();
    expect(api.callsTo('POST', '/api/public/bookings')).toHaveLength(1);

    fireEvent.click(screen.getByRole('button', { name: /reserve seats & continue to payment/i }));
    expect(await screen.findByText(`Complete Payment for ${REFERENCE}`)).toBeInTheDocument();

    const attempts = api.callsTo('POST', '/api/public/bookings');
    expect(attempts).toHaveLength(2);
    expect(attempts[0].headers['Idempotency-Key']).toBeTruthy();
    expect(attempts[1].headers['Idempotency-Key']).toBe(attempts[0].headers['Idempotency-Key']);
  });
});
