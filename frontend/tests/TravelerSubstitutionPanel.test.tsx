import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { vi } from 'vitest';
import { TravelerSubstitutionPanel } from '../src/components/admin/bookings/TravelerSubstitutionPanel';
import type { AdminBookingSummary } from '../src/types/admin';

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

const booking = {
  id: 'bk-1',
  publicReference: 'RE-SWAP1',
  rosterRevision: 4,
  travelers: [
    { id: 'tr-1', fullName: 'Lead Person', checkedInAt: null, noShowAt: null },
    { id: 'tr-2', fullName: 'Old Friend', checkedInAt: null, noShowAt: null },
    { id: 'tr-3', fullName: 'Already In', checkedInAt: '2099-01-01T05:00:00Z', noShowAt: null },
  ],
} as unknown as AdminBookingSummary;

describe('TravelerSubstitutionPanel', () => {
  afterEach(() => vi.restoreAllMocks());

  it('swaps a traveller with the revision captured when the form opened', async () => {
    const bodies: Record<string, unknown>[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/travelers/tr-2/substitute') && init?.method === 'POST') {
        bodies.push(JSON.parse(String(init.body)));
        return json({ ...booking, rosterRevision: 5 });
      }
      if (url.endsWith('/substitutions')) {
        return json([]);
      }
      return json({});
    });
    const onUpdated = vi.fn();
    render(
      <TravelerSubstitutionPanel
        booking={booking}
        getToken={async () => 'tok'}
        onBookingUpdated={onUpdated}
        onReloadBooking={async () => {}}
      />,
    );

    expect(screen.getByRole('button', { name: 'Swap Already In' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Swap Old Friend' }));
    fireEvent.change(screen.getByLabelText('New traveller’s full name'), { target: { value: 'New Friend' } });
    fireEvent.change(screen.getByLabelText('Reason'), { target: { value: 'Fell ill' } });
    const submit = screen.getByRole('button', { name: 'Give Old Friend’s seat' });
    fireEvent.click(submit);
    fireEvent.click(submit);

    await waitFor(() => expect(onUpdated).toHaveBeenCalled());
    expect(bodies).toHaveLength(1);
    expect(bodies[0]).toMatchObject({ fullName: 'New Friend', reason: 'Fell ill', expectedRosterRevision: 4 });
    expect(screen.getByRole('status')).toHaveTextContent('New Friend now has Old Friend’s seat');
  });

  it('offers Reload latest when the roster changed and lists past swaps', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (init?.method === 'POST') {
        return json(
          { error: { code: 'roster_stale', message: 'Someone else changed this traveller list after you opened it.' } },
          409,
        );
      }
      if (url.endsWith('/substitutions')) {
        return json([
          {
            id: 's1',
            oldTravelerId: 'tr-0',
            newTravelerId: 'tr-1',
            oldName: 'Earlier Person',
            newName: 'Lead Person',
            reason: 'Exam clash',
            adminName: 'Ops Lead',
            createdAt: '2099-01-01T05:00:00Z',
          },
        ]);
      }
      return json({});
    });
    const reload = vi.fn(async () => {});
    render(
      <TravelerSubstitutionPanel
        booking={booking}
        getToken={async () => 'tok'}
        onBookingUpdated={vi.fn()}
        onReloadBooking={reload}
      />,
    );
    expect(await screen.findByText(/Earlier Person → Lead Person · Exam clash/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Swap Old Friend' }));
    fireEvent.change(screen.getByLabelText('New traveller’s full name'), { target: { value: 'New Friend' } });
    fireEvent.change(screen.getByLabelText('Reason'), { target: { value: 'Fell ill' } });
    fireEvent.click(screen.getByRole('button', { name: 'Give Old Friend’s seat' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Someone else changed');
    fireEvent.click(screen.getByRole('button', { name: 'Reload latest' }));
    await waitFor(() => expect(reload).toHaveBeenCalled());
  });
});
