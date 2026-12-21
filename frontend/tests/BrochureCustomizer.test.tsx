import { useState } from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TripBrochureCustomizer } from '../src/components/admin/TripBrochureCustomizer';
import { AdminBrochureBrandingFieldset } from '../src/components/admin/AdminBrochureBrandingFieldset';
import { downloadCustomBrochure } from '../src/services/brochureApi';
import type { AdminSettingsPayload, AdminTrip } from '../src/types/admin';
import { initialBrochureForm } from '../src/utils/brochureForm';
import { brochureBrandingPayload } from '../src/utils/brochureBranding';
import {
  EMPTY_BROCHURE_DRAFT,
  EMPTY_HOTEL,
  buildClientQuoteRequest,
  parseBrochureDraft,
  toBrochureDraft,
  type BrochureCustomizerDraft,
} from '../src/utils/brochureCustomizer';
import { saveBlob } from '../src/utils/download';

vi.mock('../src/services/brochureApi', () => ({
  downloadCustomBrochure: vi.fn(),
}));
vi.mock('../src/utils/download', () => ({ saveBlob: vi.fn() }));

const mockedDownload = vi.mocked(downloadCustomBrochure);
const getToken = () => Promise.resolve('token');

function Harness({
  savedSlug = 'kashmir-great-lakes',
  canGenerate = true,
  onDraft,
}: {
  savedSlug?: string | null;
  canGenerate?: boolean;
  onDraft?: (draft: BrochureCustomizerDraft) => void;
}) {
  const [draft, setDraft] = useState<BrochureCustomizerDraft>(EMPTY_BROCHURE_DRAFT);
  return (
    <TripBrochureCustomizer
      draft={draft}
      onChange={(next) => {
        setDraft(next);
        onDraft?.(next);
      }}
      savedSlug={savedSlug}
      canGenerate={canGenerate}
      getToken={getToken}
    />
  );
}

beforeEach(() => {
  mockedDownload.mockReset();
  vi.mocked(saveBlob).mockReset();
  mockedDownload.mockResolvedValue({ blob: new Blob(['%PDF']), filename: 'quote.pdf' });
});

