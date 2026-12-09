import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MotionConfig } from 'framer-motion';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AdminSiteSettingsSection } from '../src/components/admin/AdminSiteSettingsSection';
import { TrekDetailPage } from '../src/pages/TrekDetailPage';
import type { AdminSettingsRecord } from '../src/types/admin';
import type { PriceQuote, PriceQuoteInput } from '../src/types/booking';
import type { BatchAvailability, CostSplitter, SiteSettings, TripDetail } from '../src/types/landing';
import {
  gearParam,
  groupCheckoutPath,
  parseGearParam,
  parseTravellersParam,
  shareQuoteUrl,
  splitAmount,
} from '../src/utils/costSplit';
import { normalizeCostSplitter } from '../src/utils/costSplitterDraft';

const SPLITTER: CostSplitter = {
  enabled: true,
  openLabel: 'Split Cost with Friends',
  heading: 'Split the cost with friends',
  intro: 'See what each person pays.',
  perPersonLabel: 'Each person pays',
  copyLabel: 'Copy quote link',
  copiedMessage: 'Link copied.',
  whatsappLabel: 'Share on WhatsApp',
  shareIntro: "Here's our trek plan:",
  bookLabel: 'Book for the group',
  note: 'Live prices.',
};

const GEAR = [
  { id: 'poles', name: 'Trekking poles', rentPriceInr: 150, buyPriceInr: null },
  { id: 'spikes', name: 'Microspikes', rentPriceInr: 200, buyPriceInr: 900 },
];

function batch(id: string, startDate: string, seatsLeft = 10): BatchAvailability {
  return {
    id,
    tripId: 'trip-1',
    batchCode: `Batch ${id}`,
    startDate,
    endDate: startDate,
    priceInr: 4999,
    priceFormatted: '₹4,999',
    totalSeats: 20,
    bookedSeats: 0,
    reservedSeats: 0,
    seatsFilled: 20 - seatsLeft,
    seatsLeft,
    status: 'OPEN',
  } as BatchAvailability;
}

const TRIP = {
  id: 'trip-1',
  slug: 'kedarkantha',
  title: 'Kedarkantha Trek',
  locationSummary: 'Sankri',
  durationLabel: '5D/4N',
  difficulty: 'Moderate',
  shortDescription: 'Winter summit.',
  description: null,
  basePriceInr: 4999,
  priceFormatted: '₹4,999',
  coverImageUrl: 'https://example.com/k.jpg',
  coverImageAlt: 'Kedarkantha',
  isFeatured: false,
  categories: [],
  upcomingBatchesCount: 2,
  nextBatchDate: null,
  galleryImages: [],
  itinerary: [],
  inclusions: [],
  exclusions: [],
  pickupPoints: [],
  packages: [
    { id: 'dehradun', name: 'From Dehradun', priceInr: 5999 },
    { id: 'sankri', name: 'From Sankri', priceInr: 4999 },
  ],
  gearItems: GEAR,
  batches: [batch('b1', '2027-01-10'), batch('b2', '2027-01-17', 3)],
} as TripDetail;

const SETTINGS: SiteSettings = {
  siteTitle: 'Raw Escape',
  tagline: '',
  footerSummary: '',
  whatsappUrl: null,
  socialLinks: [],
  costSplitter: SPLITTER,
};

function quoteFor(input: PriceQuoteInput): PriceQuote {
  const unit = input.packageId === 'dehradun' ? 5999 : 4999;
  const subtotal = unit * input.seatCount;
  const addons = (input.gear ?? []).reduce(
    (sum, line) => sum + line.quantity * (line.itemId === 'poles' ? 150 : 200),
    0,
  );
  return {
    batchId: input.batchId,
    seatCount: input.seatCount,
    packageId: input.packageId,
    packageName: input.packageId === 'dehradun' ? 'From Dehradun' : 'From Sankri',
    unitPriceInr: unit,
    subtotalInr: subtotal,
    groupDiscountPercent: null,
    groupDiscountInr: 0,
    groupDiscountMinSeats: null,
    promoCode: null,
    promoDiscountInr: 0,
    promoError: null,
    addonsTotalInr: addons,
    totalInr: subtotal + addons,
    totalFormatted: '',
  };
}

