import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest';
import { AdminCatalogSection } from '../src/components/admin/AdminCatalogSection';
import { BrochureStudioModal } from '../src/components/admin/BrochureStudioModal';
import { BrochureDownload } from '../src/components/destinations/BrochureDownload';
import type { AdminTrip } from '../src/types/admin';
import { buildBrochureRequest, initialBrochureForm } from '../src/utils/brochureForm';
import { filenameFromContentDisposition } from '../src/utils/download';

const TRIP: AdminTrip = {
  id: 'trip-1',
  slug: 'netravathi-peak',
  title: 'Netravathi Peak Trek',
  locationSummary: 'Chikmagalur',
  durationLabel: '2D/1N',
  difficulty: 'Moderate',
  shortDescription: null,
  description: null,
  basePriceInr: 2599,
  originalPriceInr: null,
  coverImageUrl: 'https://cdn.example.com/cover.jpg',
  coverImageAlt: 'Cover',
  categoryIds: [],
  isFeatured: false,
  isPublished: true,
  createdAt: '2026-12-08T10:00:00Z',
  updatedAt: '2026-12-08T10:00:00Z',
};

const PREVIEW_HTML = '<!DOCTYPE html><html><body><h1>Preview</h1></body></html>';

function pdfResponse(filename: string): Response {
  return new Response(new Blob(['%PDF-1.7'], { type: 'application/pdf' }), {
    status: 200,
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${filename}"`,
    },
  });
}

