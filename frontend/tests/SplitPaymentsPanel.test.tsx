import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SplitPaymentsPanel } from '../src/components/admin/bookings/SplitPaymentsPanel';
import * as splitApi from '../src/services/splitPaymentsApi';

vi.mock('../src/services/splitPaymentsApi', async () => {
  const actual = await vi.importActual<typeof import('../src/services/splitPaymentsApi')>(
    '../src/services/splitPaymentsApi',
  );
  return {
    ...actual,
    getSplit: vi.fn(),
    startSplit: vi.fn(),
    recordSplitCollection: vi.fn(),
    endSplit: vi.fn(),
    createShareLink: vi.fn(),
    createLinksForOwing: vi.fn(),
  };
});

const mockedGetSplit = vi.mocked(splitApi.getSplit);
const mockedStartSplit = vi.mocked(splitApi.startSplit);
const mockedRecord = vi.mocked(splitApi.recordSplitCollection);
const mockedEnd = vi.mocked(splitApi.endSplit);
const mockedCreateLink = vi.mocked(splitApi.createShareLink);
const mockedCreateAllLinks = vi.mocked(splitApi.createLinksForOwing);

const INACTIVE: splitApi.SplitSummary = {
  bookingId: 'bk-1',
  active: false,
  splitRound: null,
  totalAmountInr: 0,
  totalPaidInr: 0,
  totalDueInr: 0,
  bookingBalanceDueInr: 6000,
  closedRounds: 0,
  shares: [],
};

const ACTIVE: splitApi.SplitSummary = {
  bookingId: 'bk-1',
  active: true,
  splitRound: 1,
  totalAmountInr: 6000,
  totalPaidInr: 0,
  totalDueInr: 6000,
  bookingBalanceDueInr: 6000,
  closedRounds: 0,
  shares: [
    {
      id: 'sh-1',
      travelerId: 't-1',
      label: 'Anu',
      seatNumber: 1,
      amountInr: 2000,
      paidInr: 0,
      dueInr: 2000,
      status: 'ACTIVE',
      allocations: [],
    },
    {
      id: 'sh-2',
      travelerId: 't-2',
      label: 'Bala',
      seatNumber: 2,
      amountInr: 2000,
      paidInr: 0,
      dueInr: 2000,
      status: 'ACTIVE',
      allocations: [],
    },
    {
      id: 'sh-3',
      travelerId: 't-3',
      label: 'Ciju',
      seatNumber: 3,
      amountInr: 2000,
      paidInr: 0,
      dueInr: 2000,
      status: 'ACTIVE',
      allocations: [],
    },
  ],
};

const getToken = vi.fn(async () => 'token-abc');