describe('brochure customizer helpers', () => {
  it('drops blank rows, trims values and keeps section toggles', () => {
    const result = parseBrochureDraft({
      ...EMPTY_BROCHURE_DRAFT,
      theme: 'DESERT_ROYAL',
      routeLabel: '  Jaipur → Udaipur ',
      highlights: [
        { icon: 'mountain', label: ' Max Altitude ', value: '1,200 ft ' },
        { icon: 'sun', label: '', value: '' },
      ],
      hotels: [
        { ...EMPTY_HOTEL, city: 'Jaipur', nightsText: '2', propertyName: 'Haveli' },
        EMPTY_HOTEL,
      ],
      sections: { ...EMPTY_BROCHURE_DRAFT.sections, packingList: true },
    });
    expect(result).toEqual({
      ok: true,
      value: {
        brochureTheme: 'DESERT_ROYAL',
        brochureCoverLayout: 'EDITORIAL_COLLAGE',
        routeLabel: 'Jaipur → Udaipur',
        brochureTagline: null,
        tripHighlights: [{ icon: 'mountain', label: 'Max Altitude', value: '1,200 ft' }],
        hotelDetails: [
          expect.objectContaining({
            city: 'Jaipur',
            nights: 2,
            propertyName: 'Haveli',
            disclosure: 'CATEGORY_ONLY',
            displayName: '',
          }),
        ],
        brochureSections: { ...EMPTY_BROCHURE_DRAFT.sections, packingList: true },
      },
    });
  });

  it('rejects half-filled highlights and out-of-range hotel nights', () => {
    expect(
      parseBrochureDraft({
        ...EMPTY_BROCHURE_DRAFT,
        highlights: [{ icon: 'sun', label: 'Best Season', value: '' }],
      }),
    ).toEqual({ ok: false, error: 'Highlight 1 needs both a label and a value.' });
    expect(
      parseBrochureDraft({
        ...EMPTY_BROCHURE_DRAFT,
        hotels: [{ ...EMPTY_HOTEL, city: 'Leh', nightsText: '45' }],
      }),
    ).toEqual({ ok: false, error: 'Hotel 1: nights must be a whole number from 0 to 30.' });
  });

  it('needs a public name before a stay can be named to customers', () => {
    const named = (patch: object) =>
      parseBrochureDraft({
        ...EMPTY_BROCHURE_DRAFT,
        hotels: [{ ...EMPTY_HOTEL, city: 'Leh', propertyName: 'Supplier Camp', ...patch }],
      });
    expect(named({ disclosure: 'CONFIRMED' })).toEqual({
      ok: false,
      error: 'Hotel 1: add the name customers may see, or choose category only.',
    });
    expect(named({ imageUrl: 'http://plain.example/a.jpg' }).ok).toBe(false);
    const saved = named({
      disclosure: 'INDICATIVE',
      displayName: 'Riverside camp',
      amenitiesText: 'Hot water, , Local meals',
    });
    expect(saved.ok && saved.value.hotelDetails[0]).toMatchObject({
      displayName: 'Riverside camp',
      amenities: ['Hot water', 'Local meals'],
      imageUrl: null,
    });
    const reloaded = toBrochureDraft({
      hotelDetails: saved.ok ? saved.value.hotelDetails : [],
    } as unknown as AdminTrip);
    expect(reloaded.hotels[0]).toMatchObject({
      disclosure: 'INDICATIVE',
      amenitiesText: 'Hot water, Local meals',
    });
  });

  it('loads saved trip settings and fills missing section keys with defaults', () => {
    const draft = toBrochureDraft({
      brochureTheme: 'ALPINE_SNOW',
      brochureCoverLayout: 'FULL_BLEED',
      routeLabel: null,
      hotelDetails: [{ city: 'Manali', nights: 3, propertyName: 'Lodge', roomBasis: 'Twin' }],
      brochureSections: { hotels: false } as AdminTrip['brochureSections'],
    } as AdminTrip);
    expect(draft.theme).toBe('ALPINE_SNOW');
    expect(draft.coverLayout).toBe('FULL_BLEED');
    expect(draft.hotels[0].nightsText).toBe('3');
    expect(draft.sections.hotels).toBe(false);
    expect(draft.sections.itinerary).toBe(true);
  });

  it('validates the client quote form', () => {
    const today = '2026-12-10';
    expect(buildClientQuoteRequest({ clientName: ' ', groupSize: '', customPriceInr: '', validUntil: '' }, today)).toEqual({
      ok: false,
      error: 'Enter the client name for the quote.',
    });
    expect(
      buildClientQuoteRequest({ clientName: 'Meera', groupSize: '0', customPriceInr: '', validUntil: '' }, today),
    ).toEqual({ ok: false, error: 'Group size must be 1–500 travellers.' });
    expect(
      buildClientQuoteRequest({ clientName: 'Meera', groupSize: '', customPriceInr: '', validUntil: '2026-12-01' }, today),
    ).toEqual({ ok: false, error: 'The validity date cannot be in the past.' });
    expect(
      buildClientQuoteRequest(
        { clientName: ' Meera Family ', groupSize: '4', customPriceInr: '17500', validUntil: '2027-01-15' },
        today,
      ),
    ).toEqual({
      ok: true,
      value: { preparedFor: 'Meera Family', groupSize: 4, customPriceInr: 17500, quoteValidUntil: '2027-01-15' },
    });
  });

  it('starts the studio from the saved theme and sections', () => {
    const form = initialBrochureForm({
      brochureTheme: 'DESERT_ROYAL',
      brochureSections: {
        highlights: false,
        itinerary: true,
        hotels: true,
        inclusionsExclusions: true,
        packingList: true,
        pricingAndQr: false,
        termsAndCancellation: true,
      },
    });
    expect(form.template).toBe('desert_royal');
    expect(form.toggles.showHighlights).toBe(false);
    expect(form.toggles.showPackingList).toBe(true);
    expect(form.toggles.showBookingQr).toBe(false);
  });
});

