import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { ApiError } from '../src/services/apiError';
import { createCheckInQueue } from '../src/utils/checkInQueue';

describe('checkInQueue', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
    sessionStorage.clear();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('keeps newest value per traveller and stores nothing in browser storage', async () => {
    const send = vi.fn().mockResolvedValue({});
    const counts: number[] = [];
    const queue = createCheckInQueue(send, { onCountChange: (c) => counts.push(c) });

    queue.enqueue({
      bookingId: 'b1',
      travelerId: 't1',
      checkedIn: true,
      occurredAt: '2026-12-19T05:00:00.000Z',
    });
    queue.enqueue({
      bookingId: 'b1',
      travelerId: 't1',
      checkedIn: false,
      occurredAt: '2026-12-19T05:01:00.000Z',
    });

    expect(queue.getCount()).toBe(1);
    expect(queue.getItems()[0].checkedIn).toBe(false);
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);

    await queue.flush();
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith({
      bookingId: 'b1',
      travelerId: 't1',
      checkedIn: false,
      occurredAt: '2026-12-19T05:01:00.000Z',
    });
    expect(queue.getCount()).toBe(0);
  });

  it('drops 4xx items and reports the error while continuing to flush later items', async () => {
    const onRejected = vi.fn();
    const onSynced = vi.fn();
    const send = vi
      .fn()
      .mockRejectedValueOnce(new ApiError('Booking cancelled', 409))
      .mockResolvedValueOnce({});

    const queue = createCheckInQueue(send, { onRejected, onSynced });
    queue.enqueue({
      bookingId: 'b1',
      travelerId: 't1',
      checkedIn: true,
      occurredAt: '2026-12-19T05:00:00.000Z',
    });
    queue.enqueue({
      bookingId: 'b2',
      travelerId: 't2',
      checkedIn: true,
      occurredAt: '2026-12-19T05:00:10.000Z',
    });

    await queue.flush();
    expect(queue.getCount()).toBe(0);
    expect(onRejected).toHaveBeenCalledTimes(1);
    expect(onRejected).toHaveBeenCalledWith(expect.objectContaining({ bookingId: 'b1' }), 'Booking cancelled');
    expect(onSynced).toHaveBeenCalledTimes(1);
    expect(onSynced).toHaveBeenCalledWith(expect.objectContaining({ bookingId: 'b2' }));
  });

  it('retries in order on online event and every 20 seconds after transient failure', async () => {
    const send = vi
      .fn()
      .mockRejectedValueOnce(new Error('Network down'))
      .mockResolvedValueOnce({});

    const queue = createCheckInQueue(send);
    queue.start();
    queue.enqueue({
      bookingId: 'b1',
      travelerId: 't1',
      checkedIn: true,
      occurredAt: '2026-12-19T05:00:00.000Z',
    });

    await queue.flush();
    expect(queue.getCount()).toBe(1);

    await vi.advanceTimersByTimeAsync(20_000);
    expect(send).toHaveBeenCalledTimes(2);
    expect(queue.getCount()).toBe(0);

    queue.stop();
  });

  it('flushes when the browser fires the online event', async () => {
    const send = vi.fn().mockResolvedValue({});
    const queue = createCheckInQueue(send);
    queue.start();
    queue.enqueue({
      bookingId: 'b1',
      checkedIn: true,
      occurredAt: '2026-12-19T05:00:00.000Z',
    });

    window.dispatchEvent(new Event('online'));
    await Promise.resolve();
    expect(send).toHaveBeenCalledTimes(1);
    queue.stop();
  });

  it('keeps check-ins through an expired session or rate limit', async () => {
    const onRejected = vi.fn();
    const send = vi
      .fn()
      .mockRejectedValueOnce(new ApiError('Session expired', 401))
      .mockRejectedValueOnce(new ApiError('Slow down', 429))
      .mockResolvedValueOnce({});
    const queue = createCheckInQueue(send, { onRejected });
    queue.enqueue({ bookingId: 'b1', checkedIn: true, occurredAt: '2026-12-19T05:00:00.000Z' });
    await queue.flush();
    await queue.flush();
    expect(queue.getCount()).toBe(1);
    await queue.flush();
    expect(queue.getCount()).toBe(0);
    expect(onRejected).not.toHaveBeenCalled();
  });

  it('lets a whole-booking change replace older values for its travellers', () => {
    const queue = createCheckInQueue(vi.fn());
    const at = (s: number) => `2026-12-19T05:00:${String(s).padStart(2, '0')}.000Z`;
    queue.enqueue({ bookingId: 'b1', travelerId: 't1', checkedIn: true, occurredAt: at(1) });
    queue.enqueue({ bookingId: 'b2', travelerId: 't9', checkedIn: true, occurredAt: at(2) });
    queue.enqueue({ bookingId: 'b1', checkedIn: false, occurredAt: at(3) });
    queue.enqueue({ bookingId: 'b1', travelerId: 't2', checkedIn: true, occurredAt: at(4) });
    expect(queue.getItems().map((i) => [i.bookingId, i.travelerId, i.checkedIn])).toEqual([
      ['b2', 't9', true],
      ['b1', undefined, false],
      ['b1', 't2', true],
    ]);
  });
});
