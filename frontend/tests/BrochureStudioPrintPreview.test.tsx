import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BrochureStudioModal } from '../src/components/admin/BrochureStudioModal';
import type { AdminTrip } from '../src/types/admin';
import type { BrochureCheckResponse } from '../src/types/brochure';

const pdfjs = vi.hoisted(() => ({ destroy: vi.fn(), cancel: vi.fn(), getPage: vi.fn() }));

vi.mock('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url', () => ({ default: 'worker.js' }));
vi.mock('pdfjs-dist/legacy/build/pdf.mjs', () => ({
  GlobalWorkerOptions: {},
  getDocument: () => ({
    promise: Promise.resolve({ numPages: 3, getPage: pdfjs.getPage }),
    destroy: pdfjs.destroy,
  }),
}));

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
  isPublished: false,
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

let createObjectURL: ReturnType<typeof vi.fn>;
let revokeObjectURL: ReturnType<typeof vi.fn>;
let urlCounter = 0;

beforeEach(() => {
  pdfjs.destroy.mockClear();
  pdfjs.getPage.mockReset();
  pdfjs.getPage.mockImplementation(async () => ({
    getViewport: ({ scale }: { scale: number }) => ({ width: 600 * scale, height: 800 * scale }),
    render: () => ({ promise: Promise.resolve(), cancel: pdfjs.cancel }),
  }));
  urlCounter = 0;
  createObjectURL = vi.fn(() => `blob:pdf-${++urlCounter}`);
  revokeObjectURL = vi.fn();
  Object.defineProperty(URL, 'createObjectURL', { value: createObjectURL, configurable: true });
  Object.defineProperty(URL, 'revokeObjectURL', { value: revokeObjectURL, configurable: true });
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

function mockStudioFetch(checkPayload: BrochureCheckResponse = { issues: [], canExport: true }) {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const url = String(input);
    if (/brochure-(presets|drafts)$/.test(url)) return new Response('[]', { status: 200 });
    if (url.endsWith('/brochure/check')) {
      return new Response(JSON.stringify(checkPayload), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (url.endsWith('/brochure.pdf')) return pdfResponse('netravathi-brochure.pdf');
    return new Response(PREVIEW_HTML, { status: 200 });
  });
}

describe('BrochureStudioModal print preview & checks', () => {
  it('shows draft note and pages through the real PDF in print preview', async () => {
    const fetchSpy = mockStudioFetch();
    const { unmount } = render(
      <BrochureStudioModal trip={TRIP} getToken={async () => 'token'} onClose={vi.fn()} />,
    );

    expect(
      screen.getByText(/Trip not published \(booking link and QR are left out\)/),
    ).toBeInTheDocument();
    await screen.findByTitle('Brochure preview', {}, { timeout: 2000 });

    // No PDF fetched until Print preview is opened.
    expect(
      fetchSpy.mock.calls.filter(([url]) => String(url).endsWith('/brochure.pdf')),
    ).toHaveLength(0);

    fireEvent.click(screen.getByRole('button', { name: 'Print preview' }));

    expect(await screen.findByText('Page 1 of 3')).toBeInTheDocument();
    expect(screen.getByText('1 KB')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open PDF' })).toHaveAttribute('href', 'blob:pdf-1');

    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    expect(screen.getByText('Page 2 of 3')).toBeInTheDocument();
    await waitFor(() => expect(pdfjs.getPage).toHaveBeenLastCalledWith(2));
    expect(screen.getByRole('button', { name: 'Fit width' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
    expect(screen.getByRole('button', { name: 'Fit width' })).toBeEnabled();

    // Editing marks the rendered PDF out of date without triggering another render.
    fireEvent.change(screen.getByLabelText('Client name'), { target: { value: 'Asha' } });
    expect(screen.getByText('Out of date')).toBeInTheDocument();
    expect(
      fetchSpy.mock.calls.filter(([url]) => String(url).endsWith('/brochure.pdf')),
    ).toHaveLength(1);

    // Explicit Refresh replaces and revokes the previous blob URL.
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    await waitFor(() =>
      expect(screen.getByRole('link', { name: 'Open PDF' })).toHaveAttribute('href', 'blob:pdf-2'),
    );
    expect(pdfjs.destroy).toHaveBeenCalled();
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:pdf-1');

    // Unmount revokes the latest blob URL.
    unmount();
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:pdf-2');
  });

  it('reuses a fresh print preview blob when downloading the exact same request', async () => {
    const fetchSpy = mockStudioFetch();
    render(<BrochureStudioModal trip={TRIP} getToken={async () => 'token'} onClose={vi.fn()} />);
    await screen.findByTitle('Brochure preview', {}, { timeout: 2000 });

    fireEvent.click(screen.getByRole('button', { name: 'Print preview' }));
    await screen.findByText('Page 1 of 3');

    const pdfCallsBefore = fetchSpy.mock.calls.filter(([url]) =>
      String(url).endsWith('/brochure.pdf'),
    ).length;
    expect(pdfCallsBefore).toBe(1);

    fireEvent.click(screen.getByRole('button', { name: 'Download PDF' }));
    expect(await screen.findByText('Downloaded netravathi-brochure.pdf.')).toBeInTheDocument();

    const pdfCallsAfter = fetchSpy.mock.calls.filter(([url]) =>
      String(url).endsWith('/brochure.pdf'),
    ).length;
    expect(pdfCallsAfter).toBe(1);
  });

  it('disables Download when a blocking check issue is returned and shows the reason', async () => {
    mockStudioFetch({
      canExport: false,
      issues: [
        {
          code: 'quote_expired',
          severity: 'blocking',
          message: 'Quote validity date is in the past. Update or clear it.',
          section: 'quote',
        },
        {
          code: 'photos_repeat',
          severity: 'suggestion',
          message: 'Add more gallery photos.',
          section: 'photos',
        },
      ],
    });
    render(<BrochureStudioModal trip={TRIP} getToken={async () => 'token'} onClose={vi.fn()} />);

    expect(await screen.findByText('Fix before sending', {}, { timeout: 2000 })).toBeInTheDocument();
    expect(screen.getByText('Ideas')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Download PDF' })).toBeDisabled();
    expect(screen.getByText(/Download disabled: Quote validity date is in the past/)).toBeInTheDocument();
  });

  it('keeps the live preview working when the check request fails', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (/brochure-(presets|drafts)$/.test(url)) return new Response('[]', { status: 200 });
      if (url.endsWith('/brochure/check')) return new Response('Boom', { status: 500 });
      return new Response(PREVIEW_HTML, { status: 200 });
    });
    render(<BrochureStudioModal trip={TRIP} getToken={async () => 'token'} onClose={vi.fn()} />);

    expect(await screen.findByTitle('Brochure preview', {}, { timeout: 2000 })).toBeInTheDocument();
    expect(screen.getByText(/Preflight check unavailable/)).toBeInTheDocument();
  });

  it('keeps the newest PDF when an older request answers late', async () => {
    const waiting: ((value: Response) => void)[] = [];
    const base = mockStudioFetch().getMockImplementation()!;
    vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) =>
      String(input).endsWith('/brochure.pdf')
        ? new Promise<Response>((resolve) => waiting.push(resolve))
        : base(input, init),
    );
    render(<BrochureStudioModal trip={TRIP} getToken={async () => 'token'} onClose={vi.fn()} />);
    await screen.findByTitle('Brochure preview', {}, { timeout: 2000 });
    fireEvent.click(screen.getByRole('button', { name: 'Print preview' }));
    await waitFor(() => expect(waiting).toHaveLength(1));
    fireEvent.change(screen.getByLabelText('Client name'), { target: { value: 'Asha' } });
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    await waitFor(() => expect(waiting).toHaveLength(2));

    waiting[1](pdfResponse('new.pdf'));
    await screen.findByText('Page 1 of 3');
    waiting[0](pdfResponse('old.pdf'));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.queryByText('Out of date')).not.toBeInTheDocument();

    await screen.findByText('Ready to send', {}, { timeout: 2000 });
    fireEvent.click(screen.getByRole('button', { name: 'Download PDF' }));
    expect(await screen.findByText('Downloaded new.pdf.')).toBeInTheDocument();
  });

  it('offers Retry when the PDF cannot be generated', async () => {
    const base = mockStudioFetch().getMockImplementation()!;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) =>
      String(input).endsWith('/brochure.pdf')
        ? new Response('Boom', { status: 500 })
        : base(input, init),
    );
    render(<BrochureStudioModal trip={TRIP} getToken={async () => 'token'} onClose={vi.fn()} />);
    await screen.findByTitle('Brochure preview', {}, { timeout: 2000 });
    fireEvent.click(screen.getByRole('button', { name: 'Print preview' }));
    expect(await screen.findByRole('button', { name: 'Retry' })).toBeEnabled();
    expect(screen.getByRole('alert')).toBeInTheDocument();
  });
});
