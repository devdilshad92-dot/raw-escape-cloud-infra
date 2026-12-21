import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MotionConfig } from 'framer-motion';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AdminCatalogSection } from '../src/components/admin/AdminCatalogSection';
import { BookingPassCard } from '../src/components/booking/BookingPassCard';
import { CheckoutPage } from '../src/pages/CheckoutPage';
import { TrekDetailPage } from '../src/pages/TrekDetailPage';
import type { AdminTrip } from '../src/types/admin';
import type { BookingReservation, PriceQuote, PriceQuoteInput } from '../src/types/booking';
import type { SiteSettings, TripBatchCardData, TripDetail, TripPackage } from '../src/types/landing';
import { EMPTY_PACKAGE_DRAFT, parsePackageDrafts, toPackageDrafts } from '../src/utils/packageDraft';
import {
  cheapestPackage,
  checkoutPath,
  findPackage,
  packagePriceLabels,
  requestedSeats,
} from '../src/utils/tripPackages';
import { fillEmergencyContact } from './emergencyContact';

const KOCHI: TripPackage = {
  id: 'kochi',
  name: 'From Kochi',
  pickupLocation: 'Vyttila Hub',
  priceInr: 3000,
  advanceAmountInr: 1000,
};
const BENGALURU: TripPackage = {
  id: 'bengaluru',
  name: 'From Bengaluru',
  pickupLocation: 'Majestic',
  priceInr: 4000,
  originalPriceInr: 4500,
  notes: 'AC sleeper bus',
};

const SETTINGS: SiteSettings = {
  siteTitle: 'Raw Escape',
  tagline: 'Tours & Expeditions',
  footerSummary: 'Raw Escape',
  whatsappUrl: 'https://wa.me/910000000000',
  socialLinks: [],
};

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
  pickupPoints: [{ name: 'Indiranagar Metro Station', time: '21:30' }],
  packages: [BENGALURU, KOCHI],
  batches: [
    {
      id: 'batch-38',
      tripId: 'trip-1',
      batchCode: 'Batch #38',
      startDate: '2026-12-19',
      endDate: '2026-12-20',
      priceInr: 2599,
      priceFormatted: '₹2,599',
      totalSeats: 20,
      bookedSeats: 4,
      reservedSeats: 0,
      seatsFilled: 4,
      seatsLeft: 16,
      status: 'OPEN',
    },
  ],
};

const BATCH_CARDS: TripBatchCardData[] = [
  {
    id: 'batch-38',
    tripSlug: 'netravathi-peak',
    batchCode: 'Batch #38',
    title: 'Netravathi Peak Trek',
    locationSummary: 'Chikmagalur',
    durationLabel: '2D/1N',
    priceFormatted: '₹2,599',
    seatsLeft: 16,
    seatsFilled: 4,
    totalSeats: 20,
    imageUrl: 'https://example.com/netravathi.jpg',
    imageAlt: 'Netravathi Peak',
    categorySlugs: [],
  },
];

function reservation(overrides: Partial<BookingReservation> = {}): BookingReservation {
  return {
    id: 'bk-1',
    publicReference: 'RE-PKG12345',
    lookupToken: 'token',
    status: 'RESERVED',
    seatCount: 1,
    unitPriceInr: 4000,
    totalAmountInr: 4000,
    totalFormatted: '₹4,000',
    currency: 'INR',
    leadName: 'Aarav Menon',
    leadEmail: 'aarav@example.com',
    leadPhone: '+919845000001',
    pickupPoint: null,
    packageId: 'bengaluru',
    packageName: 'From Bengaluru',
    packagePickupLocation: 'Majestic',
    whatsappOptIn: false,
    reservedUntil: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
    confirmedAt: null,
    cancelledAt: null,
    batch: {
      id: 'batch-38',
      tripSlug: 'netravathi-peak',
      tripTitle: 'Netravathi Peak Trek',
      batchCode: 'Batch #38',
      startDate: '2026-12-19',
      endDate: '2026-12-20',
      locationSummary: 'Chikmagalur',
      durationLabel: '2D/1N',
    },
    travelers: [],
    statusHistory: [],
    ...overrides,
  };
}

