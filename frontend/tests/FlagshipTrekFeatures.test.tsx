import { fireEvent, render, screen, within } from '@testing-library/react';
import { MotionConfig } from 'framer-motion';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CatalogTripCard } from '../src/components/destinations/CatalogTripCard';
import { GearAddonSelector } from '../src/components/checkout/GearAddonSelector';
import { TrekDetailPage } from '../src/pages/TrekDetailPage';
import type { GearItem, SiteSettings, TripDetail } from '../src/types/landing';
import {
  addonsTotal,
  estimateGearAddons,
  gearItemsForMode,
  gearKey,
  gearSelections,
} from '../src/utils/gear';
import { buildItineraryShareMessage, whatsappShareUrl } from '../src/utils/itineraryShare';
import { addTrekEssentialsHeadings, parsePackingListText } from '../src/utils/packingList';
import { advancePillLabel, effectiveAdvanceInr } from '../src/utils/tripOffer';

const GEAR: GearItem[] = [
  { id: 'jacket', name: 'Jacket', rentPriceInr: 400 },
  { id: 'shoes', name: 'Trekking Shoes', rentPriceInr: 400 },
  { id: 'headlamp', name: 'Headlamp', rentPriceInr: 150 },
  { id: 'gloves', name: 'Gloves', buyPriceInr: 150 },
  { id: 'socks', name: 'Socks', buyPriceInr: 150 },
];

const SETTINGS: SiteSettings = {
  siteTitle: 'Raw Escape',
  tagline: 'Tours & Expeditions',
  footerSummary: 'Raw Escape',
  whatsappUrl: 'https://wa.me/910000000000',
  socialLinks: [],
};

