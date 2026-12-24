import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LEAD_POPUP_STORAGE_KEY, LeadCapturePopup } from '../src/components/leads/LeadCapturePopup';
import { EnquirePage } from '../src/pages/EnquirePage';
import { fetchPublicBrochure } from '../src/services/brochureApi';
import {
  fetchPublicSettings,
  fetchPublicTripDetail,
  fetchPublicTrips,
  submitLead,
} from '../src/services/landingApi';
import type { SiteSettings, TripDetail, TripSummary } from '../src/types/landing';
import { saveBlob } from '../src/utils/download';

vi.mock('../src/services/landingApi', () => ({
  fetchPublicSettings: vi.fn(),
  fetchPublicTrips: vi.fn(),
  fetchPublicTripDetail: vi.fn(),
  submitLead: vi.fn(),
}));
vi.mock('../src/services/brochureApi', () => ({ fetchPublicBrochure: vi.fn() }));
vi.mock('../src/utils/download', () => ({ saveBlob: vi.fn() }));

const SETTINGS = {
  siteTitle: 'Raw Escape',
  tagline: 'Treks',
  footerSummary: '',
  whatsappUrl: 'https://wa.me/919845012345',
  socialLinks: [],
  leadPopupEnabled: true,
  leadPopupDelaySeconds: 6,
  leadPopupBadge: 'Concierge',
  leadPopupTitle: 'Plan your trek with a specialist',
  leadPopupSubtitle: 'We reply on WhatsApp within the hour.',
  leadPopupCtaLabel: 'Call me back',
  enquiryPage: {
    heading: 'Tell us about your trek',
    subtitle: 'Two minutes, then the brochure is yours.',
    submitLabel: 'Unlock brochure & price',
    successHeading: 'You are in!',
    successMessage: 'A trek specialist will message you shortly.',
    brochureCtaLabel: 'Download brochure',
    whatsappCtaLabel: 'Continue to WhatsApp Specialist',
    whatsappMessage: 'Hi, I am {name} and I am interested in {trip}.',
  },
} as SiteSettings;

const TRIP = {
  id: 't1',
  slug: 'kedarkantha',
  title: 'Kedarkantha Trek',
  priceFormatted: '₹9,999',
  basePriceInr: 9999,
} as TripSummary;

const DETAIL = {
  ...TRIP,
  packages: [
    { id: 'p1', name: 'From Dehradun', priceInr: 9999 },
    { id: 'p2', name: 'From Delhi', priceInr: 11999 },
  ],
  batches: [
    { id: 'b1', startDate: '2027-01-10', priceInr: 9999, advanceAmountInr: 2500, seatsLeft: 4 },
  ],
} as unknown as TripDetail;

function renderEnquire(url: string) {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <Routes>
        <Route path="/enquire" element={<EnquirePage />} />
      </Routes>
    </MemoryRouter>,
  );
}

async function fillAndSubmit() {
  fireEvent.change(screen.getByLabelText('Full name'), { target: { value: 'Asha Menon' } });
  fireEvent.change(screen.getByLabelText('WhatsApp number'), { target: { value: '98450 12345' } });
  fireEvent.click(screen.getByLabelText('2–3'));
  fireEvent.click(screen.getByRole('button', { name: 'Unlock brochure & price' }));
}

