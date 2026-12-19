import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WebhookHistoryPanel } from '../src/components/admin/finance/WebhookHistoryPanel';

describe('WebhookHistoryPanel', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('shows honest note, last received time, event suffix, and applies filters', async () => {
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('status=IGNORED')) {
        return new Response(
          JSON.stringify({
            lastReceivedAt: '2026-12-19T08:00:00Z',
            total: 1,
            page: 1,
            pageSize: 25,
            items: [
              {
                id: 'wh-2',
                provider: 'razorpay',
                eventType: 'refund.processed',
                status: 'IGNORED',
                receivedAt: '2026-12-18T08:00:00Z',
                eventIdSuffix: '33334444',
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(
        JSON.stringify({
          lastReceivedAt: '2026-12-19T08:00:00Z',
          total: 1,
          page: 1,
          pageSize: 25,
          items: [
            {
              id: 'wh-1',
              provider: 'razorpay',
              eventType: 'payment.captured',
              status: 'PROCESSED',
              receivedAt: '2026-12-19T08:00:00Z',
              eventIdSuffix: '11112222',
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });

    render(<WebhookHistoryPanel getToken={async () => 'test-token'} />);

    expect(await screen.findByText('payment.captured')).toBeInTheDocument();
    expect(screen.getByText('…11112222')).toBeInTheDocument();
    expect(
      screen.getByText(/Failed signature checks, malformed bodies, and duplicate deliveries are not stored/i),
    ).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Status'), { target: { value: 'IGNORED' } });
    await waitFor(() => {
      expect(screen.getByText('refund.processed')).toBeInTheDocument();
    });
    expect(screen.getByText('…33334444')).toBeInTheDocument();
  });

  it('shows error with Retry when loading fails', async () => {
    fetchMock
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: { message: 'Server error' } }), {
          status: 500,
          headers: { 'Content-Type': 'application/json' },
        }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            lastReceivedAt: null,
            total: 0,
            page: 1,
            pageSize: 25,
            items: [],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      );

    render(<WebhookHistoryPanel getToken={async () => 'test-token'} />);

    expect(await screen.findByRole('alert')).toHaveTextContent('Server error');
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('No payment webhook has been received yet.')).toBeInTheDocument();
  });
});
