import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { vi } from 'vitest';
import { AdminDashboardPage } from '../src/pages/AdminDashboardPage';

const authState = {
  admin: {
    id: 'adm-1',
    fullName: 'Test Leader',
    email: 'leader@rawescape.in',
    role: 'trek_leader',
    permissionOverrides: {},
  },
  signOut: vi.fn(),
  getValidAccessToken: async () => 'tok',
};

vi.mock('../src/context/adminAuthStore', () => ({
  useAdminAuth: () => authState,
}));

function LocationEcho() {
  const loc = useLocation();
  return <div data-testid="loc">{`${loc.pathname}${loc.search}`}</div>;
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('AdminDashboardPage URL state', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(json([]))));
    authState.admin = {
      id: 'adm-1',
      fullName: 'Test Leader',
      email: 'leader@rawescape.in',
      role: 'trek_leader',
      permissionOverrides: {},
    };
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('lands trek leader on departures when ?tab= is missing', async () => {
    render(
      <MemoryRouter initialEntries={['/admin/dashboard']}>
        <Routes>
          <Route
            path="/admin/dashboard"
            element={
              <>
                <AdminDashboardPage />
                <LocationEcho />
              </>
            }
          />
        </Routes>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('loc').textContent).toBe('/admin/dashboard?tab=departures');
    });
    expect(await screen.findByRole('heading', { name: 'Departures' })).toBeInTheDocument();
  });

  it('falls back silently when ?tab= is disallowed for the role', async () => {
    render(
      <MemoryRouter initialEntries={['/admin/dashboard?tab=team']}>
        <Routes>
          <Route
            path="/admin/dashboard"
            element={
              <>
                <AdminDashboardPage />
                <LocationEcho />
              </>
            }
          />
        </Routes>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('loc').textContent).toBe('/admin/dashboard?tab=departures');
    });
  });

  it('keeps the selected ?tab= on load and updates URL when clicking another tab', async () => {
    render(
      <MemoryRouter initialEntries={['/admin/dashboard?tab=batches']}>
        <Routes>
          <Route
            path="/admin/dashboard"
            element={
              <>
                <AdminDashboardPage />
                <LocationEcho />
              </>
            }
          />
        </Routes>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('loc').textContent).toBe('/admin/dashboard?tab=batches');
    });
    expect(await screen.findByRole('heading', { name: 'Departure Batches' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Departures' }));
    await waitFor(() => {
      expect(screen.getByTestId('loc').textContent).toBe('/admin/dashboard?tab=departures');
    });
  });

  it('keeps the departure and its roster filter open after a check-in', async () => {
    const detail = {
      batchId: 'batch-1', tripId: 'trip-1', tripTitle: 'Netravathi Peak', batchCode: 'NV-01',
      startDate: '2026-12-25', endDate: '2026-12-27', status: 'OPEN', totalSeats: 20,
      bookedSeats: 1, activeSeats: 1, checkedInCount: 0, balanceDueInr: 0,
      coordinatorAdminId: 'adm-1', coordinatorName: 'Test Leader', coordinatorPhone: null,
      readinessPercent: 50, blocked: true, openChecks: [], requiresPermit: false, checks: [],
      operations: {
        vehicleType: null, vehicleRegistration: null, driverName: null, driverPhone: null,
        stayName: null, stayContactName: null, stayContactPhone: null, reportingNote: null,
        minSeats: null, effectiveMinSeats: null, updatedByAdminId: null, updatedAt: null,
      },
      pickupGroups: [
        {
          pickupPoint: 'Kaloor Metro',
          bookings: [
            {
              id: 'bk-1', publicReference: 'RE-101', status: 'CONFIRMED', leadName: 'Meera Nair',
              leadPhone: '9876543210', seatCount: 1, balanceDueInr: 0, pickupPoint: 'Kaloor Metro',
              forestPermitTaken: false, checkedInAt: null, gearSummary: null, detailsMissing: 0,
              passAccessToken: null,
              travelers: [
                {
                  id: 'tr-1', fullName: 'Meera Nair', age: 26, phone: null, checkedInAt: null,
                  forestPermitTaken: false, emergencyContactName: null, emergencyContactPhone: null,
                },
              ],
            },
          ],
        },
      ],
      finance: null,
    };
    const fetchMock = vi.fn((url: string) =>
      Promise.resolve(
        json(
          String(url).includes('/departures/batch-1')
            ? detail
            : String(url).includes('/check-in')
              ? { id: 'bk-1' }
              : [],
        ),
      ),
    );
    vi.stubGlobal('fetch', fetchMock);

    render(
      <MemoryRouter initialEntries={['/admin/dashboard?tab=departures&batch=batch-1']}>
        <AdminDashboardPage />
      </MemoryRouter>,
    );

    const filter = await screen.findByLabelText('Filter roster');
    fireEvent.change(filter, { target: { value: 'meera' } });
    const bookingLoads = () =>
      fetchMock.mock.calls.filter(([url]) => /\/api\/admin\/bookings\/search$/.test(String(url))).length;
    const before = bookingLoads();

    fireEvent.click(screen.getByRole('button', { name: 'Check in' }));

    await waitFor(() => expect(bookingLoads()).toBeGreaterThan(before));
    // Same element, not a remounted copy: the leader keeps their place.
    expect(screen.getByLabelText('Filter roster')).toBe(filter);
    expect(filter).toHaveValue('meera');
    expect(screen.getByRole('link', { name: 'WhatsApp Meera Nair' })).toHaveAttribute(
      'href',
      'https://wa.me/919876543210',
    );
  });
});
