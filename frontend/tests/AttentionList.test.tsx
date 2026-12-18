import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { vi } from 'vitest';
import { AttentionList } from '../src/components/admin/AttentionList';

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('AttentionList', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('shows empty state when no attention items exist', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(json([]))));
    render(<AttentionList getToken={async () => 'tok'} onOpen={() => {}} />);

    expect(await screen.findByText('Nothing needs attention right now.')).toBeInTheDocument();
  });

  it('renders severity text, count, opens target tab/batch, and refetches on visibilitychange', async () => {
    const fetchMock = vi.fn(() =>
      Promise.resolve(
        json([
          {
            key: 'missing-leader',
            severity: 'critical',
            title: 'Leader unassigned within 3 days',
            count: 2,
            tab: 'departures',
            batchId: 'batch-99',
          },
        ]),
      ),
    );
    vi.stubGlobal('fetch', fetchMock);
    const onOpen = vi.fn();

    render(
      <AttentionList
        getToken={async () => 'tok'}
        allowedTabs={['departures', 'bookings']}
        onOpen={onOpen}
      />,
    );

    expect(await screen.findByText('Critical')).toBeInTheDocument();
    expect(screen.getByText('Leader unassigned within 3 days')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Leader unassigned/ }));
    expect(onOpen).toHaveBeenCalledWith('departures', 'batch-99');

    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    fireEvent(document, new Event('visibilitychange'));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
  });
});
