import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { HelmetProvider } from 'react-helmet-async';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MyTripsPage } from '../src/pages/MyTripsPage';

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('MyTripsPage', () => {
  afterEach(() => vi.restoreAllMocks());

  it('signs in with reference + email, keeps token out of storage, and submits a change request', async () => {
    let requestSent = false;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes('/api/public/settings')) {
        return json({ siteTitle: 'Raw Escape', navigation: null, socialLinks: [] });
      }
      if (url.includes('/api/public/status')) {
        return json({ state: 'operational', summary: 'Healthy', lastCheckedAt: null });
      }
      if (url.endsWith('/api/public/portal/sessions') && init?.method === 'POST') {
        return json({ token: 'portal-secret-jwt', expiresInSeconds: 3600, publicReference: 'RE-ABC123' });
      }
      if (url.endsWith('/api/public/portal/trips')) {
        return json([
          {
            bookingId: 'b-2', publicReference: 'RE-GONE', status: 'CANCELLED', tripSlug: 'goa',
            tripTitle: 'Goa', batchCode: 'GO-01', startDate: '2099-03-10', endDate: '2099-03-12',
            seatCount: 1, totalAmountInr: 5000, balanceDueInr: 4000, shareToken: 'x', changeRequests: [],
          },
          {
            bookingId: 'b-1',
            publicReference: 'RE-ABC123',
            status: 'CONFIRMED',
            tripSlug: 'netravathi-peak',
            tripTitle: 'Netravathi Peak',
            batchCode: 'NP-01',
            startDate: '2099-02-10',
            endDate: '2099-02-12',
            seatCount: 2,
            totalAmountInr: 7000,
            balanceDueInr: 0,
            shareToken: 'pass-tok',
            changeRequests: [
              {
                id: 'cr-0',
                bookingId: 'b-1',
                kind: 'DETAILS',
                message: 'Updated phone number',
                status: 'DONE',
                staffNote: 'Updated on our roster.',
                handledAt: '2026-12-01T00:00:00Z',
                createdAt: '2026-12-01T00:00:00Z',
                updatedAt: '2026-12-01T00:00:00Z',
              },
            ],
          },
        ]);
      }
      if (url.endsWith('/api/public/portal/bookings/RE-ABC123/change-requests') && init?.method === 'POST') {
        requestSent = true;
        return json({
          id: 'cr-1',
          bookingId: 'b-1',
          kind: 'DATE_CHANGE',
          message: 'Please shift to March batch',
          status: 'OPEN',
          staffNote: null,
          handledAt: null,
          createdAt: '2026-12-02T00:00:00Z',
          updatedAt: '2026-12-02T00:00:00Z',
        }, 201);
      }
      return json({}, 404);
    });

    render(
      <HelmetProvider>
        <MemoryRouter>
          <MyTripsPage />
        </MemoryRouter>
      </HelmetProvider>,
    );

    fireEvent.change(screen.getByLabelText(/booking reference/i), {
      target: { value: 'RE-ABC123' },
    });
    fireEvent.change(screen.getByLabelText(/email address/i), {
      target: { value: 'guest@example.com' },
    });
    fireEvent.click(screen.getByRole('button', { name: /view my trips/i }));

    expect(await screen.findByText('Netravathi Peak')).toBeInTheDocument();
    expect(screen.getByText(/Reply from our team:/)).toBeInTheDocument();
    expect(window.localStorage.length).toBe(0);
    expect(window.sessionStorage.length).toBe(0);

    // A cancelled booking is listed, but owes nothing and cannot be changed.
    expect(screen.getByText('Past and cancelled trips (1)')).toBeInTheDocument();
    expect(screen.queryByText(/balance due/i)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /request a change/i }));
    fireEvent.change(screen.getByLabelText(/^message$/i), {
      target: { value: 'Please shift to March batch' },
    });
    fireEvent.click(screen.getByRole('button', { name: /submit request/i }));

    await waitFor(() => expect(requestSent).toBe(true));
    expect(await screen.findByText('Please shift to March batch')).toBeInTheDocument();
  });
});