describe('SplitPaymentsPanel', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('starts a split from the inactive state', async () => {
    mockedGetSplit.mockResolvedValueOnce(INACTIVE);
    mockedStartSplit.mockResolvedValueOnce(ACTIVE);

    render(
      <SplitPaymentsPanel
        bookingId="bk-1"
        seatCount={3}
        balanceDueInr={6000}
        getToken={getToken}
      />,
    );

    expect(
      await screen.findByText(/Divide the balance of/i),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Split balance per traveller' }));

    await waitFor(() => {
      expect(mockedStartSplit).toHaveBeenCalledWith('token-abc', 'bk-1');
    });
    expect(await screen.findByText('Anu')).toBeInTheDocument();
  });

  it('selects two shares and records full dues with an Idempotency-Key', async () => {
    mockedGetSplit.mockResolvedValueOnce(ACTIVE);
    mockedRecord.mockResolvedValueOnce({
      ...ACTIVE,
      totalPaidInr: 4000,
      totalDueInr: 2000,
      bookingBalanceDueInr: 2000,
    });

    render(
      <SplitPaymentsPanel
        bookingId="bk-1"
        seatCount={3}
        balanceDueInr={6000}
        getToken={getToken}
      />,
    );

    await screen.findByText('Anu');
    fireEvent.click(screen.getByLabelText('Select Anu'));
    fireEvent.click(screen.getByLabelText('Select Bala'));
    fireEvent.change(screen.getByLabelText('Who paid'), { target: { value: 'Company X' } });
    fireEvent.click(screen.getByRole('button', { name: 'Record ₹4,000' }));

    await waitFor(() => {
      expect(mockedRecord).toHaveBeenCalledTimes(1);
    });
    const [token, bookingId, payload, idempotencyKey] = mockedRecord.mock.calls[0];
    expect(token).toBe('token-abc');
    expect(bookingId).toBe('bk-1');
    expect(payload).toMatchObject({
      method: 'UPI',
      payerLabel: 'Company X',
      allocations: [
        { shareId: 'sh-1', amountInr: 2000 },
        { shareId: 'sh-2', amountInr: 2000 },
      ],
    });
    expect(typeof idempotencyKey).toBe('string');
    expect(idempotencyKey.length).toBeGreaterThanOrEqual(8);
    expect(await screen.findByText('Recorded ₹4,000 from Company X')).toBeInTheDocument();
  });

  it('sends spreadAmountInr in spread mode', async () => {
    mockedGetSplit.mockResolvedValueOnce(ACTIVE);
    mockedRecord.mockResolvedValueOnce({
      ...ACTIVE,
      totalPaidInr: 3000,
      totalDueInr: 3000,
      bookingBalanceDueInr: 3000,
    });

    render(
      <SplitPaymentsPanel
        bookingId="bk-1"
        seatCount={3}
        balanceDueInr={6000}
        getToken={getToken}
      />,
    );

    await screen.findByText('Anu');
    fireEvent.change(screen.getByLabelText('Who paid'), { target: { value: "St. Joseph's College" } });
    fireEvent.click(screen.getByLabelText('Spread an amount across everyone who owes'));
    fireEvent.change(screen.getByLabelText('Amount (₹)'), { target: { value: '3000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Record ₹3,000' }));

    await waitFor(() => {
      expect(mockedRecord).toHaveBeenCalledTimes(1);
    });
    expect(mockedRecord.mock.calls[0][2]).toMatchObject({
      payerLabel: "St. Joseph's College",
      spreadAmountInr: 3000,
    });
  });

  it('shows server 409 error message', async () => {
    mockedGetSplit.mockResolvedValueOnce(ACTIVE);
    mockedRecord.mockRejectedValueOnce(new Error('Amount exceeds the total due.'));

    render(
      <SplitPaymentsPanel
        bookingId="bk-1"
        seatCount={3}
        balanceDueInr={6000}
        getToken={getToken}
      />,
    );

    await screen.findByText('Anu');
    fireEvent.change(screen.getByLabelText('Who paid'), { target: { value: 'Company X' } });
    fireEvent.click(screen.getByLabelText('Select Anu'));
    fireEvent.click(screen.getByRole('button', { name: 'Record ₹2,000' }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Amount exceeds the total due.');
  });

  it('sends one request when the record button is clicked twice quickly', async () => {
    mockedGetSplit.mockResolvedValueOnce(ACTIVE);
    let finish: (value: typeof ACTIVE) => void = () => {};
    mockedRecord.mockImplementationOnce(
      () => new Promise((resolve) => { finish = resolve; }),
    );

    render(
      <SplitPaymentsPanel
        bookingId="bk-1"
        seatCount={3}
        balanceDueInr={6000}
        getToken={getToken}
      />,
    );

    await screen.findByText('Anu');
    fireEvent.change(screen.getByLabelText('Who paid'), { target: { value: 'Company X' } });
    fireEvent.click(screen.getByLabelText('Select Anu'));
    const button = screen.getByRole('button', { name: 'Record ₹2,000' });
    const form = button.closest('form');
    expect(form).not.toBeNull();
    fireEvent.submit(form as HTMLFormElement);
    fireEvent.submit(form as HTMLFormElement);
    await waitFor(() => expect(mockedRecord).toHaveBeenCalledTimes(1));
    finish(ACTIVE);
    await waitFor(() => expect(mockedRecord).toHaveBeenCalledTimes(1));
  });

  it('confirms before ending a split', async () => {
    mockedGetSplit.mockResolvedValueOnce(ACTIVE);
    mockedEnd.mockResolvedValueOnce({ ...INACTIVE, closedRounds: 1 });

    render(
      <SplitPaymentsPanel
        bookingId="bk-1"
        seatCount={3}
        balanceDueInr={6000}
        getToken={getToken}
      />,
    );

    await screen.findByText('Anu');
    fireEvent.click(screen.getByRole('button', { name: 'End split' }));
    expect(screen.getByText('End the split? Payments stay recorded.')).toBeInTheDocument();
    expect(mockedEnd).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Confirm end split' }));
    await waitFor(() => {
      expect(mockedEnd).toHaveBeenCalledWith('token-abc', 'bk-1');
    });
  });

  it('creates a share payment link with WhatsApp anchor and copies all owing links', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    mockedGetSplit.mockResolvedValueOnce({
      ...ACTIVE,
      shares: ACTIVE.shares.map((s, idx) =>
        idx === 0 ? { ...s, linkActive: true, linkExpiresAt: '2027-01-05T10:00:00Z' } : s,
      ),
    });
    mockedCreateLink.mockResolvedValueOnce({
      shareId: 'sh-1',
      label: 'Anu',
      url: 'https://rawescape.in/pay#t=tok1',
      expiresAt: '2027-01-05T10:00:00Z',
    });
    mockedCreateAllLinks.mockResolvedValueOnce({
      links: [
        {
          shareId: 'sh-1',
          label: 'Anu',
          url: 'https://rawescape.in/pay#t=tok1',
          expiresAt: '2027-01-05T10:00:00Z',
        },
        {
          shareId: 'sh-2',
          label: 'Bala',
          url: 'https://rawescape.in/pay#t=tok2',
          expiresAt: '2027-01-05T10:00:00Z',
        },
      ],
    });

    render(
      <SplitPaymentsPanel
        bookingId="bk-1"
        seatCount={3}
        balanceDueInr={6000}
        tripTitle="Netravathi Peak"
        getToken={getToken}
      />,
    );

    await screen.findByText('Anu');
    expect(screen.getAllByText(/Link active until/i).length).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole('button', { name: 'Create payment link for Anu' }));
    const input = (await screen.findByLabelText('Payment link for Anu')) as HTMLInputElement;
    expect(input.value).toBe('https://rawescape.in/pay#t=tok1');

    const waLink = screen.getByRole('link', { name: 'WhatsApp' });
    expect(waLink.getAttribute('href')).toBe(
      `https://wa.me/?text=${encodeURIComponent(
        'Hi Anu, here is your payment link for Netravathi Peak: https://rawescape.in/pay#t=tok1',
      )}`,
    );
    expect(waLink.getAttribute('target')).toBe('_blank');

    fireEvent.click(screen.getByRole('button', { name: 'Links for everyone who owes' }));
    const copyAllBtn = await screen.findByRole('button', { name: 'Copy all' });
    fireEvent.click(copyAllBtn);

    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith(
        'Anu – https://rawescape.in/pay#t=tok1\nBala – https://rawescape.in/pay#t=tok2',
      );
    });
  });
});
