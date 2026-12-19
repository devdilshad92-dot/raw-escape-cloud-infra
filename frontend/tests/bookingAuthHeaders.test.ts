import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchAdminBookings, fetchAdminLeads } from '../src/services/adminCmsApi';
import { bookingAuthHeaders, fetchBookingByReference } from '../src/services/bookingApi';
import { holdsSeats, isTravelling } from '../src/utils/bookingStatus';

describe('personal details stay out of URLs', () => {
  afterEach(() => vi.restoreAllMocks());

  it('sends the booking token and email in headers', async () => {
    const spy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}'));
    await fetchBookingByReference('RE-1', { token: 'tok', email: 'a@example.com' });
    const [url, init] = spy.mock.calls[0];
    expect(String(url)).not.toMatch(/tok|example/);
    expect(init?.headers).toMatchObject({
      'X-Booking-Token': 'tok',
      'X-Booking-Email': 'a@example.com',
    });
  });

  it('escapes an email a header cannot carry instead of failing', () => {
    const value = bookingAuthHeaders({ email: 'അ@example.com' })['X-Booking-Email'];
    expect(() => new Headers({ 'X-Booking-Email': value })).not.toThrow();
  });

  it('sends typed booking and lead searches in the body', async () => {
    const spy = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async () => new Response('[]'));
    await fetchAdminBookings('t', { search: ' Asha ', status: 'ALL' });
    await fetchAdminLeads('t', { search: '98450', assignee: 'me', followUp: 'today' });
    for (const [url] of spy.mock.calls) expect(String(url)).not.toContain('?');
    expect(JSON.parse(String(spy.mock.calls[0][1]?.body))).toMatchObject({
      search: 'Asha',
      status: null,
    });
    expect(JSON.parse(String(spy.mock.calls[1][1]?.body))).toMatchObject({
      search: '98450',
      assignee: 'me',
      followUp: 'today',
    });
  });
});

describe('booking status groups', () => {
  it('keeps a partly refunded customer on the trip', () => {
    expect(isTravelling('PARTIALLY_REFUNDED')).toBe(true);
    expect(holdsSeats('COMPLETED')).toBe(true);
    for (const closed of ['CANCELLED', 'REFUNDED', 'EXPIRED', 'RESERVED']) {
      expect(holdsSeats(closed)).toBe(false);
    }
  });
});
