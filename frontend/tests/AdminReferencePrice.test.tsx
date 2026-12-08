import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AdminBatchesSection } from '../src/components/admin/AdminBatchesSection';
import type { AdminBatch, AdminTrip } from '../src/types/admin';
import { parseReferencePrice } from '../src/utils/referencePrice';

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

const BATCH: AdminBatch = {
  id: 'batch-1',
  tripId: 'trip-1',
  batchCode: 'Batch #38',
  startDate: '2026-12-19',
  endDate: '2026-12-20',
  priceInr: 2599,
  originalPriceInr: 2999,
  totalSeats: 20,
  bookedSeats: 14,
  reservedSeats: 2,
  seatsLeft: 4,
  status: 'OPEN',
  isPublished: true,
  createdAt: '2026-12-08T10:00:00Z',
  updatedAt: '2026-12-08T10:00:00Z',
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe('parseReferencePrice', () => {
  it('treats blank as clearing the reference price', () => {
    expect(parseReferencePrice('  ', 2599)).toEqual({ ok: true, value: null });
  });

  it('accepts whole amounts above the selling price', () => {
    expect(parseReferencePrice('2999', 2599)).toEqual({ ok: true, value: 2999 });
  });

  it('rejects amounts at or below the selling price and non-integers', () => {
    expect(parseReferencePrice('2599', 2599).ok).toBe(false);
    expect(parseReferencePrice('1999', 2599).ok).toBe(false);
    expect(parseReferencePrice('2999.5', 2599).ok).toBe(false);
    expect(parseReferencePrice('-1', 0).ok).toBe(false);
  });
});

function renderBatches(onBatchesChange = vi.fn()) {
  render(
    <AdminBatchesSection
      batches={[BATCH]}
      trips={[TRIP]}
      canManageBatches
      getToken={async () => 'token'}
      onBatchesChange={onBatchesChange}
    />,
  );
  return onBatchesChange;
}

describe('AdminBatchesSection reference price', () => {
  it('shows the struck reference price in the batch table', () => {
    renderBatches();

    const struck = screen.getByText((_, el) => el?.tagName === 'S');
    expect(struck).toHaveTextContent('₹2,999');
  });

  it('clears the reference price by sending null when the field is blanked', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      return new Response(JSON.stringify({ ...BATCH, ...body }), { status: 200 });
    });
    const onBatchesChange = renderBatches();

    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    const field = screen.getByLabelText(/Reference \(was\) price — blank clears/);
    expect(field).toHaveValue(2999);
    fireEvent.change(field, { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(onBatchesChange).toHaveBeenCalled());
    const [, init] = fetchSpy.mock.calls[0];
    expect(init?.method).toBe('PATCH');
    expect(JSON.parse(String(init?.body))).toMatchObject({ priceInr: 2599, originalPriceInr: null });
  });

  it('blocks saving a reference price that is not above the selling price', () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    renderBatches();

    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    fireEvent.change(screen.getByLabelText(/Reference \(was\) price — blank clears/), {
      target: { value: '2500' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(screen.getByRole('alert')).toHaveTextContent(
      'Reference price must be higher than the selling price',
    );
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
