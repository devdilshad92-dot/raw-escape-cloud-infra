import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MotionConfig } from 'framer-motion';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AdminSiteSettingsSection } from '../src/components/admin/AdminSiteSettingsSection';
import { BookingConfirmationPage } from '../src/pages/BookingConfirmationPage';
import type { RazorpayCheckoutOptions, RazorpayFailureEvent } from '../src/services/razorpayCheckout';
import type { AdminSettingsRecord } from '../src/types/admin';
import type { AddonVerifyResult, BookingReservation, GearAddon } from '../src/types/booking';
import type { PostBookingAddons, SiteSettings, TripDetail } from '../src/types/landing';
import { normalizePostBookingAddons } from '../src/utils/postBookingAddonsDraft';

const ADDONS: PostBookingAddons = {
  enabled: true,
  heading: 'Add gear to your trip',
  description: 'Rent or buy before you go.',
  payLabel: 'Pay & add gear',
  successMessage: 'Gear added to your pass.',
};

const SETTINGS: SiteSettings = {
  siteTitle: 'Raw Escape',
  tagline: '',
  footerSummary: '',
  whatsappUrl: null,
  socialLinks: [],
  postBookingAddons: ADDONS,
};

function isoInDays(days: number): string {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return date.toLocaleDateString('en-CA');
}

const POLES_LINE: GearAddon = {
  itemId: 'poles',
  name: 'Trekking poles',
  mode: 'RENT',
  quantity: 2,
  unitPriceInr: 150,
  lineTotalInr: 300,
};

function booking(overrides: Partial<BookingReservation> = {}): BookingReservation {
  return {
    id: 'bk-1',
    publicReference: 'RE-GEAR0001',
    lookupToken: 'signed-tok',
    status: 'CONFIRMED',
    seatCount: 1,
    unitPriceInr: 2599,
    totalAmountInr: 2599,
    totalFormatted: '₹2,599',
    currency: 'INR',
    leadName: 'Meera',
    leadEmail: 'meera@example.com',
    leadPhone: '+919800000000',
    pickupPoint: null,
    whatsappOptIn: false,
    reservedUntil: null,
    confirmedAt: '2026-12-08T12:00:00Z',
    cancelledAt: null,
    gearAddons: [],
    addonsTotalInr: 0,
    batch: {
      id: 'batch-1',
      tripSlug: 'netravathi-peak',
      tripTitle: 'Netravathi Peak Trek',
      batchCode: 'Batch #38',
      startDate: isoInDays(10),
      endDate: isoInDays(11),
      locationSummary: 'Chikmagalur',
      durationLabel: '2D/1N',
    },
    travelers: [],
    statusHistory: [],
    ...overrides,
  };
}

const TRIP = {
  slug: 'netravathi-peak',
  gearItems: [{ id: 'poles', name: 'Trekking poles', rentPriceInr: 150, buyPriceInr: 900 }],
} as unknown as TripDetail;

interface MockOptions {
  settings?: SiteSettings;
  current?: BookingReservation;
  verify?: Partial<AddonVerifyResult>;
}