function renderTrek(path: string, settings: SiteSettings = SETTINGS, quoteOk = true) {
  const quotes: PriceQuoteInput[] = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = String(input);
    if (url.includes('/pricing/quote')) {
      const body = JSON.parse(String(init?.body)) as PriceQuoteInput;
      quotes.push(body);
      return quoteOk
        ? new Response(JSON.stringify(quoteFor(body)), { status: 200 })
        : new Response('{}', { status: 500 });
    }
    if (url.includes('/api/public/trips/kedarkantha')) {
      return new Response(JSON.stringify(TRIP), { status: 200 });
    }
    if (url.includes('/faqs') || url.includes('/batches')) {
      return new Response('[]', { status: 200 });
    }
    return new Response(JSON.stringify(settings), { status: 200 });
  });
  render(
    <MotionConfig reducedMotion="always">
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/destinations/:slug" element={<TrekDetailPage />} />
        </Routes>
      </MemoryRouter>
    </MotionConfig>,
  );
  return quotes;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('cost split helpers', () => {
  it('reads group size and gear from a share link, ignoring junk', () => {
    expect(parseTravellersParam('4')).toBe(4);
    expect(parseTravellersParam('99')).toBe(20);
    expect(parseTravellersParam('0')).toBe(1);
    expect(parseTravellersParam('four')).toBeNull();
    // Unknown items, modes the item is not offered in and bad numbers are dropped;
    // quantities are capped at 20.
    expect(
      parseGearParam('poles:RENT:2,poles:BUY:1,ghost:RENT:1,spikes:RENT:x,spikes:BUY:30', GEAR),
    ).toEqual({ 'poles:RENT': 2, 'spikes:BUY': 20 });
    expect(parseGearParam('spikes:BUY:1', GEAR)).toEqual({ 'spikes:BUY': 1 });
    expect(gearParam({ 'poles:RENT': 2, 'spikes:BUY': 0 })).toBe('poles:RENT:2');
    expect(gearParam({})).toBeNull();
  });

  it('builds share and checkout links', () => {
    const params = { batchId: 'b2', packageId: 'sankri', travellers: 4, gear: { 'poles:RENT': 2 } };
    expect(shareQuoteUrl('https://rawescape.in', 'kedarkantha', params)).toBe(
      'https://rawescape.in/destinations/kedarkantha?batch=b2&package=sankri&travellers=4&gear=poles%3ARENT%3A2&split=1',
    );
    expect(groupCheckoutPath('b2', params)).toBe('/book/b2?package=sankri&seats=4&gear=poles%3ARENT%3A2');
    expect(groupCheckoutPath('b2', { packageId: null, travellers: 1, gear: {} })).toBe('/book/b2');
  });

  it('splits whole rupees so the shares add up to the total', () => {
    expect(splitAmount(20000, 4)).toEqual({ each: 5000, extraCount: 0 });
    expect(splitAmount(10001, 3)).toEqual({ each: 3333, extraCount: 2 });
  });

  it('trims the drawer text and rejects blank labels', () => {
    expect(normalizeCostSplitter({ ...SPLITTER, openLabel: '  Split   it ' }).value?.openLabel).toBe('Split it');
    expect(normalizeCostSplitter({ ...SPLITTER, bookLabel: ' ' }).error).toContain('Book button label');
    expect(normalizeCostSplitter({ ...SPLITTER, note: '' }).error).toBeNull();
  });
});

