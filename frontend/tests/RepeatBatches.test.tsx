import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { vi } from 'vitest';
import { RepeatBatchDialog } from '../src/components/admin/RepeatBatchDialog';
import type { AdminBatch } from '../src/types/admin';

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

const SOURCE_BATCH: AdminBatch = {
  id: 'batch-src',
  tripId: 'trip-1',
  batchCode: 'NETRA-20990101',
  startDate: '2099-01-01',
  endDate: '2099-01-03',
  priceInr: 2599,
  originalPriceInr: null,
  totalSeats: 20,
  bookedSeats: 5,
  reservedSeats: 0,
  seatsLeft: 15,
  status: 'OPEN',
  isPublished: true,
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
};

describe('RepeatBatchDialog', () => {
  afterEach(() => vi.restoreAllMocks());

  it('previews weekly codes and submits repeat request', async () => {
    const sent: unknown[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/api/admin/batches/repeat') && init?.method === 'POST') {
        sent.push(JSON.parse(String(init.body)));
        return json([
          { ...SOURCE_BATCH, id: 'b-new-1', batchCode: 'NETRA-20990201', startDate: '2099-02-01' },
          { ...SOURCE_BATCH, id: 'b-new-2', batchCode: 'NETRA-20990208', startDate: '2099-02-08' },
        ], 201);
      }
      return json([]);
    });

    const onCreated = vi.fn();
    const onClose = vi.fn();

    render(
      <RepeatBatchDialog
        sourceBatch={SOURCE_BATCH}
        tripTitle="Netravathi Peak"
        getToken={async () => 'tok'}
        onClose={onClose}
        onCreated={onCreated}
      />,
    );

    fireEvent.change(screen.getByLabelText('First start date'), {
      target: { value: '2099-02-01' },
    });
    fireEvent.change(screen.getByLabelText(/Number of batches/), {
      target: { value: '2' },
    });
    fireEvent.change(screen.getByLabelText('Code prefix'), {
      target: { value: 'netra' },
    });

    expect(screen.getByText('NETRA-20990201')).toBeInTheDocument();
    expect(screen.getByText('NETRA-20990208')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Create 2 batches' }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toEqual({
      sourceBatchId: 'batch-src',
      startDates: ['2099-02-01', '2099-02-08'],
      codePrefix: 'NETRA',
    });
    expect(onCreated).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
