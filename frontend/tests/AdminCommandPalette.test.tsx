import { act, fireEvent, render, screen } from '@testing-library/react';
import { vi } from 'vitest';
import { AdminCommandPalette } from '../src/components/admin/AdminCommandPalette';
import { getAllowedTabs, getRoleCapabilities } from '../src/utils/adminRoles';

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('AdminCommandPalette', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('shows only allowed pages for the role', () => {
    const allowedTabs = getAllowedTabs('trek_leader');
    const capabilities = getRoleCapabilities('trek_leader');
    render(
      <AdminCommandPalette
        getToken={async () => 'tok'}
        allowedTabs={allowedTabs}
        capabilities={capabilities}
        onOpenTab={() => {}}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Search admin' }));
    expect(screen.getByRole('option', { name: /Departures/i })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: /Team & Roles/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('option', { name: /Audit Logs/i })).not.toBeInTheDocument();
  });

  it('ignores stale search responses that resolve out of order', async () => {
    const resolvers: Array<(res: Response) => void> = [];
    const fetchMock = vi.fn(
      () =>
        new Promise<Response>((resolve) => {
          resolvers.push(resolve);
        }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const onOpenTab = vi.fn();
    render(
      <AdminCommandPalette
        getToken={async () => 'tok'}
        allowedTabs={getAllowedTabs('super_admin')}
        capabilities={getRoleCapabilities('super_admin')}
        onOpenTab={onOpenTab}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Search admin' }));
    const input = screen.getByRole('combobox');

    fireEvent.change(input, { target: { value: 'me' } });
    await act(async () => {
      vi.advanceTimersByTime(260);
    });

    fireEvent.change(input, { target: { value: 'meera' } });
    await act(async () => {
      vi.advanceTimersByTime(260);
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);

    // Resolve the second (fresh) request first.
    await act(async () => {
      resolvers[1](
        json({
          results: [
            {
              kind: 'booking',
              id: 'b-2',
              title: 'Meera Fresh',
              subtitle: 'RE-FRESH',
              tab: 'bookings',
              batchId: null,
              reference: 'RE-FRESH',
            },
          ],
        }),
      );
      await Promise.resolve();
    });
    expect(screen.getByText('Meera Fresh')).toBeInTheDocument();

    // Now resolve the first (stale) request — it must be ignored.
    await act(async () => {
      resolvers[0](
        json({
          results: [
            {
              kind: 'booking',
              id: 'b-1',
              title: 'Old Stale Result',
              subtitle: 'RE-OLD',
              tab: 'bookings',
              batchId: null,
              reference: 'RE-OLD',
            },
          ],
        }),
      );
      await Promise.resolve();
    });
    expect(screen.getByText('Meera Fresh')).toBeInTheDocument();
    expect(screen.queryByText('Old Stale Result')).not.toBeInTheDocument();

    fireEvent.click(screen.getByText('Meera Fresh'));
    expect(onOpenTab).toHaveBeenCalledWith('bookings', { bookingId: 'b-2', bookingRef: 'RE-FRESH' });
  });
});
