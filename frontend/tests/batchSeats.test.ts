import { describe, expect, it } from 'vitest';
import { canBookOnline } from '../src/utils/batchSeats';

describe('canBookOnline', () => {
  it('needs free seats and an open booking window', () => {
    expect(canBookOnline({ seatsLeft: 3 })).toBe(true);
    expect(canBookOnline({ seatsLeft: 0 })).toBe(false);
    expect(canBookOnline({ seatsLeft: 3, bookingClosed: true })).toBe(false);
  });
});