describe('<TripBrochureCustomizer>', () => {
  it('is a collapsible section that edits theme, layout, highlights and sections', () => {
    const onDraft = vi.fn();
    render(<Harness onDraft={onDraft} />);
    const section = screen.getByTestId('brochure-customizer');
    expect(section.tagName).toBe('DETAILS');
    expect(within(section).getByText('Brochure & PDF Customizer')).toBeInTheDocument();

    fireEvent.click(screen.getByLabelText(/Desert Royal/));
    expect(onDraft).toHaveBeenLastCalledWith(expect.objectContaining({ theme: 'DESERT_ROYAL' }));

    fireEvent.click(screen.getByLabelText(/Full bleed/));
    expect(onDraft).toHaveBeenLastCalledWith(expect.objectContaining({ coverLayout: 'FULL_BLEED' }));

    fireEvent.click(screen.getByRole('button', { name: '+ Add Highlight' }));
    fireEvent.change(screen.getByLabelText('Highlight 1 icon'), { target: { value: 'users' } });
    fireEvent.change(screen.getByLabelText('Highlight 1 label'), { target: { value: 'Group Size' } });
    expect(onDraft).toHaveBeenLastCalledWith(
      expect.objectContaining({ highlights: [{ icon: 'users', label: 'Group Size', value: '' }] }),
    );

    fireEvent.click(screen.getByRole('button', { name: '+ Add Hotel' }));
    fireEvent.change(screen.getByLabelText('Hotel 1 property name'), { target: { value: 'Pine Lodge' } });
    expect(onDraft.mock.lastCall?.[0].hotels[0].propertyName).toBe('Pine Lodge');

    const packing = screen.getByLabelText('Packing checklist');
    expect(packing).not.toBeChecked();
    fireEvent.click(packing);
    expect(onDraft.mock.lastCall?.[0].sections.packingList).toBe(true);
    fireEvent.click(screen.getByLabelText('Terms & cancellation policy'));
    expect(onDraft.mock.lastCall?.[0].sections.termsAndCancellation).toBe(false);
  });

  it('caps highlights at six', () => {
    render(<Harness />);
    const add = screen.getByRole('button', { name: '+ Add Highlight' });
    for (let i = 0; i < 6; i += 1) fireEvent.click(add);
    expect(add).toBeDisabled();
    expect(screen.getByText('Trip highlights (6/6)')).toBeInTheDocument();
  });

  it('downloads the standard brochure from saved settings', async () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: 'Preview Standard Brochure PDF' }));
    await waitFor(() => expect(saveBlob).toHaveBeenCalled());
    expect(mockedDownload).toHaveBeenCalledWith('token', 'kashmir-great-lakes', {});
    expect(await screen.findByText('Downloaded quote.pdf.')).toBeInTheDocument();
  });

  it('generates a personalised client quote and validates it first', async () => {
    render(<Harness />);
    const generate = screen.getByRole('button', { name: 'Generate Personalized Client Quote PDF' });

    fireEvent.click(generate);
    expect(await screen.findByRole('alert')).toHaveTextContent('Enter the client name for the quote.');
    expect(mockedDownload).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText('Client name'), { target: { value: 'Anika & friends' } });
    fireEvent.change(screen.getByLabelText('Group size'), { target: { value: '6' } });
    fireEvent.change(screen.getByLabelText('Custom price per person (₹)'), { target: { value: '17500' } });
    fireEvent.change(screen.getByLabelText('Valid until'), { target: { value: '2099-01-31' } });
    fireEvent.click(generate);

    await waitFor(() => expect(mockedDownload).toHaveBeenCalledTimes(1));
    expect(mockedDownload).toHaveBeenCalledWith('token', 'kashmir-great-lakes', {
      preparedFor: 'Anika & friends',
      groupSize: 6,
      customPriceInr: 17500,
      quoteValidUntil: '2099-01-31',
    });
  });

  it('shows API errors', async () => {
    mockedDownload.mockRejectedValueOnce(new Error('Too many brochure requests.'));
    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: 'Preview Standard Brochure PDF' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Too many brochure requests.');
  });

  it('disables PDF buttons until the destination is saved', () => {
    render(<Harness savedSlug={null} />);
    expect(screen.getByRole('button', { name: 'Preview Standard Brochure PDF' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Generate Personalized Client Quote PDF' })).toBeDisabled();
    expect(screen.getByText('Save the destination to generate brochure PDFs.')).toBeInTheDocument();
  });

  it('hides PDF actions from admins who cannot generate brochures', () => {
    render(<Harness canGenerate={false} />);
    expect(screen.queryByRole('button', { name: 'Preview Standard Brochure PDF' })).not.toBeInTheDocument();
    expect(screen.getByLabelText(/Emerald Expedition/)).toBeInTheDocument();
  });
});

describe('brochure branding settings', () => {
  it('cleans lines and drops an empty cancellation policy', () => {
    const draft: AdminSettingsPayload = {
      siteTitle: 'Raw Escape',
      brochureTermsAndConditions: [' Carry ID. ', '', 'Advance confirms the seat.'],
      brochureCancellationPolicy: { intro: ' ', items: ['', ' '] },
      brochurePhones: ['+91 98470 00000', ''],
      brochureEmail: ' ',
      brochureWebsite: ' https://rawescape.in ',
      brochureWatermarkOpacity: 0.1,
    } as AdminSettingsPayload;
    expect(brochureBrandingPayload(draft)).toEqual({
      ok: true,
      value: {
        brochureTermsAndConditions: ['Carry ID.', 'Advance confirms the seat.'],
        brochureCancellationPolicy: null,
        brochurePhones: ['+91 98470 00000'],
        brochureEmail: null,
        brochureWebsite: 'https://rawescape.in',
        brochureWatermarkOpacity: 0.1,
        featuredBrochureTemplate: 'EMERALD_EXPEDITION',
        featuredBrochureBadgeLabel: 'Top Pick',
        brochureSectionEnabled: true,
        brochurePickerTemplates: null,
        brochureSectionCopy: null,
        brochurePresentation: null,
      },
    });
    expect(
      brochureBrandingPayload({ ...draft, brochureWebsite: 'http://insecure.example' }),
    ).toEqual({ ok: false, error: 'The brochure website must start with https://.' });
    expect(brochureBrandingPayload({ ...draft, brochurePhones: ['1', '2', '3', '4', '5'] })).toEqual({
      ok: false,
      error: 'Add at most 4 brochure phone numbers.',
    });
  });

  it('edits terms, policy points and watermark opacity', () => {
    const onChange = vi.fn();
    render(
      <AdminBrochureBrandingFieldset
        draft={{ siteTitle: 'Raw Escape', brochureWatermarkOpacity: 0.06 } as AdminSettingsPayload}
        onChange={onChange}
      />,
    );
    fireEvent.change(screen.getByLabelText('Terms & conditions (one per line)'), {
      target: { value: 'Carry ID.\n' },
    });
    expect(onChange).toHaveBeenLastCalledWith({ brochureTermsAndConditions: ['Carry ID.', ''] });

    fireEvent.change(screen.getByLabelText('Cancellation policy points (one per line)'), {
      target: { value: '30+ days: 90%' },
    });
    expect(onChange).toHaveBeenLastCalledWith({
      brochureCancellationPolicy: { intro: '', items: ['30+ days: 90%'] },
    });

    expect(screen.getByText('6%')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/Watermark opacity/), { target: { value: '0.2' } });
    expect(onChange).toHaveBeenLastCalledWith({ brochureWatermarkOpacity: 0.2 });
  });
});
