import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { vi } from 'vitest';
import { NotificationBell } from '../src/components/admin/NotificationBell';

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('NotificationBell', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('shows unread count, marks read, marks all read, and navigates on click', async () => {
    const readBodies: unknown[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/api/admin/notifications/read') && init?.method === 'POST') {
        const body = JSON.parse(String(init.body));
        readBodies.push(body);
        return json({ unread: body.all ? 0 : 1 });
      }
      if (url.includes('/api/admin/notifications')) {
        return json({
          unread: 2,
          items: [
            {
              id: 'n-1',
              kind: 'task.assigned',
              title: 'New task assigned',
              tab: 'tasks',
              batchId: null,
              taskId: 't-1',
              readAt: null,
              createdAt: '2026-01-01T10:00:00Z',
            },
            {
              id: 'n-2',
              kind: 'booking.transferred_in',
              title: 'Booking transferred into batch',
              tab: 'departures',
              batchId: 'batch-9',
              taskId: null,
              readAt: null,
              createdAt: '2026-01-01T09:00:00Z',
            },
          ],
        });
      }
      return json([]);
    });

    const onOpenNotification = vi.fn();
    render(<NotificationBell getToken={async () => 'tok'} onOpenNotification={onOpenNotification} />);

    expect(await screen.findByTestId('notification-unread-badge')).toHaveTextContent('2');

    fireEvent.click(screen.getByRole('button', { name: /Notifications \(2 unread\)/ }));
    expect(await screen.findByText('New task assigned')).toBeInTheDocument();

    // Mark all read
    fireEvent.click(screen.getByRole('button', { name: 'Mark all read' }));
    await waitFor(() => expect(readBodies).toContainEqual({ all: true }));

    // Click notification opens tab/batch
    fireEvent.click(screen.getByText('Booking transferred into batch'));
    expect(onOpenNotification).toHaveBeenCalledWith('departures', 'batch-9');
  });

  it('stops polling on 401 response', async () => {
    vi.useFakeTimers();
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
      json({ detail: 'Unauthorized' }, 401),
    );

    render(<NotificationBell getToken={async () => 'tok'} onOpenNotification={() => {}} />);

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    const callsAfterMount = fetchSpy.mock.calls.length;
    expect(callsAfterMount).toBeGreaterThanOrEqual(1);

    await act(async () => {
      vi.advanceTimersByTime(180_000);
      await Promise.resolve();
    });
    expect(fetchSpy.mock.calls.length).toBe(callsAfterMount);
  });
});
