import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { vi } from 'vitest';
import { DepartureDetail } from '../src/components/admin/departures/DepartureDetail';
import type { DepartureDetailResponse } from '../src/types/departures';
import { getRoleCapabilities } from '../src/utils/adminRoles';

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function makeDeparture(overrides: Partial<DepartureDetailResponse> = {}): DepartureDetailResponse {
  return {
    batchId: 'batch-1',
    tripId: 'trip-1',
    tripTitle: 'Netravathi Peak',
    batchCode: 'NV-01',
    startDate: '2026-12-25',
    endDate: '2026-12-27',
    status: 'OPEN',
    totalSeats: 20,
    bookedSeats: 2,
    activeSeats: 2,
    checkedInCount: 1,
    balanceDueInr: 1500,
    coordinatorAdminId: 'admin-1',
    coordinatorName: 'Arjun',
    coordinatorPhone: '+919999900001',
    readinessPercent: 90,
    blocked: true,
    openChecks: ['First-aid kit packed'],
    requiresPermit: true,
    checks: [
      {
        key: 'vehicle_confirmed',
        label: 'Vehicle confirmed',
        kind: 'manual',
        mandatory: true,
        done: false,
        detail: null,
        doneAt: null,
        doneByName: null,
      },
      {
        key: 'leader_assigned',
        label: 'Leader assigned',
        kind: 'auto',
        mandatory: true,
        done: true,
        detail: 'Arjun assigned',
        doneAt: null,
        doneByName: null,
      },
    ],
    operations: {
      vehicleType: 'Tempo Traveller',
      vehicleRegistration: 'KL 01 AB 1234',
      driverName: 'Suresh',
      driverPhone: '+919999900002',
      stayName: 'Base Camp',
      stayContactName: 'Ramesh',
      stayContactPhone: '+919999900003',
      reportingNote: 'Report at 6 AM',
      minSeats: 10,
      effectiveMinSeats: 10,
      updatedByAdminId: null,
      updatedAt: null,
    },
    pickupGroups: [
      {
        pickupPoint: 'Kaloor Metro',
        bookings: [
          {
            id: 'bk-1',
            publicReference: 'RE-101',
            status: 'CONFIRMED',
            leadName: 'Meera Nair',
            leadPhone: '+919876543210',
            seatCount: 2,
            balanceDueInr: 1500,
            pickupPoint: 'Kaloor Metro',
            forestPermitTaken: false,
            checkedInAt: null,
            gearSummary: '2x Tent',
            detailsMissing: 0,
            passAccessToken: 'tok-1',
            travelers: [
              {
                id: 'tr-1',
                fullName: 'Meera Nair',
                age: 26,
                phone: '+919876543210',
                checkedInAt: null,
                forestPermitTaken: false,
                emergencyContactName: 'Ravi',
                emergencyContactPhone: '+919876500000',
              },
              {
                id: 'tr-2',
                fullName: 'Anu Menon',
                age: 25,
                phone: '+919876543211',
                checkedInAt: '2026-12-25T06:00:00Z',
                forestPermitTaken: false,
                emergencyContactName: null,
                emergencyContactPhone: null,
              },
            ],
          },
        ],
      },
    ],
    finance: null,
    ...overrides,
  };
}

