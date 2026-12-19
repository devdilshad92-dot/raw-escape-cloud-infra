import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DepartureRoster } from '../src/components/admin/departures/DepartureRoster';
import { checkInSync } from '../src/services/checkInSync';
import { DepartureIncidents } from '../src/components/admin/departures/DepartureIncidents';
import { TransportAndRooms } from '../src/components/admin/departures/TransportAndRooms';
import { buildVehiclePassengerListText } from '../src/utils/fieldOps';
import type { DepartureDetailResponse } from '../src/types/departures';

const jsonRes = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

const DEPARTURE: DepartureDetailResponse = {
  batchId: 'batch-1',
  tripId: 'trip-1',
  tripTitle: 'Netravathi Peak',
  batchCode: 'NET-2026-01',
  startDate: '2026-12-24',
  endDate: '2026-12-26',
  status: 'OPEN',
  totalSeats: 12,
  bookedSeats: 2,
  activeSeats: 2,
  checkedInCount: 0,
  balanceDueInr: 0,
  coordinatorAdminId: 'leader-1',
  coordinatorName: 'Arjun',
  coordinatorPhone: '+919845000001',
  readinessPercent: 80,
  blocked: false,
  openChecks: [],
  requiresPermit: false,
  checks: [],
  operations: {
    vehicleType: null,
    vehicleRegistration: null,
    driverName: null,
    driverPhone: null,
    stayName: null,
    stayContactName: null,
    stayContactPhone: null,
    reportingNote: null,
    minSeats: null,
    effectiveMinSeats: null,
    updatedByAdminId: null,
    updatedAt: null,
  },
  pickupGroups: [
    {
      pickupPoint: 'Kozhikode',
      bookings: [
        {
          id: 'b1',
          publicReference: 'RE-AAA111',
          status: 'CONFIRMED',
          leadName: 'Asha Menon',
          leadPhone: '+919845012345',
          seatCount: 2,
          balanceDueInr: 0,
          pickupPoint: 'Kozhikode',
          forestPermitTaken: false,
          checkedInAt: null,
          gearSummary: '—',
          detailsMissing: 0,
          passAccessToken: null,
          travelers: [
            {
              id: 't1',
              fullName: 'Asha Menon',
              age: 26,
              phone: '+919845012345',
              checkedInAt: null,
              forestPermitTaken: false,
              emergencyContactName: null,
              emergencyContactPhone: null,
              vehicleId: 'v1',
              roomId: null,
            },
            {
              id: 't2',
              fullName: 'Ravi Kumar',
              age: 28,
              phone: '+919845012346',
              checkedInAt: null,
              forestPermitTaken: false,
              emergencyContactName: null,
              emergencyContactPhone: null,
              vehicleId: null,
              roomId: null,
            },
          ],
        },
      ],
    },
  ],
  finance: null,
  vehicles: [
    {
      id: 'v1',
      batchId: 'batch-1',
      vendorId: null,
      label: 'Tempo 1',
      registration: 'KL-11-AA-1234',
      driverName: 'Manu',
      driverPhone: '+919845099999',
      capacity: 12,
      sortOrder: 0,
      assignedCount: 1,
    },
  ],
  rooms: [
    {
      id: 'r1',
      batchId: 'batch-1',
      label: 'Cottage 1',
      capacity: 2,
      notes: null,
      assignedCount: 0,
    },
  ],
  assignments: [
    { travelerId: 't1', vehicleId: 'v1', roomId: null },
    { travelerId: 't2', vehicleId: null, roomId: null },
  ],
  openIncidentCount: 1,
};

