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
import type { GearItem, SiteSettings, TripBatchCardData, TripDetail } from '../src/types/landing';
import {
  addonsTotal,
  describeGearLine,
  estimateGearAddons,
  gearKey,
  gearSelections,
} from '../src/utils/gear';
import { EMPTY_GEAR_DRAFT, parseGearDrafts, toGearDrafts } from '../src/utils/gearDraft';
import { fillEmergencyContact } from './emergencyContact';

const POLES: GearItem = { id: 'poles', name: 'Trekking poles', rentPriceInr: 150, buyPriceInr: 900 };
const SHOES: GearItem = { id: 'shoes', name: 'Trek shoes', rentPriceInr: 300, notes: 'Sizes 6–11' };
const SOCKS: GearItem = { id: 'socks', name: 'Woollen socks', buyPriceInr: 200 };
const GEAR = [POLES, SHOES, SOCKS];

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
  basePriceInr: 6000,
  priceFormatted: '₹6,000',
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
  gearItems: GEAR,
  batches: [
    {
      id: 'batch-38',
      tripId: 'trip-1',
      batchCode: 'Batch #38',
      startDate: '2026-12-19',
      endDate: '2026-12-20',
      priceInr: 6000,
      priceFormatted: '₹6,000',
      advanceAmountInr: 1500,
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
    priceFormatted: '₹6,000',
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
    publicReference: 'RE-GEAR1234',
    lookupToken: 'token',
    status: 'RESERVED',
    seatCount: 1,
    unitPriceInr: 6000,
    subtotalInr: 6000,
    totalAmountInr: 6300,
    totalFormatted: '₹6,300',
    addonsTotalInr: 300,
    gearAddons: [
      {
        itemId: 'poles',
        name: 'Trekking poles',
        mode: 'RENT',
        quantity: 2,
        unitPriceInr: 150,
        lineTotalInr: 300,
      },
    ],
    currency: 'INR',
    leadName: 'Aarav Menon',
    leadEmail: 'aarav@example.com',
    leadPhone: '+919845000001',
    pickupPoint: null,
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

/** Mirrors the server: fare + undiscounted add-ons; deposit plus add-ons due now. */
function fakeQuote(body: PriceQuoteInput): PriceQuote {
  const lines = estimateGearAddons(GEAR, body.gear ?? []);
  const addons = addonsTotal(lines);
  const fare = 6000 * body.seatCount;
  const deposit = 1500 * body.seatCount;
  return {
    batchId: body.batchId,
    seatCount: body.seatCount,
    unitPriceInr: 6000,
    subtotalInr: fare,
    groupDiscountPercent: null,
    groupDiscountInr: 0,
    groupDiscountMinSeats: null,
    promoCode: null,
    promoDiscountInr: 0,
    promoError: null,
    gearAddons: lines,
    addonsTotalInr: addons,
    fareTotalInr: fare,
    totalInr: fare + addons,
    totalFormatted: `₹${(fare + addons).toLocaleString('en-IN')}`,
    advanceAmountInr: 1500,
    advanceTotalInr: deposit + addons,
    balanceAfterAdvanceInr: fare - deposit,
  };
}

function mockPublicApi() {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = String(input);
    if (url.endsWith('/api/public/settings')) {
      return new Response(JSON.stringify(SETTINGS), { status: 200 });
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

describe('gear helpers', () => {
  it('turns quantities into request lines and estimates add-on totals', () => {
    const selections = gearSelections(GEAR, {
      [gearKey('poles', 'RENT')]: 2,
      [gearKey('poles', 'BUY')]: 0,
      [gearKey('socks', 'BUY')]: 3,
      // Not offered: shoes cannot be bought, unknown items are ignored.
      [gearKey('shoes', 'BUY')]: 1,
      [gearKey('tent', 'RENT')]: 1,
    });
    expect(selections).toEqual([
      { itemId: 'poles', mode: 'RENT', quantity: 2 },
      { itemId: 'socks', mode: 'BUY', quantity: 3 },
    ]);
    const lines = estimateGearAddons(GEAR, selections);
    expect(lines.map((l) => l.lineTotalInr)).toEqual([300, 600]);
    expect(addonsTotal(lines)).toBe(900);
    expect(describeGearLine(lines[0])).toBe('Rent 2 × Trekking poles');
  });

  it('validates rate-card drafts and keeps existing ids', () => {
    const drafts = [...toGearDrafts([SHOES]), { ...EMPTY_GEAR_DRAFT }];
    drafts.push({ ...EMPTY_GEAR_DRAFT, name: ' Rain poncho ', buyPriceInr: '250' });
    expect(parseGearDrafts(drafts)).toEqual({
      ok: true,
      value: [
        { id: 'shoes', name: 'Trek shoes', rentPriceInr: 300, buyPriceInr: null, notes: 'Sizes 6–11' },
        { name: 'Rain poncho', rentPriceInr: null, buyPriceInr: 250, notes: null },
      ],
    });
  });

  it.each([
    [{ rentPriceInr: '100' }, /needs a name/],
    [{ name: 'Poles' }, /rent price, a buy price, or both/],
    [{ name: 'Poles', rentPriceInr: '0' }, /at least ₹1/],
    [{ name: 'Poles', buyPriceInr: '99.5' }, /whole rupees/],
  ])('rejects invalid gear row %#', (fields, message) => {
    const result = parseGearDrafts([{ ...EMPTY_GEAR_DRAFT, ...fields }]);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(message);
  });
});

describe('gear rate card on the trek page', () => {
  it('splits whole-trek rentals from items for purchase', async () => {
    mockPublicApi();
    renderAt('/destinations/netravathi-peak');

    const card = await screen.findByRole('region', { name: 'Gear to Rent or Buy' });
    const rent = within(card).getByRole('group', { name: 'Rent for Entire Trek' });
    const buy = within(card).getByRole('group', { name: 'Available for Purchase' });
    // Poles are offered both ways, so they appear in both lists with each price.
    expect(within(rent).getByTestId('gear-rate-poles-RENT')).toHaveTextContent('₹150');
    expect(within(buy).getByTestId('gear-rate-poles-BUY')).toHaveTextContent('₹900');
    expect(within(rent).getByTestId('gear-rate-shoes-RENT')).toHaveTextContent('Sizes 6–11');
    expect(within(rent).queryByTestId('gear-rate-socks-RENT')).toBeNull();
    expect(within(buy).getByTestId('gear-rate-socks-BUY')).toHaveTextContent('₹200');
    expect(within(buy).queryByTestId('gear-rate-shoes-BUY')).toBeNull();
  });

  it('is hidden for trips without gear', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/api/public/trips/netravathi-peak')) {
        return new Response(JSON.stringify({ ...TRIP, gearItems: [] }), { status: 200 });
      }
      return new Response(JSON.stringify(SETTINGS), { status: 200 });
    });
    renderAt('/destinations/netravathi-peak');
    await screen.findByRole('heading', { name: 'Netravathi Peak Trek' });
    expect(screen.queryByRole('region', { name: 'Gear to Rent or Buy' })).not.toBeInTheDocument();
  });
});