describe('/enquire qualification funnel', () => {
  beforeEach(() => {
    vi.mocked(fetchPublicSettings).mockResolvedValue(SETTINGS);
    vi.mocked(fetchPublicTrips).mockResolvedValue([TRIP]);
    vi.mocked(fetchPublicTripDetail).mockResolvedValue(DETAIL);
    vi.mocked(submitLead).mockResolvedValue(undefined);
    vi.mocked(fetchPublicBrochure).mockResolvedValue({
      blob: new Blob(['pdf']),
      filename: 'kedarkantha.pdf',
    });
  });
  afterEach(() => vi.clearAllMocks());

  it('tags the lead with the campaign source and preselected trek', async () => {
    renderEnquire('/enquire?source=instagram&trip=kedarkantha');
    await screen.findByRole('heading', { name: 'Tell us about your trek' });
    expect(screen.getByLabelText('Preferred trek')).toHaveValue('kedarkantha');

    await fillAndSubmit();

    await screen.findByTestId('enquire-unlocked');
    expect(submitLead).toHaveBeenCalledWith(
      expect.objectContaining({
        fullName: 'Asha Menon',
        interestedTripSlug: 'kedarkantha',
        groupSize: '2-3',
        sourceChannel: 'ENQUIRE_LINK',
        campaignSource: 'instagram',
      }),
    );
  });

  it('unlocks the price breakdown, brochure and a pre-filled WhatsApp chat', async () => {
    renderEnquire('/enquire?trip=kedarkantha');
    await screen.findByRole('heading', { name: 'Tell us about your trek' });
    await fillAndSubmit();

    const price = await screen.findByTestId('enquire-price');
    expect(price).toHaveTextContent('₹9,999');
    expect(price).toHaveTextContent('From Delhi');
    expect(price).toHaveTextContent('₹2,500');
    expect(screen.getByRole('link', { name: 'Reserve Seats' })).toHaveAttribute('href', '/book/b1');
    expect(screen.getByRole('link', { name: 'View Itinerary' })).toHaveAttribute(
      'href',
      '/destinations/kedarkantha',
    );

    const chat = screen.getByRole('link', { name: /Continue to WhatsApp Specialist/ });
    const href = new URL(chat.getAttribute('href') ?? '');
    expect(href.searchParams.get('text')).toBe(
      'Hi, I am Asha Menon and I am interested in Kedarkantha Trek.',
    );

    fireEvent.click(screen.getByRole('button', { name: /Download brochure/ }));
    await waitFor(() => expect(saveBlob).toHaveBeenCalled());
    expect(fetchPublicBrochure).toHaveBeenCalledWith('kedarkantha', null);
  });

  it('downloads the CMS Top Pick brochure edition when one is set', async () => {
    vi.mocked(fetchPublicSettings).mockResolvedValue({
      ...SETTINGS,
      featuredBrochureTemplate: 'NOMAD_JOURNAL',
    });
    renderEnquire('/enquire?trip=kedarkantha&source=instagram');
    await screen.findByRole('heading', { name: 'Tell us about your trek' });
    await fillAndSubmit();

    fireEvent.click(await screen.findByRole('button', { name: /Download brochure/ }));
    await waitFor(() => expect(saveBlob).toHaveBeenCalled());
    expect(fetchPublicBrochure).toHaveBeenCalledWith('kedarkantha', 'nomad_journal');
  });

  it('ignores unknown sources and blocks spam numbers before sending', async () => {
    renderEnquire('/enquire?source=tiktok');
    await screen.findByRole('heading', { name: 'Tell us about your trek' });
    fireEvent.change(screen.getByLabelText('Full name'), { target: { value: 'Spam' } });
    fireEvent.change(screen.getByLabelText('WhatsApp number'), { target: { value: '9999999999' } });
    fireEvent.click(screen.getByRole('button', { name: 'Unlock brochure & price' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(/real WhatsApp number/);
    expect(submitLead).not.toHaveBeenCalled();
  });
});

describe('LeadCapturePopup', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    setWide(true);
    window.localStorage.clear();
    vi.mocked(submitLead).mockResolvedValue(undefined);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  function setWide(matches: boolean) {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches,
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));
  }

  function renderPopup(settings: SiteSettings = SETTINGS) {
    return render(
      <MemoryRouter initialEntries={['/destinations/kedarkantha']}>
        <LeadCapturePopup settings={settings} tripSlug="kedarkantha" />
      </MemoryRouter>,
    );
  }

  it('opens after the CMS delay and tags the trek being viewed', async () => {
    renderPopup();
    expect(screen.queryByTestId('lead-popup')).not.toBeInTheDocument();
    act(() => vi.advanceTimersByTime(6000));
    expect(screen.getByTestId('lead-popup')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Full name'), { target: { value: 'Asha Menon' } });
    fireEvent.change(screen.getByLabelText('WhatsApp number'), { target: { value: '9845012345' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Call me back' }));
    });

    expect(submitLead).toHaveBeenCalledWith(
      expect.objectContaining({ interestedTripSlug: 'kedarkantha', sourceChannel: 'WEBSITE_POPUP' }),
    );
    expect(screen.getByRole('status')).toHaveTextContent('A trek specialist will message you shortly.');
    expect(window.localStorage.getItem(LEAD_POPUP_STORAGE_KEY)).toBe('submitted');
  });

  it('shows a decorative monogram crest built from the CMS site title', () => {
    renderPopup({ ...SETTINGS, siteTitle: 'raw escape tours' });
    act(() => vi.advanceTimersByTime(6000));
    const crest = screen.getByTestId('lead-popup-crest');
    expect(crest).toHaveAttribute('aria-hidden', 'true');
    expect(crest).toHaveTextContent('RE');
  });

  it('stays away once dismissed', () => {
    const { unmount } = renderPopup();
    act(() => vi.advanceTimersByTime(6000));
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(window.localStorage.getItem(LEAD_POPUP_STORAGE_KEY)).toBe('dismissed');
    unmount();

    renderPopup();
    act(() => vi.advanceTimersByTime(60000));
    expect(screen.queryByTestId('lead-popup')).not.toBeInTheDocument();
  });

  it('starts as a small strip on phones and opens the form only when tapped', () => {
    setWide(false);
    const { unmount } = renderPopup();
    act(() => vi.advanceTimersByTime(6000));
    expect(screen.queryByTestId('lead-popup')).not.toBeInTheDocument();
    const strip = screen.getByTestId('lead-strip');
    fireEvent.click(within(strip).getByRole('button', { name: SETTINGS.leadPopupTitle! }));
    expect(screen.getByTestId('lead-popup')).toBeInTheDocument();
    expect(screen.getByLabelText('Full name')).toHaveFocus();
    unmount();

    renderPopup();
    act(() => vi.advanceTimersByTime(6000));
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(window.localStorage.getItem(LEAD_POPUP_STORAGE_KEY)).toBe('dismissed');
  });

  it('never shows when the CMS switches it off', () => {
    renderPopup({ ...SETTINGS, leadPopupEnabled: false });
    act(() => vi.advanceTimersByTime(60000));
    expect(screen.queryByTestId('lead-popup')).not.toBeInTheDocument();
  });
});