const KEDARKANTHA: TripDetail = {
  id: 'trip-k',
  slug: 'kedarkantha',
  title: 'Kedarkantha Winter Trek',
  locationSummary: 'Sankri, Uttarakhand',
  durationLabel: '4N/5D',
  difficulty: 'Easy to Moderate',
  shortDescription: 'Winter summit.',
  description: null,
  basePriceInr: 4999,
  priceFormatted: '₹4,999',
  originalPriceInr: 6499,
  originalPriceFormatted: '₹6,499',
  advanceAmountInr: 999,
  groupDiscountLabel: 'Group Discount Available',
  reportingTimeLabel: '6:30 AM at Prince Chowk, near Dehradun Railway Station',
  malayalamSummary: 'കേദാർകാന്ത വിന്റർ ട്രെക്ക്\n₹999 അഡ്വാൻസ്',
  coverImageUrl: 'https://example.com/k.jpg',
  coverImageAlt: 'Kedarkantha',
  isFeatured: true,
  categories: [],
  upcomingBatchesCount: 1,
  nextBatchDate: '2026-12-22',
  galleryImages: [],
  itinerary: [
    { day: 1, title: 'Dehradun to Sankri', description: 'Drive.' },
    { day: 2, title: 'Sankri to Juda Ka Talab', description: 'Climb.' },
  ],
  inclusions: ['Sankri cloakroom for extra luggage', 'Oxygen cylinder & pulse oximeter'],
  exclusions: [],
  pickupPoints: [
    { name: 'Prince Chowk, near Dehradun Railway Station', time: '06:30', location: 'Dehradun' },
  ],
  packingList: [
    { category: 'Clothing', items: ['Padded jacket'] },
    { category: 'Footwear', items: ['Trekking shoes'] },
    { category: 'Accessories', items: ['Headlamp'] },
    { category: 'Documents', items: ['Government photo ID'] },
  ],
  packages: [
    {
      id: 'dehradun',
      name: 'Dehradun to Dehradun • 4N/5D',
      priceInr: 4999,
      originalPriceInr: 6499,
    },
    { id: 'delhi', name: 'Delhi to Delhi • 5N/6D', priceInr: 6499 },
    { id: 'kerala', name: 'Kerala to Kerala • 9N/10D', priceInr: 8499 },
  ],
  gearItems: GEAR,
  batches: [
    {
      id: 'batch-14',
      tripId: 'trip-k',
      batchCode: 'Batch #14',
      startDate: '2026-12-22',
      endDate: '2026-12-26',
      priceInr: 4999,
      priceFormatted: '₹4,999',
      totalSeats: 20,
      bookedSeats: 13,
      reservedSeats: 0,
      seatsFilled: 13,
      seatsLeft: 7,
      status: 'OPEN',
    },
  ],
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe('effectiveAdvanceInr (origin tiers and trip default)', () => {
  it('prefers the package, then the batch, then the trip default', () => {
    const trip = { advanceAmountInr: 999 };
    expect(effectiveAdvanceInr({ pkg: { advanceAmountInr: 1500 }, batch: { advanceAmountInr: 800 }, trip }, 8499)).toBe(1500);
    expect(effectiveAdvanceInr({ pkg: { advanceAmountInr: null }, batch: { advanceAmountInr: 800 }, trip }, 8499)).toBe(800);
    expect(effectiveAdvanceInr({ pkg: { advanceAmountInr: null }, batch: { advanceAmountInr: null }, trip }, 6499)).toBe(999);
    expect(effectiveAdvanceInr({}, 6499)).toBeNull();
  });

  it('drops an advance that is not below the per-seat price', () => {
    expect(effectiveAdvanceInr({ trip: { advanceAmountInr: 1000 } }, 1000)).toBeNull();
    expect(effectiveAdvanceInr({ trip: { advanceAmountInr: 1000 } }, 999)).toBeNull();
  });

  it('labels the advance pill', () => {
    expect(advancePillLabel(1000)).toBe('Reserve with ₹1,000 advance • Balance at camp');
  });
});

describe('RENT / PURCHASE gear', () => {
  it('splits the rate card by mode and totals both kinds together', () => {
    expect(gearItemsForMode(GEAR, 'RENT').map((g) => g.id)).toEqual(['jacket', 'shoes', 'headlamp']);
    expect(gearItemsForMode(GEAR, 'BUY').map((g) => g.id)).toEqual(['gloves', 'socks']);

    const selections = gearSelections(GEAR, {
      [gearKey('jacket', 'RENT')]: 2,
      [gearKey('headlamp', 'RENT')]: 1,
      [gearKey('gloves', 'BUY')]: 2,
      // Not offered for purchase: ignored.
      [gearKey('jacket', 'BUY')]: 5,
    });
    const lines = estimateGearAddons(GEAR, selections);
    // 2 × 400 + 1 × 150 rent, 2 × 150 purchase.
    expect(addonsTotal(lines)).toBe(1250);
    expect(lines.map((l) => `${l.mode}:${l.itemId}`)).toEqual(['RENT:jacket', 'RENT:headlamp', 'BUY:gloves']);
  });

  it('renders separate Rent and Purchase groups at checkout', () => {
    const onChange = vi.fn();
    render(<GearAddonSelector items={GEAR} quantities={{}} onChange={onChange} />);
    const rent = screen.getByRole('list', { name: 'Rent for Entire Trek' });
    const buy = screen.getByRole('list', { name: 'Available for Purchase' });
    expect(within(rent).getAllByRole('listitem')).toHaveLength(3);
    expect(within(buy).getAllByRole('listitem')).toHaveLength(2);
    fireEvent.click(within(buy).getByRole('button', { name: 'More: Buy Gloves' }));
    expect(onChange).toHaveBeenCalledWith('gloves:BUY', 1);
  });
});

describe('bilingual WhatsApp itinerary', () => {
  it('formats English CMS details, the advance split and the Malayalam summary', () => {
    const message = buildItineraryShareMessage(KEDARKANTHA, {
      siteTitle: 'Raw Escape',
      pkg: KEDARKANTHA.packages![0],
      unitPriceInr: 4999,
      originalPriceInr: 6499,
      advanceInr: 999,
      pageUrl: 'https://rawescape.in/destinations/kedarkantha',
    });
    expect(message.split('\n')[0]).toBe('*Kedarkantha Winter Trek* | Raw Escape');
    expect(message).toContain('Package: Dehradun to Dehradun • 4N/5D');
    expect(message).toContain('Offer price: ₹4,999 per person (MRP ₹6,499)');
    expect(message).toContain('Reserve with ₹999 advance • Balance ₹4,000 at camp');
    expect(message).toContain('Group Discount Available');
    expect(message).toContain('Reporting: 6:30 AM at Prince Chowk, near Dehradun Railway Station');
    expect(message).toContain('Day 2: Sankri to Juda Ka Talab');
    expect(message).toContain('• Oxygen cylinder & pulse oximeter');
    expect(message).toContain('• Prince Chowk, near Dehradun Railway Station – 06:30 (Dehradun)');
    expect(message).toContain('*മലയാളം*\nകേദാർകാന്ത വിന്റർ ട്രെക്ക്\n₹999 അഡ്വാൻസ്');
    expect(message.endsWith('https://rawescape.in/destinations/kedarkantha')).toBe(true);
  });

  it('omits optional parts that are not configured', () => {
    const message = buildItineraryShareMessage(
      { ...KEDARKANTHA, malayalamSummary: null, groupDiscountLabel: null, reportingTimeLabel: null },
      { unitPriceInr: 4999, originalPriceInr: 4999, advanceInr: null },
    );
    expect(message).not.toContain('മലയാളം');
    expect(message).not.toContain('MRP');
    expect(message).not.toContain('advance');
    expect(message).not.toContain('Reporting');
  });

  it('encodes the message into a recipient-free WhatsApp link', () => {
    const url = whatsappShareUrl('നേത്രാവതി & ₹1,000\nDay 1');
    expect(url.startsWith('https://wa.me/?text=')).toBe(true);
    expect(decodeURIComponent(url.split('text=')[1])).toBe('നേത്രാവതി & ₹1,000\nDay 1');
  });
});

describe('Trek Essentials packing categories', () => {
  it('appends only the missing headings, which then require items', () => {
    const text = addTrekEssentialsHeadings('# Clothing\nFleece');
    expect(text).toBe('# Clothing\nFleece\n# Footwear\n# Accessories\n# Documents\n');
    expect(addTrekEssentialsHeadings(text)).toBe(text);
    const parsed = parsePackingListText(text);
    expect(parsed.ok).toBe(false);
  });
});

describe('trip card offer badges', () => {
  it('shows the struck-through MRP, group discount badge and advance pill', () => {
    render(
      <MemoryRouter>
        <CatalogTripCard trip={KEDARKANTHA} />
      </MemoryRouter>,
    );
    expect(screen.getByTestId('group-discount-badge')).toHaveTextContent('Group Discount Available');
    expect(screen.getByTestId('advance-pill')).toHaveTextContent(
      'Reserve with ₹999 advance • Balance at camp',
    );
    expect(screen.getByText('₹6,499')).toBeInTheDocument();
  });

  it('hides the pills when nothing is configured', () => {
    render(
      <MemoryRouter>
        <CatalogTripCard trip={{ ...KEDARKANTHA, groupDiscountLabel: null, advanceAmountInr: null }} />
      </MemoryRouter>,
    );
    expect(screen.queryByTestId('group-discount-badge')).toBeNull();
    expect(screen.queryByTestId('advance-pill')).toBeNull();
  });
});

describe('trek page origin tiers and sharing', () => {
  function mockApi(trip: TripDetail = KEDARKANTHA) {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/api/public/settings')) {
        return new Response(JSON.stringify(SETTINGS), { status: 200 });
      }
      if (url.includes('/api/public/trips/kedarkantha')) {
        return new Response(JSON.stringify(trip), { status: 200 });
      }
      return new Response(JSON.stringify([]), { status: 200 });
    });
  }

  function renderPage() {
    return render(
      <MotionConfig reducedMotion="user">
        <MemoryRouter initialEntries={['/destinations/kedarkantha']}>
          <Routes>
            <Route path="/destinations/:slug" element={<TrekDetailPage />} />
          </Routes>
        </MemoryRouter>
      </MotionConfig>,
    );
  }

  function shareText(): string {
    const link = screen.getByTestId('itinerary-whatsapp-share');
    return decodeURIComponent(link.getAttribute('href')!.split('text=')[1]);
  }

  it('shares the chosen origin tier in English and Malayalam', async () => {
    mockApi();
    renderPage();
    const link = await screen.findByRole('link', {
      name: 'Share Itinerary on WhatsApp (EN / മലയാളം)',
    });
    expect(link).toHaveAttribute('target', '_blank');
    expect(shareText()).toContain('Package: Dehradun to Dehradun • 4N/5D');
    expect(shareText()).toContain('Balance ₹4,000 at camp');
    expect(screen.getByTestId('advance-pill')).toHaveTextContent('₹999');

    fireEvent.click(screen.getByRole('radio', { name: /Kerala to Kerala/ }));
    expect(shareText()).toContain('Package: Kerala to Kerala • 9N/10D');
    expect(shareText()).toContain('Offer price: ₹8,499 per person');
    expect(shareText()).toContain('Balance ₹7,500 at camp');
    expect(shareText()).toContain('*മലയാളം*');
  });

  it('copies the itinerary when the share link is used', async () => {
    mockApi();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    renderPage();
    const link = await screen.findByTestId('itinerary-whatsapp-share');
    link.addEventListener('click', (e) => e.preventDefault());
    fireEvent.click(link);
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining('*Kedarkantha Winter Trek*'));
    expect(await screen.findByText('Itinerary copied. Opening WhatsApp to share it.')).toBeInTheDocument();
  });

  it('shows the reporting time, grouped gear and the English-only label without a summary', async () => {
    mockApi({ ...KEDARKANTHA, malayalamSummary: null });
    renderPage();
    await screen.findByRole('link', { name: 'Share Itinerary on WhatsApp' });
    expect(screen.getByTestId('reporting-time')).toHaveTextContent(
      'Reporting time: 6:30 AM at Prince Chowk, near Dehradun Railway Station',
    );
    expect(screen.getByRole('group', { name: 'Rent for Entire Trek' })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Available for Purchase' })).toBeInTheDocument();
    expect(screen.getByTestId('group-discount-badge')).toHaveTextContent('Group Discount Available');
  });
});