function errorResponse(status: number, code: string, message: string): Response {
  return new Response(JSON.stringify({ error: { code, message } }), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

let createObjectURL: ReturnType<typeof vi.fn>;

beforeEach(() => {
  createObjectURL = vi.fn(() => 'blob:brochure');
  Object.defineProperty(URL, 'createObjectURL', { value: createObjectURL, configurable: true });
  Object.defineProperty(URL, 'revokeObjectURL', { value: vi.fn(), configurable: true });
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('buildBrochureRequest', () => {
  it('sends only the template and toggles by default', () => {
    const result = buildBrochureRequest(initialBrochureForm());
    expect(result).toEqual({
      ok: true,
      request: {
        template: 'emerald_expedition',
        coverLayout: 'EDITORIAL_COLLAGE',
        exportProfile: 'standard',
        showWatermark: true,
        showHighlights: true,
        showItinerary: true,
        showHotels: true,
        showInclusions: true,
        showPricing: true,
        showTerms: true,
        showPickupPoints: true,
        showPackingList: false,
        showBatches: true,
        showReviews: true,
        showTrustBadges: true,
        showBookingQr: true,
      },
    });
  });

  it('trims overrides, parses whole rupees, and skips blank departure rows', () => {
    const result = buildBrochureRequest({
      ...initialBrochureForm(),
      template: 'alpine_minimal',
      accentColorHex: '#2e8b6a',
      coverImageUrl: ' https://cdn.example.com/c.jpg ',
      preparedFor: '  Team Acme ',
      customPriceInr: '2299',
      customOriginalPriceInr: '2599',
      groupSize: '12',
      customNote: ' Bonfire included. ',
      batchDates: [
        { key: 1, startDate: '2027-01-10', endDate: '2027-01-11', label: ' Republic Day ' },
        { key: 2, startDate: '', endDate: '', label: '' },
      ],
    });
    expect(result.ok && result.request).toMatchObject({
      template: 'alpine_minimal',
      accentColorHex: '#2E8B6A',
      coverImageUrl: 'https://cdn.example.com/c.jpg',
      preparedFor: 'Team Acme',
      customPriceInr: 2299,
      customOriginalPriceInr: 2599,
      groupSize: 12,
      customNote: 'Bonfire included.',
      customBatchDates: [{ startDate: '2027-01-10', endDate: '2027-01-11', label: 'Republic Day' }],
    });
  });

  it.each([
    [{ accentColorHex: 'green' }, 'accentColorHex'],
    [{ coverImageUrl: 'http://cdn.example.com/c.jpg' }, 'coverImageUrl'],
    [{ customPriceInr: '2,299' }, 'customPriceInr'],
    [{ customPriceInr: '2299.50' }, 'customPriceInr'],
    [{ customOriginalPriceInr: '2599' }, 'customOriginalPriceInr'],
    [{ customPriceInr: '2599', customOriginalPriceInr: '2599' }, 'customOriginalPriceInr'],
    [{ groupSize: '0' }, 'groupSize'],
    [{ groupSize: '501' }, 'groupSize'],
    [
      { batchDates: [{ key: 1, startDate: '2027-01-11', endDate: '2027-01-10', label: '' }] },
      'batchDates',
    ],
    [{ batchDates: [{ key: 1, startDate: '2027-01-11', endDate: '', label: '' }] }, 'batchDates'],
  ])('rejects %j', (overrides, field) => {
    const result = buildBrochureRequest({ ...initialBrochureForm(), ...overrides });
    expect(result.ok).toBe(false);
    expect(!result.ok && result.errors[field]).toBeTruthy();
  });
});

describe('filenameFromContentDisposition', () => {
  it('keeps safe characters only and falls back when missing', () => {
    expect(filenameFromContentDisposition('attachment; filename="a-b_1.pdf"', 'x.pdf')).toBe(
      'a-b_1.pdf',
    );
    expect(filenameFromContentDisposition('attachment; filename="../../evil .pdf"', 'x.pdf')).toBe(
      '....evil.pdf',
    );
    expect(filenameFromContentDisposition(null, 'x.pdf')).toBe('x.pdf');
  });
});

describe('BrochureDownload (trek detail)', () => {
  it('downloads the chosen template as a PDF file', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(pdfResponse('netravathi-peak-brochure.pdf'));
    render(<BrochureDownload slug="netravathi-peak" tripTitle="Netravathi Peak Trek" />);

    fireEvent.click(screen.getByLabelText('Midnight Expedition'));
    fireEvent.click(screen.getByRole('button', { name: 'Download Luxury Brochure (PDF)' }));

    await waitFor(() => expect(createObjectURL).toHaveBeenCalledTimes(1));
    expect(String(fetchSpy.mock.calls[0][0])).toBe(
      '/api/public/trips/netravathi-peak/brochure.pdf?template=midnight_expedition&source=selector',
    );
    expect(screen.getByRole('button', { name: 'Download Luxury Brochure (PDF)' })).toBeEnabled();
  });

  it('explains the rate limit without leaking server text', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      errorResponse(429, 'rate_limit_exceeded', 'Too many attempts. Try again later.'),
    );
    render(<BrochureDownload slug="netravathi-peak" tripTitle="Netravathi Peak Trek" />);

    fireEvent.click(screen.getByRole('button', { name: 'Download Luxury Brochure (PDF)' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(/try again in a minute/i);
    expect(createObjectURL).not.toHaveBeenCalled();
  });
});

/** The studio also loads saved style presets when it opens. */
function studioResponse(input: RequestInfo | URL): Response {
  const url = String(input);
  if (/brochure-(presets|drafts)$/.test(url)) return new Response('[]', { status: 200 });
  if (url.endsWith('/brochure/check')) {
    return new Response(JSON.stringify({ issues: [], canExport: true }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }
  return new Response(PREVIEW_HTML, { status: 200 });
}

describe('BrochureStudioModal (admin)', () => {
  function requestsTo(fetchSpy: MockInstance<typeof fetch>, suffix: string) {
    return fetchSpy.mock.calls.filter(([url]) => String(url).endsWith(suffix));
  }

  it('renders a sandboxed live preview and refreshes it when options change', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async (input) => studioResponse(input));
    render(<BrochureStudioModal trip={TRIP} getToken={async () => 'token'} onClose={vi.fn()} />);

    const frame = await screen.findByTitle('Brochure preview', {}, { timeout: 2000 });
    expect(frame).toHaveAttribute('sandbox', '');
    expect(frame).toHaveAttribute('srcdoc', PREVIEW_HTML);

    const [url, init] = requestsTo(fetchSpy, '/brochure/preview')[0];
    expect(String(url)).toBe('/api/admin/trips/trip-1/brochure/preview');
    expect(init?.method).toBe('POST');
    expect((init?.headers as Record<string, string>).Authorization).toBe('Bearer token');
    expect(JSON.parse(String(init?.body))).toMatchObject({ template: 'emerald_expedition' });

    fireEvent.click(screen.getByLabelText(/Alpine Minimal/));
    fireEvent.change(screen.getByLabelText('Group size'), { target: { value: '8' } });
    fireEvent.click(screen.getByLabelText('Traveller reviews'));

    await waitFor(() => expect(requestsTo(fetchSpy, '/brochure/preview')).toHaveLength(2), {
      timeout: 2000,
    });
    const body = JSON.parse(String(requestsTo(fetchSpy, '/brochure/preview')[1][1]?.body));
    expect(body).toMatchObject({ template: 'alpine_minimal', groupSize: 8, showReviews: false });
  });

  it('blocks preview and download while a field is invalid', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async (input) => studioResponse(input));
    render(<BrochureStudioModal trip={TRIP} getToken={async () => 'token'} onClose={vi.fn()} />);
    await screen.findByTitle('Brochure preview', {}, { timeout: 2000 });

    fireEvent.change(screen.getByLabelText('Struck-through price (₹)'), {
      target: { value: '3000' },
    });

    expect(screen.getByText('Set a quoted price first.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Download PDF' })).toBeDisabled();
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 700));
    });
    expect(requestsTo(fetchSpy, '/brochure/preview')).toHaveLength(1);
  });

  it('downloads the customized PDF and reports server errors', async () => {
    let pdfAttempts = 0;
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      if (String(input).endsWith('/brochure.pdf')) {
        pdfAttempts += 1;
        return pdfAttempts === 1
          ? pdfResponse('netravathi-peak-brochure-team-acme.pdf')
          : errorResponse(429, 'rate_limit_exceeded', 'Too many attempts. Try again later.');
      }
      return studioResponse(input);
    });
    render(<BrochureStudioModal trip={TRIP} getToken={async () => 'token'} onClose={vi.fn()} />);

    fireEvent.change(screen.getByLabelText('Client name'), { target: { value: 'Team Acme' } });
    fireEvent.click(screen.getByRole('button', { name: 'Download PDF' }));

    expect(
      await screen.findByText('Downloaded netravathi-peak-brochure-team-acme.pdf.'),
    ).toBeInTheDocument();
    const [, init] = requestsTo(fetchSpy, '/brochure.pdf')[0];
    expect(JSON.parse(String(init?.body))).toMatchObject({ preparedFor: 'Team Acme' });
    expect(createObjectURL).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Download PDF' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Too many attempts');
  });

  it('closes with Escape', () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(
      async (input) => studioResponse(input),
    );
    const onClose = vi.fn();
    render(<BrochureStudioModal trip={TRIP} getToken={async () => 'token'} onClose={onClose} />);

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe('AdminCatalogSection brochure action', () => {
  function renderCatalog(canGenerateBrochures: boolean) {
    return render(
      <AdminCatalogSection
        categories={[]}
        trips={[TRIP]}
        canManageCategories
        canManageTrips
        canGenerateBrochures={canGenerateBrochures}
        getToken={async () => 'token'}
        onCategoriesChange={vi.fn()}
        onTripsChange={vi.fn()}
      />,
    );
  }

  it('opens the studio for the selected trip', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(
      async (input) => studioResponse(input),
    );
    renderCatalog(true);

    fireEvent.click(
      screen.getByRole('button', { name: 'Open brochure studio for "Netravathi Peak Trek"' }),
    );

    const dialog = await screen.findByRole('dialog', { name: 'Brochure Studio' });
    expect(within(dialog).getByText('Netravathi Peak Trek')).toBeInTheDocument();
  });

  it('hides the action without the capability', () => {
    renderCatalog(false);
    expect(screen.queryByRole('button', { name: /brochure studio/i })).not.toBeInTheDocument();
  });
});