function mockApi({ settings = SETTINGS, current = booking(), verify = {} }: MockOptions = {}) {
  let stored = current;
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = String(input);
    if (url.endsWith('/api/public/settings')) {
      return new Response(JSON.stringify(settings), { status: 200 });
    }
    if (url.includes('/api/public/trips/netravathi-peak')) {
      return new Response(JSON.stringify(TRIP), { status: 200 });
    }
    if (url.includes('/addons/order')) {
      return new Response(
        JSON.stringify({
          paymentId: 'p1',
          bookingReference: 'RE-GEAR0001',
          provider: 'razorpay',
          orderId: 'order_gear_1',
          amountPaise: 30000,
          currency: 'INR',
          keyId: 'rzp_test',
          addons: [POLES_LINE],
          addonsTotalInr: 300,
        }),
        { status: 201 },
      );
    }
    if (url.includes('/addons/verify')) {
      const result: AddonVerifyResult = {
        bookingReference: 'RE-GEAR0001',
        paymentStatus: 'CAPTURED',
        signatureVerified: true,
        addonsApplied: true,
        gearAddons: [POLES_LINE],
        addonsTotalInr: 300,
        totalAmountInr: 2899,
        ...verify,
      };
      if (result.addonsApplied) {
        stored = { ...stored, gearAddons: [POLES_LINE], addonsTotalInr: 300 };
      }
      return new Response(JSON.stringify(result), { status: 200 });
    }
    if (url.includes('/api/public/bookings/RE-GEAR0001') && (init?.method ?? 'GET') === 'GET') {
      return new Response(JSON.stringify(stored), { status: 200 });
    }
    return new Response(JSON.stringify({ status: 'ok' }), { status: 200 });
  });
}

function mockRazorpay(behaviour: 'pay' | 'fail') {
  const opened: RazorpayCheckoutOptions[] = [];
  window.Razorpay = class MockRazorpay {
    private failure?: (event: RazorpayFailureEvent) => void;
    constructor(private options: RazorpayCheckoutOptions) {
      opened.push(options);
    }
    on(_event: string, callback: (event: RazorpayFailureEvent) => void) {
      this.failure = callback;
    }
    open() {
      if (behaviour === 'pay') {
        this.options.handler({
          razorpay_order_id: 'order_gear_1',
          razorpay_payment_id: 'pay_gear_1',
          razorpay_signature: 'sig',
        });
      } else {
        this.failure?.({ error: { description: 'Card declined by bank' } });
      }
    }
  };
  return opened;
}

function renderPass() {
  render(
    <MotionConfig reducedMotion="always">
      <MemoryRouter initialEntries={['/booking/RE-GEAR0001?token=signed-tok']}>
        <Routes>
          <Route path="/booking/:bookingId" element={<BookingConfirmationPage />} />
        </Routes>
      </MemoryRouter>
    </MotionConfig>,
  );
}

async function chooseTwoPoles() {
  const panel = await screen.findByRole('region', { name: 'Add gear to your trip' });
  const more = within(panel).getByRole('button', { name: 'More: Rent Trekking poles' });
  fireEvent.click(more);
  fireEvent.click(more);
  return panel;
}

afterEach(() => {
  vi.restoreAllMocks();
  delete window.Razorpay;
});

