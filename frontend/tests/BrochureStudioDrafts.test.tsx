import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { vi } from 'vitest';
import { BrochureStudioModal } from '../src/components/admin/BrochureStudioModal';
import type { AdminTrip } from '../src/types/admin';
import type { BrochureDraft } from '../src/types/brochure';
import {
  brochureFormFromRequest,
  buildBrochureRequest,
  completeSectionOrder,
  initialBrochureForm,
} from '../src/utils/brochureForm';

const TRIP = {
  id: 'trip-1',
  slug: 'hampta',
  title: 'Hampta Pass',
  basePriceInr: 15000,
  isPublished: true,
  brochureTheme: 'SIGNATURE_EDITORIAL',
} as unknown as AdminTrip;

const DRAFT: BrochureDraft = {
  id: 'd-1',
  name: 'Menon family',
  config: {
    template: 'signature_editorial',
    preparedFor: 'Anika Menon',
    customPriceInr: 18500,
    showReviews: false,
    sectionOrder: ['investment', 'itinerary'],
  },
  history: [{ version: 2, savedAt: '2026-12-18T10:00:00Z', config: { preparedFor: 'Previous client' } }],
  version: 3,
  updatedByName: 'Priya',
  updatedAt: '2026-12-19T10:00:00Z',
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

function renderStudio(save: (body: Record<string, unknown>) => Response = () => json(DRAFT)) {
  const saves: Array<{ method: string; url: string; body: Record<string, unknown> }> = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = String(input);
    if (url.includes('/brochure-drafts')) {
      if (!init?.method) return json([DRAFT]);
      const body = init.body ? JSON.parse(String(init.body)) : {};
      saves.push({ method: init.method, url, body });
      return init.method === 'DELETE' ? new Response(null, { status: 204 }) : save(body);
    }
    if (url.includes('/brochure-presets')) return json([]);
    if (url.endsWith('/check')) return json({ canExport: true, issues: [], images: [] });
    return new Response('<h1>Preview</h1>');
  });
  const onClose = vi.fn();
  render(<BrochureStudioModal trip={TRIP} getToken={async () => 'tok'} onClose={onClose} />);
  return { saves, onClose };
}

describe('brochure form and drafts', () => {
  it('round-trips everything a draft keeps', () => {
    const form = {
      ...initialBrochureForm(TRIP),
      coverTagline: 'Slow walks',
      customPriceInr: '18500',
      customOriginalPriceInr: '20000',
      groupSize: '6',
      customNote: 'Window seats please',
      accentColorHex: '#B8935A',
      watermarkOpacity: 0.1,
      coverFocalPoint: { x: 0.2, y: 0.7 },
      itineraryDensity: 'compact' as const,
      quoteValidUntil: '2027-01-31',
      batchDates: [{ key: 4, startDate: '2027-06-01', endDate: '2027-06-05', label: 'A' }],
      sectionOrder: completeSectionOrder(['terms', 'stays']),
    };
    form.toggles.showReviews = false;
    const first = buildBrochureRequest(form);
    if (!first.ok) throw new Error('expected a valid form');
    expect(buildBrochureRequest(brochureFormFromRequest(TRIP, first.request))).toEqual(first);
  });

  it('sends a page order only for Signature and only when it was changed', () => {
    const form = initialBrochureForm(TRIP);
    const orderOf = (next: typeof form) => {
      const result = buildBrochureRequest(next);
      return result.ok ? result.request.sectionOrder : 'invalid';
    };
    expect(orderOf(form)).toBeUndefined();
    const moved = { ...form, sectionOrder: completeSectionOrder(['terms']) };
    expect(orderOf(moved)?.[0]).toBe('terms');
    expect(orderOf({ ...moved, template: 'desert_royal' })).toBeUndefined();
  });
});

describe('Brochure Studio drafts', () => {
  afterEach(() => vi.restoreAllMocks());

  it('previews a version locally and restores against the current version only on save', async () => {
    const { saves } = renderStudio(body => json({ ...DRAFT, config: body.config, version: 4 }));
    fireEvent.click(await screen.findByRole('button', { name: 'Open draft Menon family' }));
    fireEvent.click(screen.getByText('Version history'));
    fireEvent.click(screen.getByRole('button', { name: /Preview version 2/ }));
    expect(screen.getByLabelText('Client name')).toHaveValue('Previous client');
    expect(saves).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await screen.findByText('Saved "Menon family".');
    expect(saves[0].body).toMatchObject({ version: 3, config: { preparedFor: 'Previous client' } });
  });

  it('opens a draft, reorders pages, saves with its version and warns before losing work', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const { saves, onClose } = renderStudio((body) =>
      json({ ...DRAFT, config: body.config, version: 4 }),
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Open draft Menon family' }));
    expect(screen.getByLabelText('Client name')).toHaveValue('Anika Menon');
    expect(screen.getByLabelText('Traveller reviews')).not.toBeChecked();
    expect(screen.getByRole('button', { name: 'Save changes' })).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: 'Move Price, dates and reviews down' }));
    const close = screen.getByRole('button', { name: 'Close brochure studio' });
    fireEvent.click(close);
    expect(confirm).toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText('Saved "Menon family".')).toBeInTheDocument();
    expect(saves[0]).toMatchObject({
      method: 'PUT',
      body: { version: 3, config: { preparedFor: 'Anika Menon', customPriceInr: 18500 } },
    });
    expect((saves[0].body.config as BrochureDraft['config']).sectionOrder?.slice(0, 2)).toEqual([
      'itinerary',
      'investment',
    ]);
    fireEvent.click(close);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('keeps the typed work when someone else saved first', async () => {
    renderStudio(() =>
      json(
        {
          error: {
            code: 'conflict',
            message: 'Someone else saved this draft after you opened it.',
          },
        },
        409,
      ),
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Open draft Menon family' }));
    fireEvent.change(screen.getByLabelText('Client name'), { target: { value: 'Anika M' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText(/Someone else saved this draft/)).toBeInTheDocument();
    expect(screen.getByLabelText('Client name')).toHaveValue('Anika M');
  });

  it('will not save invalid work and points at the step to fix', async () => {
    renderStudio();
    await screen.findByText('Menon family');
    fireEvent.change(screen.getByLabelText('Group size'), { target: { value: '0' } });
    expect(screen.getByRole('button', { name: 'Save as new draft' })).toBeDisabled();
    const tabs = within(screen.getByRole('tablist', { name: 'Studio steps' }));
    expect(tabs.getByRole('tab', { name: 'Design' })).toHaveAttribute('aria-selected', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Client and dates' }));
    await waitFor(() =>
      expect(tabs.getByRole('tab', { name: 'Client and dates' })).toHaveAttribute(
        'aria-selected',
        'true',
      ),
    );
  });
});
