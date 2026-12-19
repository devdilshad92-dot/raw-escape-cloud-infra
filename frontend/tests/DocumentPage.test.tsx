import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { HelmetProvider } from 'react-helmet-async';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DocumentPage } from '../src/pages/DocumentPage';

function renderDocumentPage() {
  return render(
    <HelmetProvider>
      <MemoryRouter initialEntries={['/document']}>
        <DocumentPage />
      </MemoryRouter>
    </HelmetProvider>,
  );
}

afterEach(() => {
  cleanup();
  window.location.hash = '';
  localStorage.clear();
  sessionStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  // Downloads revoke their URL on a timer that can outlive the test.
  URL.createObjectURL = () => 'blob:done';
  URL.revokeObjectURL = () => undefined;
});

describe('DocumentPage', () => {
  it('reads token from hash, sends it only in POST body, never stores it, and shows Download/Open', async () => {
    window.location.hash = '#tok-share-abc123456789';
    const fetchMock = vi.fn(
      async () => new Response(new Blob(['%PDF-1.4'], { type: 'application/pdf' }), { status: 200 }),
    );
    vi.stubGlobal('fetch', fetchMock);
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      writable: true,
      value: vi.fn(() => 'blob:doc-url'),
    });
    Object.defineProperty(URL, 'revokeObjectURL', {
      configurable: true,
      writable: true,
      value: vi.fn(),
    });

    renderDocumentPage();

    expect(await screen.findByRole('button', { name: 'Download' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open' })).toHaveAttribute('href', 'blob:doc-url');

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/documents/open');
    expect(url).not.toContain('tok-share-abc123456789');
    expect(init.method).toBe('POST');
    expect(JSON.parse(String(init.body))).toEqual({ token: 'tok-share-abc123456789' });
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
  });

  it('shows expired/not found state on 404', async () => {
    window.location.hash = '#tok-expired-123456789';
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ error: { message: 'Not found' } }), { status: 404 })),
    );

    renderDocumentPage();
    expect(await screen.findByText('This link is expired or not found.')).toBeInTheDocument();
  });

  it('shows Retry on network error and retries cleanly', async () => {
    window.location.hash = '#tok-retry-123456789';
    let attempt = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        attempt += 1;
        if (attempt === 1) throw new TypeError('Failed to fetch');
        return new Response(new Blob(['%PDF-1.4'], { type: 'application/pdf' }), { status: 200 });
      }),
    );
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      writable: true,
      value: vi.fn(() => 'blob:doc-retry'),
    });
    Object.defineProperty(URL, 'revokeObjectURL', {
      configurable: true,
      writable: true,
      value: vi.fn(),
    });

    renderDocumentPage();
    const retry = await screen.findByRole('button', { name: 'Retry' });
    fireEvent.click(retry);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Download' })).toBeInTheDocument());
    expect(attempt).toBe(2);
  });
});
