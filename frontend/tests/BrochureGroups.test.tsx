import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BrochureStudioModal } from '../src/components/admin/BrochureStudioModal';
import type { AdminTrip } from '../src/types/admin';
import {
  brochureFormFromRequest,
  buildBrochureRequest,
  initialBrochureForm,
  withAudience,
} from '../src/utils/brochureForm';

const TRIP = {
  id: 'trip-1',
  slug: 'hampta',
  title: 'Hampta Pass',
  basePriceInr: 15000,
  isPublished: true,
  brochureTheme: 'SIGNATURE_EDITORIAL',
} as unknown as AdminTrip;

const tier = (key: number, minPeople: string, priceInr: string) => ({ key, minPeople, priceInr });

describe('group brochures', () => {
  afterEach(() => vi.restoreAllMocks());

  it('round-trips the client type, logo and prices', () => {
    const form = {
      ...withAudience(initialBrochureForm(TRIP), 'college'),
      clientLogoUrl: 'https://cdn.example.com/college.png',
      groupSize: '220',
      priceTiers: [tier(1, '100', '3000'), tier(2, '200', '2800')],
    };
    const first = buildBrochureRequest(form);
    if (!first.ok) throw new Error('expected a valid form');
    expect(first.request).toMatchObject({ audience: 'college', showBatches: false });
    expect(buildBrochureRequest(brochureFormFromRequest(TRIP, first.request))).toEqual(first);
  });

  it.each([
    [{ customPriceInr: '2500' }, 'Use either one quoted price or group prices, not both.'],
    [{ groupSize: '20' }, 'The group is smaller than the first group price.'],
    [{ priceTiers: [tier(1, '200', '1'), tier(2, '100', '1')] }, 'List group sizes from smallest to largest.'],
    [{ priceTiers: [tier(1, '100', '')] }, 'Each group price needs a group size and a whole rupee amount.'],
  ])('explains contradictory prices %#', (change, message) => {
    const result = buildBrochureRequest({
      ...initialBrochureForm(TRIP),
      priceTiers: [tier(1, '100', '3000')],
      ...change,
    });
    expect(result.ok ? null : result.errors.priceTiers).toBe(message);
  });

  it('keeps a manual choice about dates when moving between two group types', () => {
    const college = withAudience(initialBrochureForm(TRIP), 'college');
    const shown = { ...college, toggles: { ...college.toggles, showBatches: true } };
    expect(withAudience(shown, 'corporate').toggles.showBatches).toBe(true);
    expect(withAudience(college, 'retail').toggles.showBatches).toBe(true);
  });

  it('sends the chosen audience and prices to the preview', async () => {
    const previews: Array<Record<string, unknown>> = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/preview')) previews.push(JSON.parse(String(init?.body)));
      if (url.endsWith('/check')) {
        return new Response(JSON.stringify({ canExport: true, issues: [], images: [] }));
      }
      if (url.includes('/brochure-')) return new Response('[]');
      return new Response('<h1>Preview</h1>');
    });
    render(<BrochureStudioModal trip={TRIP} getToken={async () => 'tok'} onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole('tab', { name: /client/i }));
    fireEvent.click(screen.getByRole('radio', { name: 'College' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add a group price' }));
    fireEvent.change(screen.getByLabelText('Group price 1: people from'), {
      target: { value: '100' },
    });
    fireEvent.change(screen.getByLabelText('Group price 1: rupees per person'), {
      target: { value: '3000' },
    });
    await waitFor(() =>
      expect(previews.at(-1)).toMatchObject({
        audience: 'college',
        priceTiers: [{ minPeople: 100, priceInr: 3000 }],
      }),
    );
  });
});