function fakeQuote(body: PriceQuoteInput): PriceQuote {
  const pkg = findPackage(TRIP.packages, body.packageId ?? null);
  const unit = pkg?.priceInr ?? 2599;
  const total = unit * body.seatCount;
  return {
    batchId: body.batchId,
    seatCount: body.seatCount,
    packageId: pkg?.id ?? null,
    packageName: pkg?.name ?? null,
    unitPriceInr: unit,
    subtotalInr: total,
    groupDiscountPercent: null,
    groupDiscountInr: 0,
    groupDiscountMinSeats: null,
    promoCode: null,
    promoDiscountInr: 0,
    promoError: null,
    totalInr: total,
    totalFormatted: `₹${total.toLocaleString('en-IN')}`,
    advanceAmountInr: pkg?.advanceAmountInr ?? null,
    advanceTotalInr: pkg?.advanceAmountInr ? pkg.advanceAmountInr * body.seatCount : null,
    balanceAfterAdvanceInr: pkg?.advanceAmountInr
      ? total - pkg.advanceAmountInr * body.seatCount
      : null,
  };
}

function mockPublicApi(settings = SETTINGS) {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = String(input);
    if (url.endsWith('/api/public/settings')) {
      return new Response(JSON.stringify(settings), { status: 200 });
    }
    if (url.includes('/api/public/batches')) {
      return new Response(JSON.stringify(BATCH_CARDS), { status: 200 });
    }
    if (url.includes('/api/public/trips/netravathi-peak')) {
      return new Response(JSON.stringify(TRIP), { status: 200 });
    }
    if (url.endsWith('/api/public/pricing/quote')) {
      const body = JSON.parse(String(init?.body)) as PriceQuoteInput;
      return new Response(JSON.stringify(fakeQuote(body)), { status: 200 });
    }
    if (url.endsWith('/api/public/bookings') && init?.method === 'POST') {
      return new Response(JSON.stringify(reservation()), { status: 201 });
    }
    return new Response(JSON.stringify({ status: 'ok' }), { status: 200 });
  });
}

function renderAt(path: string) {
  return render(
    <MotionConfig reducedMotion="user">
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/destinations/:slug" element={<TrekDetailPage />} />
          <Route path="/book/:batchId" element={<CheckoutPage />} />
        </Routes>
      </MemoryRouter>
    </MotionConfig>,
  );
}

afterEach(() => {
  sessionStorage.clear();
  vi.restoreAllMocks();
});

