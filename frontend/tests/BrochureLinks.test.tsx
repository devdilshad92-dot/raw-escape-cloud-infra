import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { HelmetProvider } from 'react-helmet-async';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BrochureLinksPanel } from '../src/components/admin/brochure/BrochureLinksPanel';
import { BrochureLinkPage } from '../src/pages/BrochureLinkPage';
import type { BrochureLink } from '../src/types/brochure';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

const LINK: BrochureLink = {
  id: 'l-1',
  preparedFor: 'Govt College',
  state: 'ACTIVE',
  expiresAt: '2027-01-07T00:00:00Z',
  createdAt: '2026-12-24T00:00:00Z',
  createdByName: 'Ops',
  hasEnquiry: true,
  openCount: 1,
  downloadCount: 2,
  lastOpenedAt: null,
};

afterEach(() => {
  vi.restoreAllMocks();
  window.location.hash = '';
});

describe('BrochureLinksPanel', () => {
  it('links an enquiry, shows the new link once and stops an old one', async () => {
    const calls: Array<{ method: string; url: string; body: unknown }> = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      calls.push({ method, url, body: init?.body ? JSON.parse(String(init.body)) : null });
      if (url.endsWith('/leads/search')) {
        return json([{ id: 'lead-1', fullName: 'Dr Meera', organization: 'Govt College' }]);
      }
      if (method === 'POST') return json({ ...LINK, path: '/brochure#secret-token' }, 201);
      if (method === 'DELETE') return new Response(null, { status: 204 });
      return json([LINK]);
    });
    const config = { template: 'signature_editorial' as const };
    render(<BrochureLinksPanel tripId="t-1" request={config} getToken={async () => 'tok'} />);

    expect(await screen.findByText(/opened 1 time · downloaded 2 times/)).toBeInTheDocument();
    const search = screen.getByRole('searchbox');
    fireEvent.change(search, { target: { value: 'Meera' } });
    fireEvent.keyDown(search, { key: 'Enter' });
    fireEvent.click(await screen.findByRole('button', { name: 'Dr Meera, Govt College' }));
    fireEvent.click(screen.getByRole('button', { name: 'Make a private link' }));
    expect(await screen.findByLabelText('New link')).toHaveValue(
      `${window.location.origin}/brochure#secret-token`,
    );
    expect(calls.find((c) => c.method === 'POST' && c.url.includes('brochure-links'))?.body).toEqual(
      { config, validDays: 14, leadId: 'lead-1' },
    );

    fireEvent.click(screen.getByRole('button', { name: 'Stop the link for Govt College' }));
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Stop now' }));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('no longer works'));
    expect(calls.some((c) => c.method === 'DELETE' && c.url.endsWith('/l-1'))).toBe(true);
  });
});

describe('BrochureLinkPage', () => {
  const open = (respond: (url: string) => Response | Promise<Response>) => {
    window.location.hash = '#token-token-token-token';
    const spy = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async (input) => respond(String(input)));
    render(
      <HelmetProvider>
        <MemoryRouter>
          <BrochureLinkPage />
        </MemoryRouter>
      </HelmetProvider>,
    );
    return spy;
  };

  it('shows who it is for and how long it works, with the token only in the body', async () => {
    const spy = open(() =>
      json({
        tripTitle: 'Netravathi Peak',
        preparedFor: 'Govt College',
        expiresAt: '2027-01-07T00:00:00Z',
        sizeBytes: 1_240_000,
      }),
    );
    expect(await screen.findByRole('heading', { name: 'Netravathi Peak' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Download PDF (1.2 MB)' })).toBeInTheDocument();
    expect(screen.getByText(/works until 7 January 2027/)).toBeInTheDocument();
    expect(String(spy.mock.calls[0][0])).not.toContain('token-token');
  });

  it('explains an ended link and offers a retry after a network error', async () => {
    let online = false;
    open(() => {
      if (!online) throw new TypeError('offline');
      return json({ error: { code: 'not_found', message: 'gone' } }, 404);
    });
    const retry = await screen.findByRole('button', { name: 'Retry' });
    online = true;
    fireEvent.click(retry);
    expect(await screen.findByText('This link has expired or was replaced.')).toBeInTheDocument();
  });
});