describe('FieldOps components', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    checkInSync.reset();
  });

  it('builds a WhatsApp-friendly passenger list for a vehicle', () => {
    const text = buildVehiclePassengerListText(
      DEPARTURE.vehicles![0],
      [
        {
          traveler: DEPARTURE.pickupGroups[0].bookings[0].travelers[0],
          bookingRef: 'RE-AAA111',
          leadName: 'Asha Menon',
          leadPhone: '+919845012345',
          pickupPoint: 'Kozhikode',
          vehicleId: 'v1',
          roomId: null,
        },
      ],
      DEPARTURE,
    );
    expect(text).toContain('Netravathi Peak · NET-2026-01');
    expect(text).toContain('Tempo 1 (KL-11-AA-1234)');
    expect(text).toContain('1. Asha Menon — Kozhikode (+919845012345)');
  });

  it('renders transport & rooms and hides add/edit/delete for trek leaders', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(jsonRes({ assignments: [] }));
    const onMutated = vi.fn().mockResolvedValue(undefined);

    render(
      <TransportAndRooms
        departure={DEPARTURE}
        canManageResources={false}
        canAssign
        getToken={async () => 'tok'}
        onMutated={onMutated}
      />,
    );

    expect(screen.queryByRole('button', { name: /Add vehicle/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Add room/i })).not.toBeInTheDocument();

    const select = screen.getByLabelText(/Assign traveller to Tempo 1/i);
    fireEvent.change(select, { target: { value: 't2' } });
    const assignButtons = screen.getAllByRole('button', { name: /^Assign$/i });
    fireEvent.click(assignButtons[0]);

    await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(1));
    expect(JSON.parse(String(fetchSpy.mock.calls[0][1]?.body))).toEqual({
      assignments: [{ travelerId: 't2', vehicleId: 'v1' }],
    });
    expect(onMutated).toHaveBeenCalledTimes(1);
  });

  it('lists incidents and only shows Resolve button when canResolve is true', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      jsonRes([
        {
          id: 'inc-1',
          batchId: 'batch-1',
          bookingId: null,
          severity: 'HIGH',
          category: 'INJURY',
          occurredAt: '2026-12-19T04:00:00Z',
          summary: 'Twisted ankle near summit',
          details: 'Given first aid',
          actionTaken: null,
          status: 'OPEN',
          reportedBy: 'leader-1',
          reportedByName: 'Arjun',
          resolvedBy: null,
          resolvedByName: null,
          resolvedAt: null,
          createdAt: '2026-12-19T04:00:00Z',
          updatedAt: '2026-12-19T04:00:00Z',
        },
      ]),
    );

    const { rerender } = render(
      <DepartureIncidents
        departure={DEPARTURE}
        canResolve={false}
        getToken={async () => 'tok'}
      />,
    );

    expect(await screen.findByText('Twisted ankle near summit')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Resolve incident/i })).not.toBeInTheDocument();

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      jsonRes([
        {
          id: 'inc-1',
          batchId: 'batch-1',
          bookingId: null,
          severity: 'HIGH',
          category: 'INJURY',
          occurredAt: '2026-12-19T04:00:00Z',
          summary: 'Twisted ankle near summit',
          details: 'Given first aid',
          actionTaken: null,
          status: 'OPEN',
          reportedBy: 'leader-1',
          reportedByName: 'Arjun',
          resolvedBy: null,
          resolvedByName: null,
          resolvedAt: null,
          createdAt: '2026-12-19T04:00:00Z',
          updatedAt: '2026-12-19T04:00:00Z',
        },
      ]),
    );
    rerender(
      <DepartureIncidents
        departure={DEPARTURE}
        canResolve
        getToken={async () => 'tok'}
      />,
    );
    expect(await screen.findByRole('button', { name: /Resolve incident/i })).toBeInTheDocument();
  });

  const renderRoster = (onMutated = vi.fn().mockResolvedValue(undefined)) =>
    render(
      <DepartureRoster
        departure={DEPARTURE}
        canToggleFieldOps
        canRecordBalance={false}
        getToken={async () => 'tok'}
        onMutated={onMutated}
      />,
    );

  it('keeps a check-in made without signal, even after leaving the departure', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockRejectedValue(new TypeError('Failed to fetch'));
    const first = renderRoster();
    fireEvent.click(screen.getAllByRole('button', { name: 'Check in' })[0]);
    expect(await screen.findByText('1 check-in waiting to sync')).toBeInTheDocument();
    expect(screen.getAllByText('1 of 2 checked in')).toHaveLength(2);
    expect(screen.getByRole('button', { name: 'Checked in' })).toBeInTheDocument();
    first.unmount();
    expect(checkInSync.getState().pending).toHaveLength(1);

    fetchSpy.mockImplementation(async () => jsonRes({}));
    const onMutated = vi.fn().mockResolvedValue(undefined);
    renderRoster(onMutated);
    await waitFor(() => expect(checkInSync.getState().pending).toHaveLength(0));
    await waitFor(() => expect(onMutated).toHaveBeenCalled());
    const body = JSON.parse(String(fetchSpy.mock.calls.at(-1)?.[1]?.body));
    expect(body).toMatchObject({ checkedIn: true, travelerId: 't1' });
    expect(body.occurredAt).toBeTruthy();
  });

  it('sends an undo after the queued check-in, never before it', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockRejectedValue(new TypeError('Failed to fetch'));
    renderRoster();
    fireEvent.click(screen.getAllByRole('button', { name: 'Check in' })[0]);
    fireEvent.click(await screen.findByRole('button', { name: 'Checked in' }));
    expect(checkInSync.getState().pending).toMatchObject([{ travelerId: 't1', checkedIn: false }]);
    fetchSpy.mockClear();
    fetchSpy.mockImplementation(async () => jsonRes({}));
    await checkInSync.flush();
    await waitFor(() => expect(checkInSync.getState().pending).toHaveLength(0));
    expect(JSON.parse(String(fetchSpy.mock.calls.at(-1)?.[1]?.body)).checkedIn).toBe(false);
  });

  it('shows a refused late check-in and never sends one person\'s check-ins as another', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockRejectedValue(new TypeError('Failed to fetch'));
    checkInSync.setOwner('leader-1');
    renderRoster();
    fireEvent.click(screen.getAllByRole('button', { name: 'Check in' })[0]);
    await screen.findByText('1 check-in waiting to sync');
    fetchSpy.mockImplementation(async () =>
      jsonRes({ error: { message: 'Booking was cancelled.' } }, 409),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Retry now' }));
    expect(await screen.findByText(/Some check-ins were not saved/)).toBeInTheDocument();

    checkInSync.enqueue({ bookingId: 'b1', checkedIn: true, occurredAt: new Date().toISOString() });
    checkInSync.setOwner('leader-2');
    expect(checkInSync.getState().pending).toHaveLength(0);
    checkInSync.setOwner(null);
  });

  it('sends the incident time as India time', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => jsonRes([]));
    render(<DepartureIncidents departure={DEPARTURE} canResolve getToken={async () => 'tok'} />);
    fireEvent.click(await screen.findByRole('button', { name: /Report incident/i }));
    fireEvent.change(screen.getByLabelText(/When it happened/i), {
      target: { value: '2026-12-01T10:30' },
    });
    fireEvent.change(screen.getByLabelText('Summary'), { target: { value: 'Slipped' } });
    fireEvent.change(screen.getByLabelText('Details'), { target: { value: 'Wet rock' } });
    fireEvent.click(screen.getByRole('button', { name: 'Submit incident' }));
    await waitFor(() =>
      expect(fetchSpy.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(true),
    );
    const post = fetchSpy.mock.calls.find(([, init]) => init?.method === 'POST');
    expect(JSON.parse(String(post?.[1]?.body)).occurredAt).toBe('2026-12-01T05:00:00.000Z');
  });
});
