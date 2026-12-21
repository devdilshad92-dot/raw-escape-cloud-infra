import { describe, expect, it } from 'vitest';
import { canBookOnline, seatsLeftLabel } from '../src/utils/batchSeats';

describe('canBookOnline', () => {
  it('needs free seats and an open booking window', () => {
    expect(canBookOnline({ seatsLeft: 3 })).toBe(true);
    expect(canBookOnline({ seatsLeft: 0 })).toBe(false);
    expect(canBookOnline({ seatsLeft: 3, bookingClosed: true })).toBe(false);
  });
});

it('uses the singular only for the last available seat', () => {
  expect([0, 1, 2].map(seatsLeftLabel)).toEqual(['0 seats left', '1 seat left', '2 seats left']);
});