describe('trip package helpers', () => {
  it('finds, ranks and labels packages', () => {
    expect(cheapestPackage([BENGALURU, KOCHI])?.id).toBe('kochi');
    expect(cheapestPackage([])).toBeNull();
    expect(findPackage([KOCHI], 'kochi')).toBe(KOCHI);
    expect(findPackage([KOCHI], 'goa')).toBeNull();
    expect(findPackage(undefined, 'kochi')).toBeNull();
    expect(packagePriceLabels(BENGALURU)).toEqual({ price: '₹4,000', originalPrice: '₹4,500' });
    expect(packagePriceLabels({ ...KOCHI, originalPriceInr: 3000 }).originalPrice).toBeNull();
    expect(checkoutPath('b-1', 'from kochi')).toBe('/book/b-1?package=from%20kochi');
    expect(checkoutPath('b-1', null)).toBe('/book/b-1');
    expect(checkoutPath('b-1', 'kochi', 3)).toBe('/book/b-1?package=kochi&seats=3');
    expect(checkoutPath('b-1', null, 2)).toBe('/book/b-1?seats=2');
  });

  it('reads the requested seats from a checkout link within the seats left', () => {
    expect(requestedSeats('3', 16)).toBe(3);
    expect(requestedSeats('30', 4)).toBe(4);
    expect(requestedSeats('0', 16)).toBe(1);
    expect(requestedSeats('abc', 16)).toBe(1);
    expect(requestedSeats(null, 16)).toBe(1);
    expect(requestedSeats('2', 0)).toBe(1);
  });

  it('validates package drafts, keeping existing ids and dropping blank rows', () => {
    const drafts = [...toPackageDrafts([KOCHI]), { ...EMPTY_PACKAGE_DRAFT }];
    drafts.push({ ...EMPTY_PACKAGE_DRAFT, name: ' From Mysuru ', priceInr: '3500' });
    expect(parsePackageDrafts(drafts)).toEqual({
      ok: true,
      value: [
        {
          id: 'kochi',
          name: 'From Kochi',
          pickupLocation: 'Vyttila Hub',
          priceInr: 3000,
          originalPriceInr: null,
          advanceAmountInr: 1000,
          notes: null,
        },
        {
          name: 'From Mysuru',
          pickupLocation: null,
          priceInr: 3500,
          originalPriceInr: null,
          advanceAmountInr: null,
          notes: null,
        },
      ],
    });
  });

  it.each([
    [{ priceInr: '3000' }, /needs a name/],
    [{ name: 'Kochi', priceInr: '0' }, /at least ₹1/],
    [{ name: 'Kochi', priceInr: '2999.5' }, /whole rupees/],
    [{ name: 'Kochi', priceInr: '3000', originalPriceInr: '3000' }, /reference price/],
    [{ name: 'Kochi', priceInr: '3000', advanceAmountInr: '3000' }, /less than its price/],
  ])('rejects invalid package %#', (fields, message) => {
    const result = parsePackageDrafts([{ ...EMPTY_PACKAGE_DRAFT, ...fields }]);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(message);
  });
});

describe('package selector on the trek page', () => {
  it.each(['onlineBookingEnabled', 'onlinePaymentsEnabled'])(
    'hides the checkout link when %s is false',
    async (flag) => {
      mockPublicApi({ ...SETTINGS, [flag]: false });
      renderAt('/destinations/netravathi-peak');
      expect((await screen.findAllByText(/paused/i)).length).toBeGreaterThan(0);
      expect(screen.queryByRole('link', { name: 'Book Now' })).not.toBeInTheDocument();
    },
  );

  it('defaults to the cheapest package and carries the choice to price, WhatsApp and checkout', async () => {
    mockPublicApi();
    renderAt('/destinations/netravathi-peak');

    const group = await screen.findByRole('radiogroup', { name: 'Choose Your Package' });
    const kochi = within(group).getByRole('radio', { name: /From Kochi/ });
    expect(kochi).toBeChecked();
    expect(within(screen.getByTestId('package-bengaluru')).getByText('AC sleeper bus')).toBeVisible();

    const reserve = screen.getByRole('link', { name: 'Book Now' });
    expect(reserve).toHaveAttribute('href', '/book/batch-38?package=kochi');
    // The batch card shows the package price, not the batch price.
    expect(screen.getByRole('button', { pressed: true })).toHaveTextContent('₹3,000');

    fireEvent.click(within(group).getByRole('radio', { name: /From Bengaluru/ }));
    expect(screen.getByRole('link', { name: 'Book Now' })).toHaveAttribute(
      'href',
      '/book/batch-38?package=bengaluru',
    );
    expect(screen.getByRole('button', { pressed: true })).toHaveTextContent('₹4,000');
    const ask = screen.getByRole('link', { name: 'Ask on WhatsApp' });
    expect(decodeURIComponent(ask.getAttribute('href') ?? '').replace(/\+/g, ' ')).toContain(
      'with the From Bengaluru package',
    );

    // The group size picked for the enquiry carries to checkout too.
    fireEvent.click(screen.getByRole('button', { name: 'More travellers' }));
    expect(screen.getByRole('link', { name: 'Book Now' })).toHaveAttribute(
      'href',
      '/book/batch-38?package=bengaluru&seats=2',
    );
  });
});