describe('DepartureCenter', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('shows Not ready when blocked even at 90% readiness', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(json(makeDeparture()))));
    render(
      <DepartureDetail
        batchId="batch-1"
        onBack={() => {}}
        getToken={async () => 'tok'}
        capabilities={getRoleCapabilities('operations_manager')}
      />,
    );

    expect(await screen.findByText('Netravathi Peak')).toBeInTheDocument();
    expect(screen.getAllByText('Not ready').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('90%')).toBeInTheDocument();
  });

  it('calls check-in with travelerId for partial group check-in', async () => {
    const fetchMock = vi.fn((url: string, init?: RequestInit) => {
      if (url.includes('/check-in')) {
        return Promise.resolve(json({ id: 'bk-1' }));
      }
      if (init?.method === 'GET' || !init?.method) {
        return Promise.resolve(json(makeDeparture()));
      }
      return Promise.resolve(json(makeDeparture()));
    });
    vi.stubGlobal('fetch', fetchMock);

    render(
      <DepartureDetail
        batchId="batch-1"
        onBack={() => {}}
        getToken={async () => 'tok'}
        capabilities={getRoleCapabilities('trek_leader')}
      />,
    );

    const checkInBtn = await screen.findByRole('button', { name: 'Check in' });
    fireEvent.click(checkInBtn);

    await waitFor(() => {
      const checkInCall = fetchMock.mock.calls.find(([url]) =>
        String(url).includes('/api/admin/bookings/bk-1/check-in'),
      );
      expect(checkInCall).toBeTruthy();
      expect(JSON.parse(String(checkInCall?.[1]?.body))).toEqual({
        checkedIn: true,
        travelerId: 'tr-1',
      });
    });
  });

  it('opens waiver signing per booking only while a waiver is in use', async () => {
    const base = makeDeparture();
    const inUse = makeDeparture({
      checks: [
        ...base.checks,
        { ...base.checks[0], key: 'waivers_signed', label: 'Waivers signed', mandatory: true },
      ],
    });
    const fetchMock = vi.fn((url: string) =>
      Promise.resolve(
        json(
          String(url).endsWith('/bookings/bk-1/waivers')
            ? {
                waiver: { id: 'w', version: 1, title: 'T', body: 'B', guardianStatement: 'G' },
                canSign: true,
                unnamedSeats: 0,
                travelers: [
                  {
                    travelerId: 'tr-1',
                    fullName: 'Meera Nair',
                    signed: false,
                    signedAt: null,
                    needsNewSignature: false,
                    isMinor: false,
                  },
                ],
              }
            : inUse,
        ),
      ),
    );
    vi.stubGlobal('fetch', fetchMock);
    render(
      <DepartureDetail
        batchId="batch-1"
        onBack={() => {}}
        getToken={async () => 'tok'}
        capabilities={getRoleCapabilities('trek_leader')}
      />,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Waivers 0/2' }));
    expect(await screen.findByRole('button', { name: 'Sign for Meera Nair' })).toBeInTheDocument();
    expect(screen.getByText('No emergency contact')).toBeInTheDocument();
  });

  it('does not submit balance payment twice on rapid double click', async () => {
    let resolvePayment!: (r: Response) => void;
    const paymentPromise = new Promise<Response>((resolve) => {
      resolvePayment = resolve;
    });
    const fetchMock = vi.fn((url: string) => {
      if (url.includes('/balance-payment')) {
        return paymentPromise;
      }
      return Promise.resolve(json(makeDeparture()));
    });
    vi.stubGlobal('fetch', fetchMock);

    render(
      <DepartureDetail
        batchId="batch-1"
        onBack={() => {}}
        getToken={async () => 'tok'}
        capabilities={getRoleCapabilities('trek_leader')}
      />,
    );

    fireEvent.click(await screen.findByRole('button', { name: /Collect/i }));
    const confirmBtn = screen.getByRole('button', { name: 'Confirm' });
    fireEvent.click(confirmBtn);
    fireEvent.click(confirmBtn);

    await waitFor(() => {
      const payCalls = fetchMock.mock.calls.filter(([url]) =>
        String(url).includes('/balance-payment'),
      );
      expect(payCalls).toHaveLength(1);
    });

    resolvePayment(json({ id: 'bk-1' }));
    await waitFor(() => {
      const payCalls = fetchMock.mock.calls.filter(([url]) =>
        String(url).includes('/balance-payment'),
      );
      expect(payCalls).toHaveLength(1);
    });
  });

  it('hides money tab and renders logistics read-only for trek leader', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(json(makeDeparture({ finance: null })))));

    render(
      <DepartureDetail
        batchId="batch-1"
        onBack={() => {}}
        getToken={async () => 'tok'}
        capabilities={getRoleCapabilities('trek_leader')}
      />,
    );

    await screen.findByText('Netravathi Peak');
    expect(screen.queryByRole('tab', { name: 'Money' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: 'Logistics' }));
    expect(screen.queryByRole('button', { name: 'Save logistics' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: '+919999900002' })).toHaveAttribute(
      'href',
      'tel:+919999900002',
    );
  });

  it('lists a refund-pending booking without check-in or payment actions', async () => {
    const base = makeDeparture();
    base.pickupGroups[0].bookings[0].status = 'REFUND_PENDING';
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(json(base))));

    render(
      <DepartureDetail
        batchId="batch-1"
        onBack={() => {}}
        getToken={async () => 'tok'}
        capabilities={getRoleCapabilities('trek_leader')}
      />,
    );

    expect(await screen.findByText(/Refund pending/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /check in/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /collect/i })).not.toBeInTheDocument();
    expect(screen.getByText('0 of 0 checked in')).toBeInTheDocument();
  });
});
