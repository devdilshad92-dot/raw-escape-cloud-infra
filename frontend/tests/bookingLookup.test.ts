import { describe, expect, it } from 'vitest';
import { buildBookingLookupQuery } from '../src/utils/bookingLookup';

describe('buildBookingLookupQuery', () => {
  it('uses the signed token', () => {
    expect(buildBookingLookupQuery({ lookupToken: 'a+b', leadEmail: 'a@example.com' })).toBe(
      '?token=a%2Bb',
    );
  });

  it('never puts the email in the link when there is no token', () => {
    expect(buildBookingLookupQuery({ lookupToken: null, leadEmail: 'a@example.com' })).toBe('');
  });
});