describe('gear add-ons at checkout', () => {
  it('quotes the chosen gear, itemizes it, and adds it to the upfront deposit', async () => {
    const fetchSpy = mockPublicApi();
    renderAt('/book/batch-38');

    const group = await screen.findByRole('group', { name: 'Add Gear (optional)' });
    // Only offered modes get a stepper.
    expect(within(group).queryByRole('button', { name: 'More: Buy Trek shoes' })).toBeNull();

    fireEvent.click(within(group).getByRole('button', { name: 'More: Rent Trekking poles' }));
    fireEvent.click(within(group).getByRole('button', { name: 'More: Rent Trekking poles' }));
    expect(screen.getByTestId('gear-qty-poles:RENT')).toHaveTextContent('2');

    const quoteBodies = () =>
      fetchSpy.mock.calls
        .filter(([url]) => String(url).endsWith('/api/public/pricing/quote'))
        .map(([, init]) => JSON.parse(String(init?.body)) as PriceQuoteInput);
    await waitFor(() =>
      expect(quoteBodies().at(-1)?.gear).toEqual([{ itemId: 'poles', mode: 'RENT', quantity: 2 }]),
    );
    expect(screen.getByTestId('checkout-gear-addons')).toHaveTextContent('Rent 2 × Trekking poles');
    expect(screen.getByTestId('checkout-gear-addons')).toHaveTextContent('₹300');
    await waitFor(() =>
      expect(screen.getByTestId('checkout-total-payable')).toHaveTextContent('₹6,300'),
    );

    fireEvent.click(screen.getByRole('radio', { name: /Pay advance/i }));
    expect(screen.getByTestId('checkout-due-now')).toHaveTextContent('₹1,800');
    expect(screen.getByTestId('checkout-balance-later')).toHaveTextContent('₹4,500');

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

    await screen.findByText('Complete Payment for RE-GEAR1234');
    const reserveCall = fetchSpy.mock.calls.find(
      ([url, init]) => String(url).endsWith('/api/public/bookings') && init?.method === 'POST',
    );
    expect(JSON.parse(String(reserveCall?.[1]?.body))).toMatchObject({
      gear: [{ itemId: 'poles', mode: 'RENT', quantity: 2 }],
      paymentOption: 'ADVANCE',
    });
  });

  it('removes a line when its quantity returns to zero', async () => {
    const fetchSpy = mockPublicApi();
    renderAt('/book/batch-38');
    const group = await screen.findByRole('group', { name: 'Add Gear (optional)' });

    fireEvent.click(within(group).getByRole('button', { name: 'More: Buy Woollen socks' }));
    expect(await screen.findByTestId('checkout-gear-addons')).toHaveTextContent('Buy 1 × Woollen socks');
    fireEvent.click(within(group).getByRole('button', { name: 'Fewer: Buy Woollen socks' }));
    expect(screen.queryByTestId('checkout-gear-addons')).not.toBeInTheDocument();
    await waitFor(() => {
      const last = fetchSpy.mock.calls
        .filter(([url]) => String(url).endsWith('/api/public/pricing/quote'))
        .at(-1);
      expect(JSON.parse(String(last?.[1]?.body)).gear).toEqual([]);
    });
  });
});