describe('cost splitter on the trek page', () => {
  it('opens from a shared link with the same choices and splits the live quote', async () => {
    const quotes = renderTrek(
      '/destinations/kedarkantha?batch=b2&package=dehradun&travellers=3&gear=poles:RENT:2&split=1',
    );
    const dialog = await screen.findByRole('dialog', { name: SPLITTER.heading });
    expect(within(dialog).getByTestId('split-travellers')).toHaveTextContent('3');
    expect(within(dialog).getByLabelText('Departure')).toHaveValue('b2');
    expect(within(dialog).getByLabelText('Package')).toHaveValue('dehradun');

    // 3 × 5,999 + 2 × 150 = 18,297 → 6,099 each.
    const perPerson = await within(dialog).findByTestId('split-per-person');
    expect(perPerson).toHaveTextContent('₹6,099');
    expect(quotes.at(-1)).toEqual({
      batchId: 'b2',
      seatCount: 3,
      promoCode: null,
      packageId: 'dehradun',
      gear: [{ itemId: 'poles', mode: 'RENT', quantity: 2 }],
    });
    expect(within(dialog).getByRole('link', { name: SPLITTER.bookLabel })).toHaveAttribute(
      'href',
      '/book/b2?package=dehradun&seats=3&gear=poles%3ARENT%3A2',
    );
  });

  it('updates the split, notes the odd rupees, and copies the quote link', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    renderTrek('/destinations/kedarkantha');

    fireEvent.click(await screen.findByRole('button', { name: SPLITTER.openLabel }));
    const dialog = screen.getByRole('dialog', { name: SPLITTER.heading });
    fireEvent.change(within(dialog).getByLabelText('Package'), { target: { value: 'sankri' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'More people' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'More people' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'More: Rent Trekking poles' }));

    // 3 × 4,999 + 150 = 15,147 → 5,049 each, nothing left over.
    await waitFor(() =>
      expect(within(dialog).getByTestId('split-per-person')).toHaveTextContent('₹5,049'),
    );
    fireEvent.click(within(dialog).getByRole('button', { name: 'More: Rent Trekking poles' }));
    // 15,297 / 3 = 5,099 each.
    await waitFor(() =>
      expect(within(dialog).getByTestId('split-per-person')).toHaveTextContent('₹5,099'),
    );
    fireEvent.click(within(dialog).getByRole('button', { name: 'More: Rent Trekking poles' }));
    // 15,447 / 3 = 5,149 each.
    await waitFor(() =>
      expect(within(dialog).getByTestId('split-per-person')).toHaveTextContent('₹5,149'),
    );

    fireEvent.click(within(dialog).getByRole('button', { name: SPLITTER.copyLabel }));
    expect(await within(dialog).findByRole('status')).toHaveTextContent(SPLITTER.copiedMessage);
    const copied = String(writeText.mock.calls[0][0]);
    expect(copied).toContain('/destinations/kedarkantha?batch=b1&package=sankri&travellers=3');
    expect(copied).toContain('gear=poles%3ARENT%3A3');
    expect(copied).toContain('split=1');

    const whatsapp = within(dialog).getByRole('link', { name: SPLITTER.whatsappLabel });
    const text = decodeURIComponent(whatsapp.getAttribute('href')!.split('text=')[1]);
    expect(text).toContain("Here's our trek plan: Kedarkantha Trek");
    expect(text).toContain('₹5,149 each for 3.');
  });

  it('shows the odd-rupee note when the total does not divide evenly', async () => {
    renderTrek('/destinations/kedarkantha?package=sankri&travellers=3&gear=spikes:RENT:1&split=1');
    // 3 × 4,999 + 200 = 15,197 → 5,065 each, 2 people pay ₹5,066.
    const perPerson = await screen.findByTestId('split-per-person', {}, { timeout: 2000 });
    expect(perPerson).toHaveTextContent('₹5,065');
    expect(perPerson).toHaveTextContent('2 people pay ₹5,066');
  });

  it('warns when the group is bigger than the seats left and hides booking', async () => {
    renderTrek('/destinations/kedarkantha?batch=b2&travellers=5&split=1');
    const dialog = await screen.findByRole('dialog', { name: SPLITTER.heading });
    expect(within(dialog).getByRole('alert')).toHaveTextContent('Only 3 seats are left');
    expect(within(dialog).queryByRole('link', { name: SPLITTER.bookLabel })).not.toBeInTheDocument();
  });

  it('says so when the quote fails instead of guessing a price', async () => {
    renderTrek('/destinations/kedarkantha?split=1', SETTINGS, false);
    const dialog = await screen.findByRole('dialog', { name: SPLITTER.heading });
    expect(await within(dialog).findByText(/couldn.t price this group/)).toBeInTheDocument();
    expect(within(dialog).queryByTestId('split-per-person')).not.toBeInTheDocument();
  });

  it('hides the splitter when the CMS turns it off', async () => {
    renderTrek('/destinations/kedarkantha?split=1', {
      ...SETTINGS,
      costSplitter: { ...SPLITTER, enabled: false },
    });
    await screen.findByRole('heading', { name: 'Kedarkantha Trek' });
    expect(screen.queryByRole('button', { name: SPLITTER.openLabel })).not.toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});

describe('admin cost splitter settings', () => {
  it('saves the switch and trimmed labels', async () => {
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
      costSplitter: SPLITTER,
      updatedAt: '2026-12-10T10:00:00Z',
    } as AdminSettingsRecord;
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      return new Response(JSON.stringify({ ...settings, ...body }), { status: 200 });
    });
    const onSaved = vi.fn();
    render(<AdminSiteSettingsSection settings={settings} getToken={async () => 't'} onSaved={onSaved} />);

    fireEvent.click(screen.getByLabelText('Show the cost splitter on trek pages'));
    fireEvent.change(screen.getByLabelText('WhatsApp message opening'), {
      target: { value: '  Our   plan: ' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Publish Changes' }));

    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    const body = JSON.parse(String(fetchSpy.mock.calls[0][1]?.body)) as { costSplitter: CostSplitter };
    expect(body.costSplitter).toEqual({ ...SPLITTER, enabled: false, shareIntro: 'Our plan:' });
  });
});