describe('adding gear on the booking pass', () => {
  it('pays through Razorpay and shows the gear once the server confirms it', async () => {
    const fetchSpy = mockApi();
    const opened = mockRazorpay('pay');
    renderPass();

    const panel = await chooseTwoPoles();
    fireEvent.click(within(panel).getByRole('button', { name: 'Pay & add gear · ₹300' }));

    expect(await within(panel).findByRole('status')).toHaveTextContent('Gear added to your pass.');
    expect(opened[0]).toMatchObject({ order_id: 'order_gear_1', amount: 30000 });

    const orderCall = fetchSpy.mock.calls.find(([url]) => String(url).includes('/addons/order'));
    expect(new Headers(orderCall?.[1]?.headers).get('X-Booking-Token')).toBe('signed-tok');
    expect(JSON.parse(String(orderCall?.[1]?.body))).toEqual({
      items: [{ itemId: 'poles', mode: 'RENT', quantity: 2 }],
    });
    const verifyCall = fetchSpy.mock.calls.find(([url]) => String(url).includes('/addons/verify'));
    expect(JSON.parse(String(verifyCall?.[1]?.body))).toEqual({
      razorpayOrderId: 'order_gear_1',
      razorpayPaymentId: 'pay_gear_1',
      razorpaySignature: 'sig',
    });

    // The refreshed pass lists the new gear, and the picker is cleared.
    expect(await screen.findByText('Rent 2 × Trekking poles')).toBeInTheDocument();
    expect(within(panel).getByRole('button', { name: 'Pay & add gear' })).toBeDisabled();
  });

  it('waits for the provider instead of claiming success when the capture is pending', async () => {
    mockApi({ verify: { addonsApplied: false, paymentStatus: 'AUTHORIZED' } });
    mockRazorpay('pay');
    renderPass();

    const panel = await chooseTwoPoles();
    fireEvent.click(within(panel).getByRole('button', { name: 'Pay & add gear · ₹300' }));
    expect(await within(panel).findByRole('status')).toHaveTextContent(
      /waiting for the payment provider/,
    );
    expect(screen.queryByText('Rent 2 × Trekking poles')).not.toBeInTheDocument();
  });

  it('shows the gateway error when the payment fails', async () => {
    mockApi();
    mockRazorpay('fail');
    renderPass();

    const panel = await chooseTwoPoles();
    fireEvent.click(within(panel).getByRole('button', { name: 'Pay & add gear · ₹300' }));
    expect(await within(panel).findByRole('alert')).toHaveTextContent('Card declined by bank');
    expect(within(panel).getByRole('button', { name: 'Pay & add gear · ₹300' })).toBeEnabled();
  });

  it.each([
    ['switched off', { settings: { ...SETTINGS, postBookingAddons: { ...ADDONS, enabled: false } } }],
    ['not confirmed', { current: booking({ status: 'PAYMENT_PENDING' }) }],
    [
      'the trek has started',
      {
        current: booking({
          batch: { ...booking().batch, startDate: isoInDays(0), endDate: isoInDays(1) },
        }),
      },
    ],
  ])('is hidden when %s', async (_case, options: MockOptions) => {
    mockApi(options);
    renderPass();
    await screen.findByText('RE-GEAR0001');
    await waitFor(() =>
      expect(
        screen.queryByRole('region', { name: 'Add gear to your trip' }),
      ).not.toBeInTheDocument(),
    );
  });
});

describe('admin gear-after-booking settings', () => {
  it('requires the text fields and saves the toggle', async () => {
    expect(normalizePostBookingAddons({ ...ADDONS, payLabel: ' ' }).error).toBe(
      'Pay button label cannot be blank.',
    );
    expect(normalizePostBookingAddons({ ...ADDONS, description: '' }).error).toBeNull();

    const settings = {
      id: 1,
      siteTitle: 'Raw Escape',
      tagline: '',
      logoUrl: null,
      footerSummary: '',
      whatsappUrl: null,
      contactEmail: null,
      contactPhone: null,
      socialLinks: [],
      announcementMessage: null,
      announcementCtaLabel: null,
      announcementCtaHref: null,
      announcementVisible: false,
      heroHeadline: null,
      heroSubheadline: null,
      heroImageUrl: null,
      heroImageAlt: null,
      heroCtaLabel: null,
      heroCtaHref: null,
      sectionsConfig: [],
      socialGallery: null,
      trustBadges: [],
      postBookingAddons: { ...ADDONS, enabled: false },
      updatedAt: '2026-12-10T10:00:00Z',
    } as AdminSettingsRecord;
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      return new Response(JSON.stringify({ ...settings, ...body }), { status: 200 });
    });
    const onSaved = vi.fn();
    render(<AdminSiteSettingsSection settings={settings} getToken={async () => 't'} onSaved={onSaved} />);

    fireEvent.click(screen.getByLabelText(/Let travellers pay for gear after booking/));
    fireEvent.change(screen.getByLabelText('Panel heading'), { target: { value: '  Need  gear? ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Publish Changes' }));

    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    const body = JSON.parse(String(fetchSpy.mock.calls[0][1]?.body)) as {
      postBookingAddons: PostBookingAddons;
    };
    expect(body.postBookingAddons).toEqual({ ...ADDONS, heading: 'Need gear?' });
  });
});
