import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { HelmetProvider } from 'react-helmet-async';
import { MemoryRouter } from 'react-router-dom';
import { vi } from 'vitest';
import { UnsubscribePage } from '../src/pages/UnsubscribePage';

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('UnsubscribePage', () => {
  afterEach(() => {
    window.location.hash = '';
    vi.restoreAllMocks();
  });

  it('shows a clear message when no token fragment is present', () => {
    window.location.hash = '';
    render(
      <HelmetProvider>
        <MemoryRouter>
          <UnsubscribePage />
        </MemoryRouter>
      </HelmetProvider>,
    );
    expect(screen.getByText(/unsubscribe link is incomplete/i)).toBeInTheDocument();
  });

  it('reads token from URL fragment and unsubscribes with one click', async () => {
    window.location.hash = '#signed-token-abc';
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      json({ optedOut: true, message: 'You have been unsubscribed from marketing messages.' }),
    );

    render(
      <HelmetProvider>
        <MemoryRouter>
          <UnsubscribePage />
        </MemoryRouter>
      </HelmetProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: /Unsubscribe/i }));

    await waitFor(() => {
      expect(
        screen.getByText(/You have been unsubscribed from marketing messages/i),
      ).toBeInTheDocument();
    });
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/public/marketing/opt-out',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ token: 'signed-token-abc' }),
      }),
    );
  });

  it('explains an invalid link without technical wording', async () => {
    window.location.hash = '#bad';
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      json({ error: { message: 'Invalid or expired token.' } }, 401),
    );
    render(
      <HelmetProvider>
        <MemoryRouter>
          <UnsubscribePage />
        </MemoryRouter>
      </HelmetProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: /Unsubscribe/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/link is not valid/i);
  });
});