describe('package at checkout', () => {
  it('quotes and reserves with the package from the trek page, and lets it change', async () => {
    const fetchSpy = mockPublicApi();
    renderAt('/book/batch-38?package=bengaluru');

    expect(await screen.findByTestId('checkout-package')).toHaveTextContent(
      'From Bengaluru · Pickup: Majestic',
    );
    expect(screen.getByTestId('checkout-total-payable')).toHaveTextContent('₹4,000');
    const quoteBodies = () =>
      fetchSpy.mock.calls
        .filter(([url]) => String(url).endsWith('/api/public/pricing/quote'))
        .map(([, init]) => JSON.parse(String(init?.body)) as PriceQuoteInput);
    await waitFor(() => expect(quoteBodies().at(-1)?.packageId).toBe('bengaluru'));

    fireEvent.change(screen.getByLabelText('Package'), { target: { value: 'kochi' } });
    await waitFor(() => expect(quoteBodies().at(-1)?.packageId).toBe('kochi'));
    // The package's own pickup replaces the general pickup dropdown.
    expect(screen.getByTestId('checkout-package-pickup')).toHaveTextContent(
      'Vyttila Hub (set by the From Kochi package)',
    );
    expect(screen.queryByLabelText('Pickup Point')).not.toBeInTheDocument();
    expect(await screen.findByTestId('checkout-total-payable')).toHaveTextContent('₹3,000');
    // The Kochi package offers a deposit.
    expect(await screen.findByRole('radio', { name: /Pay advance/i })).toBeInTheDocument();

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

    await screen.findByText('Complete Payment for RE-PKG12345');
    expect(
      screen.queryByRole('link', { name: 'View booking pass (opens in a new tab)' }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: 'View reservation status (opens in a new tab)' }),
    ).toHaveAttribute('href', '/booking/RE-PKG12345?token=token');
    // Inline WhatsApp help sits with the payment actions (the floating pill is hidden on phones).
    expect(screen.getByRole('link', { name: 'Questions? WhatsApp us' })).toBeInTheDocument();
    const reserveCall = fetchSpy.mock.calls.find(
      ([url, init]) => String(url).endsWith('/api/public/bookings') && init?.method === 'POST',
    );
    expect(JSON.parse(String(reserveCall?.[1]?.body))).toMatchObject({
      packageId: 'kochi',
      pickupPoint: 'Vyttila Hub',
    });
  });

  it('falls back to the cheapest package when the link names an unknown one', async () => {
    mockPublicApi();
    renderAt('/book/batch-38?package=chennai');
    expect(await screen.findByLabelText('Package')).toHaveValue('kochi');
  });

  it('starts with the group size from the trek page', async () => {
    mockPublicApi();
    renderAt('/book/batch-38?package=kochi&seats=3');
    await screen.findByLabelText('Package');
    expect(await screen.findByText('Co-Traveler Details')).toBeInTheDocument();
    expect(screen.getAllByPlaceholderText(/^Participant \d name$/)).toHaveLength(2);
    await waitFor(() =>
      expect(screen.getByTestId('checkout-total-payable')).toHaveTextContent('₹9,000'),
    );
  });

  it('keeps the floating WhatsApp pill off phone-width checkout', async () => {
    mockPublicApi();
    renderAt('/book/batch-38?package=kochi');
    await screen.findByLabelText('Package');
    // The wrapper around the link carries the position and visibility.
    expect(screen.getByRole('link', { name: 'Chat on WhatsApp' }).parentElement).toHaveClass(
      'hidden',
      'md:inline-flex',
    );
  });
});