describe('gear on the booking pass', () => {
  it('lists each add-on line', () => {
    render(
      <MemoryRouter>
        <BookingPassCard booking={reservation()} />
      </MemoryRouter>,
    );
    expect(screen.getByTestId('pass-gear')).toHaveTextContent('Rent 2 × Trekking poles');
    expect(screen.getByTestId('pass-gear')).toHaveTextContent('₹300');
  });

  it('omits the section without add-ons', () => {
    render(
      <MemoryRouter>
        <BookingPassCard booking={reservation({ gearAddons: [], addonsTotalInr: 0 })} />
      </MemoryRouter>,
    );
    expect(screen.queryByTestId('pass-gear')).not.toBeInTheDocument();
  });
});

describe('admin gear editor', () => {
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
    gearItems: [POLES],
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

  it('prefills the rate card, adds an item, and saves it with existing ids', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      return new Response(JSON.stringify({ ...ADMIN_TRIP, ...body }), { status: 200 });
    });
    const onTripsChange = renderCatalog();

    expect(await screen.findByLabelText('Gear item 1 name')).toHaveValue('Trekking poles');
    fireEvent.click(screen.getByRole('button', { name: '+ Add Gear Item' }));
    fireEvent.change(screen.getByLabelText('Gear item 2 name'), { target: { value: 'Rain poncho' } });
    fireEvent.change(screen.getByLabelText('Gear item 2 buy price (₹)'), { target: { value: '250' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Destination' }));

    await waitFor(() => expect(onTripsChange).toHaveBeenCalled());
    const patch = fetchSpy.mock.calls.find(([, init]) => init?.method === 'PATCH');
    const body = JSON.parse(String(patch?.[1]?.body)) as { gearItems: Array<Record<string, unknown>> };
    expect(body.gearItems).toEqual([
      { id: 'poles', name: 'Trekking poles', rentPriceInr: 150, buyPriceInr: 900, notes: null },
      { name: 'Rain poncho', rentPriceInr: null, buyPriceInr: 250, notes: null },
    ]);
  });

  it('blocks saving an item without any price', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    renderCatalog();

    fireEvent.change(await screen.findByLabelText('Gear item 1 rent price (₹)'), { target: { value: '' } });
    fireEvent.change(screen.getByLabelText('Gear item 1 buy price (₹)'), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Destination' }));

    expect(await screen.findByText(/Gear item 1 needs a rent price/)).toBeInTheDocument();
    expect(fetchSpy.mock.calls.some(([, init]) => init?.method === 'PATCH')).toBe(false);
  });
});
