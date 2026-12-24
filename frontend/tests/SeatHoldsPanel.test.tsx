import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SeatHoldsPanel } from '../src/components/admin/departures/SeatHoldsPanel';
import {
  createSeatHold,
  extendSeatHold,
  listSeatHolds,
  releaseSeatHold,
  type SeatHold,
} from '../src/services/seatHoldsApi';

vi.mock('../src/services/seatHoldsApi', () => ({
  listSeatHolds: vi.fn(),
  createSeatHold: vi.fn(),
  extendSeatHold: vi.fn(),
  releaseSeatHold: vi.fn(),
}));

const mockedList = vi.mocked(listSeatHolds);
const mockedCreate = vi.mocked(createSeatHold);
const mockedExtend = vi.mocked(extendSeatHold);
const mockedRelease = vi.mocked(releaseSeatHold);

function makeHold(overrides: Partial<SeatHold> = {}): SeatHold {
  return {
    id: 'hold-1',
    batchId: 'batch-1',
    batchCode: 'NV-JAN',
    tripTitle: 'Netravathi Peak',
    startDate: '2099-01-10',
    label: "St. Joseph's College",
    seats: 220,
    status: 'ACTIVE',
    expiresAt: '2099-01-05T10:30:00.000Z',
    minutesLeft: 3120,
    leadId: null,
    quotationId: null,
    note: null,
    createdByAdminId: 'admin-1',
    closedAt: null,
    convertedBookingId: null,
    createdAt: '2099-01-01T10:00:00.000Z',
    updatedAt: '2099-01-01T10:00:00.000Z',
    ...overrides,
  };
}

describe('SeatHoldsPanel', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockedList.mockResolvedValue([]);
  });

  it('lists holds with formatted expiry from minutesLeft and non-active labels', async () => {
    mockedList.mockResolvedValue([
      makeHold(),
      makeHold({ id: 'hold-2', label: 'Acme Corp', seats: 12, status: 'CONVERTED', minutesLeft: 0 }),
      makeHold({ id: 'hold-3', label: 'Old Club', seats: 8, status: 'RELEASED', minutesLeft: 0 }),
      makeHold({ id: 'hold-4', label: 'Late Group', seats: 5, status: 'EXPIRED', minutesLeft: 0 }),
    ]);

    render(
      <SeatHoldsPanel
        batchId="batch-1"
        getToken={async () => 'tok'}
        canManage={true}
      />,
    );

    expect(await screen.findByText("St. Joseph's College")).toBeInTheDocument();
    expect(screen.getByText(/220 seats · Expires in 2d 4h/)).toBeInTheDocument();
    expect(screen.getByText(/12 seats · Booked/)).toBeInTheDocument();
    expect(screen.getByText(/8 seats · Released/)).toBeInTheDocument();
    expect(screen.getByText(/5 seats · Expired/)).toBeInTheDocument();
  });

  it('shows empty state when no holds exist', async () => {
    render(
      <SeatHoldsPanel
        batchId="batch-1"
        getToken={async () => 'tok'}
        canManage={true}
      />,
    );

    expect(
      await screen.findByText('No seats are held for groups on this departure.'),
    ).toBeInTheDocument();
  });

  it('creates a hold with numeric seats and ISO expiresAt, then reloads and notifies parent', async () => {
    const onChanged = vi.fn();
    mockedCreate.mockResolvedValue(makeHold());

    render(
      <SeatHoldsPanel
        batchId="batch-1"
        getToken={async () => 'tok'}
        canManage={true}
        onChanged={onChanged}
      />,
    );

    await screen.findByText('No seats are held for groups on this departure.');

    const localValue = '2099-01-05T16:00';
    fireEvent.change(screen.getByLabelText('Group or organization'), {
      target: { value: "St. Joseph's College" },
    });
    fireEvent.change(screen.getByLabelText('Seats'), {
      target: { value: '220' },
    });
    fireEvent.change(screen.getByLabelText('Hold until'), {
      target: { value: localValue },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Hold seats' }));

    await waitFor(() =>
      expect(mockedCreate).toHaveBeenCalledWith('tok', {
        batchId: 'batch-1',
        label: "St. Joseph's College",
        seats: 220,
        expiresAt: new Date(localValue).toISOString(),
      }),
    );
    await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1));
    expect(mockedList).toHaveBeenCalledTimes(2);
  });

  it('requires a reason before calling releaseSeatHold', async () => {
    mockedList.mockResolvedValue([makeHold()]);
    mockedRelease.mockResolvedValue(makeHold({ status: 'RELEASED' }));

    render(
      <SeatHoldsPanel
        batchId="batch-1"
        getToken={async () => 'tok'}
        canManage={true}
      />,
    );

    await screen.findByText("St. Joseph's College");
    fireEvent.click(screen.getByRole('button', { name: 'Release' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm release' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(/3 and 200 characters/i);
    expect(mockedRelease).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText("Reason for releasing St. Joseph's College"), {
      target: { value: 'Group postponed' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm release' }));

    await waitFor(() =>
      expect(mockedRelease).toHaveBeenCalledWith('tok', 'hold-1', {
        reason: 'Group postponed',
      }),
    );
  });

  it('extends an active hold with ISO expiresAt', async () => {
    mockedList.mockResolvedValue([makeHold()]);
    mockedExtend.mockResolvedValue(makeHold({ minutesLeft: 4320 }));

    render(
      <SeatHoldsPanel
        batchId="batch-1"
        getToken={async () => 'tok'}
        canManage={true}
      />,
    );

    await screen.findByText("St. Joseph's College");
    fireEvent.click(screen.getByRole('button', { name: 'Extend' }));

    const nextExpiry = '2099-01-08T12:00';
    fireEvent.change(screen.getByLabelText("New expiry for St. Joseph's College"), {
      target: { value: nextExpiry },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() =>
      expect(mockedExtend).toHaveBeenCalledWith('tok', 'hold-1', {
        expiresAt: new Date(nextExpiry).toISOString(),
      }),
    );
  });

  it('shows server error message in role=alert when a request rejects', async () => {
    mockedList.mockRejectedValue(new Error('Batch does not have enough seats.'));

    render(
      <SeatHoldsPanel
        batchId="batch-1"
        getToken={async () => 'tok'}
        canManage={true}
      />,
    );

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Batch does not have enough seats.',
    );
  });

  it('hides the create form and action buttons when canManage is false', async () => {
    mockedList.mockResolvedValue([makeHold()]);

    render(
      <SeatHoldsPanel
        batchId="batch-1"
        getToken={async () => 'tok'}
        canManage={false}
      />,
    );

    await screen.findByText("St. Joseph's College");
    expect(screen.queryByText('Hold seats for a group')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Hold seats' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Extend' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Release' })).not.toBeInTheDocument();
  });
});