describe('package on the booking pass', () => {
  it('shows the booked package and its pickup', () => {
    render(
      <MemoryRouter>
        <BookingPassCard booking={reservation()} />
      </MemoryRouter>,
    );
    expect(screen.getByTestId('pass-package')).toHaveTextContent('From Bengaluru');
    expect(screen.getByTestId('pass-pickup')).toHaveTextContent('Majestic');
  });

  it("shows the package's pickup over a mismatched general pickup", () => {
    render(
      <MemoryRouter>
        <BookingPassCard
          booking={reservation({ pickupPoint: 'Indiranagar Metro Station • 21:30' })}
        />
      </MemoryRouter>,
    );
    expect(screen.getByTestId('pass-pickup')).toHaveTextContent('Majestic');
    expect(screen.queryByText(/Indiranagar/)).not.toBeInTheDocument();
  });

  it('omits the row for bookings without a package', () => {
    render(
      <MemoryRouter>
        <BookingPassCard booking={reservation({ packageName: null, packagePickupLocation: null })} />
      </MemoryRouter>,
    );
    expect(screen.queryByTestId('pass-package')).not.toBeInTheDocument();
  });
});

describe('admin package editor', () => {
  const ADMIN_TRIP: AdminTrip = {
    id: 'trip-1',
    slug: 'draft-trek',
    title: 'Draft Trek',
    locationSummary: 'Wayanad',
    durationLabel: '2D/1N',
    difficulty: 'Moderate',
    shortDescription: null,
    description: null,
    basePriceInr: 2599,
    originalPriceInr: null,
    packages: [KOCHI],
    coverImageUrl: 'https://cdn.example.com/cover.jpg',
    coverImageAlt: 'Cover',
    categoryIds: [],
    isFeatured: false,
    isPublished: false,
    createdAt: '2026-12-08T10:00:00Z',
    updatedAt: '2026-12-08T10:00:00Z',
  };

  function renderCatalog(onTripsChange = vi.fn()) {
    render(
      <AdminCatalogSection
        categories={[]}
        trips={[ADMIN_TRIP]}
        canManageCategories
        canManageTrips
        getToken={async () => 'token'}
        onCategoriesChange={vi.fn()}
        onTripsChange={onTripsChange}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    return onTripsChange;
  }

  it('prefills packages, adds one, and saves the whole list with existing ids', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      return new Response(JSON.stringify({ ...ADMIN_TRIP, ...body }), { status: 200 });
    });
    const onTripsChange = renderCatalog();

    expect(await screen.findByLabelText('Package 1 name')).toHaveValue('From Kochi');
    expect(screen.getByLabelText('Package 1 advance per seat (₹)')).toHaveValue(1000);

    fireEvent.click(screen.getByRole('button', { name: '+ Add Package' }));
    fireEvent.change(screen.getByLabelText('Package 2 name'), { target: { value: 'From Bengaluru' } });
    fireEvent.change(screen.getByLabelText('Package 2 price per seat (₹)'), {
      target: { value: '4000' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save Destination' }));

    await waitFor(() => expect(onTripsChange).toHaveBeenCalled());
    const patch = fetchSpy.mock.calls.find(([, init]) => init?.method === 'PATCH');
    const body = JSON.parse(String(patch?.[1]?.body)) as { packages: Array<Record<string, unknown>> };
    expect(body.packages).toHaveLength(2);
    expect(body.packages[0]).toMatchObject({ id: 'kochi', priceInr: 3000, advanceAmountInr: 1000 });
    expect(body.packages[1]).toMatchObject({ name: 'From Bengaluru', priceInr: 4000 });
    expect(body.packages[1]).not.toHaveProperty('id');
  });

  it('blocks saving an invalid package', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    renderCatalog();

    fireEvent.change(await screen.findByLabelText('Package 1 advance per seat (₹)'), {
      target: { value: '3000' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save Destination' }));

    expect(await screen.findByText(/Package 1 advance must be/)).toBeInTheDocument();
    expect(fetchSpy.mock.calls.some(([, init]) => init?.method === 'PATCH')).toBe(false);
  });
});
