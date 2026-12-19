import { StrictMode } from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HelmetProvider } from 'react-helmet-async';
import { AdminRedirectsPanel } from '../src/components/admin/AdminRedirectsPanel';
import { NotFoundPage } from '../src/pages/NotFoundPage';

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('AdminRedirectsPanel', () => {
  afterEach(() => vi.restoreAllMocks());

  it('creates and deletes a redirect with confirm', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    let deleted = false;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/api/admin/redirects') && init?.method === 'POST') {
        return json({
          id: 'r-1',
          fromPath: '/old-wayanad',
          toPath: '/destinations/wayanad',
          permanent: true,
          createdBy: null,
          createdAt: '2026-12-01T00:00:00Z',
        }, 201);
      }
      if (url.endsWith('/api/admin/redirects/r-1') && init?.method === 'DELETE') {
        deleted = true;
        return new Response(null, { status: 204 });
      }
      return json([]);
    });

    render(<AdminRedirectsPanel getToken={async () => 'tok'} />);

    fireEvent.change(await screen.findByLabelText(/from path/i), {
      target: { value: '/old-wayanad' },
    });
    fireEvent.change(screen.getByLabelText(/to path/i), {
      target: { value: '/destinations/wayanad' },
    });
    fireEvent.click(screen.getByRole('button', { name: /create redirect/i }));

    expect(await screen.findByText('/old-wayanad')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /delete redirect \/old-wayanad/i }));
    await waitFor(() => expect(deleted).toBe(true));
  });
});

describe('NotFoundPage redirect resolve', () => {
  afterEach(() => vi.restoreAllMocks());

  it('navigates when resolve returns a redirect', async () => {
    let resolveCalls = 0;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/api/public/redirects/resolve')) {
        resolveCalls += 1;
        return json({
          fromPath: '/old-slug',
          toPath: '/destinations/new-slug',
          permanent: true,
        });
      }
      if (url.includes('/api/public/settings')) {
        return json({ siteTitle: 'Raw Escape', navigation: null, socialLinks: [] });
      }
      if (url.includes('/api/public/status')) {
        return json({ state: 'operational', summary: 'All good', lastCheckedAt: null });
      }
      return json({}, 404);
    });

    render(
      <HelmetProvider>
        <MemoryRouter initialEntries={['/old-slug']}>
          <Routes>
            <Route path="/destinations/new-slug" element={<div>New Destination Page</div>} />
            <Route path="*" element={<NotFoundPage />} />
          </Routes>
        </MemoryRouter>
      </HelmetProvider>,
    );

    expect(await screen.findByText('New Destination Page')).toBeInTheDocument();
    expect(resolveCalls).toBe(1);
  });

  it('shows the 404 page under StrictMode when no redirect exists', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => json({}, 404));
    render(
      <StrictMode>
        <HelmetProvider>
          <MemoryRouter initialEntries={['/nope']}>
            <NotFoundPage />
          </MemoryRouter>
        </HelmetProvider>
      </StrictMode>,
    );
    expect(await screen.findByText('This trail does not exist')).toBeInTheDocument();
  });
});
