import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AdminPromoCodesSection } from '../src/components/admin/AdminPromoCodesSection';
import type { AdminPromoCode, AdminTrip } from '../src/types/admin';
import { getAllowedTabs, getRoleCapabilities } from '../src/utils/adminRoles';
import { parseGroupDiscount } from '../src/utils/groupDiscount';
import {
  EMPTY_PROMO_DRAFT,
  buildPromoPayload,
  describePromoDiscount,
  draftFromPromo,
  isoToLocalInput,
  localInputToIso,
} from '../src/utils/promoCodeForm';

const PROMO: AdminPromoCode = {
  id: 'p1',
  code: 'MONSOON10',
  description: 'Monsoon campaign',
  discountType: 'PERCENT',
  discountValue: 10,
  maxDiscountInr: 500,
  minSeats: 2,
  minSubtotalInr: null,
  startsAt: null,
  endsAt: null,
  maxUses: 50,
  maxUsesPerEmail: 1,
  isActive: true,
  tripIds: ['trip-1'],
  uses: 3,
  createdAt: '2026-11-01T00:00:00Z',
  updatedAt: '2026-11-01T00:00:00Z',
};

const TRIPS = [
  { id: 'trip-1', title: 'Netravathi Peak Trek' },
  { id: 'trip-2', title: 'Kedarkantha Trek' },
] as AdminTrip[];

const getToken = vi.fn(async () => 'token');

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(status === 204 ? null : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function bodyOf(init?: RequestInit): Record<string, unknown> {
  return JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('promo code form helpers', () => {
  it('builds a normalised payload from a valid draft', () => {
    const result = buildPromoPayload({
      ...EMPTY_PROMO_DRAFT,
      code: ' summer-25 ',
      description: '  ',
      discountValue: '25',
      maxDiscountInr: '1000',
      maxUses: '100',
      tripIds: ['trip-2'],
    });
    expect(result).toEqual({
      ok: true,
      payload: expect.objectContaining({
        code: 'SUMMER-25',
        description: null,
        discountType: 'PERCENT',
        discountValue: 25,
        maxDiscountInr: 1000,
        minSeats: 1,
        maxUses: 100,
        maxUsesPerEmail: null,
        tripIds: ['trip-2'],
      }),
    });
  });

  it.each([
    [{ code: 'AB' }, /3–32 letters/],
    [{ code: 'OK10', discountValue: '0' }, /above zero/],
    [{ code: 'OK10', discountValue: '95' }, /at most 90%/],
    [{ code: 'OK10', discountType: 'FLAT' as const, maxDiscountInr: '200' }, /only applies to percentage/],
    [{ code: 'OK10', minSeats: '21' }, /1–20/],
    [{ code: 'OK10', maxUses: '1.5' }, /Total uses/],
    [{ code: 'OK10', startsAt: '2026-12-10T10:00', endsAt: '2026-12-10T09:00' }, /end time/],
  ])('rejects invalid draft %#', (overrides, message) => {
    const result = buildPromoPayload({ ...EMPTY_PROMO_DRAFT, ...overrides });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(message);
  });

  it('round-trips datetime-local values through UTC ISO strings', () => {
    const iso = localInputToIso('2026-12-24T18:30');
    expect(iso).not.toBeNull();
    expect(isoToLocalInput(iso)).toBe('2026-12-24T18:30');
    expect(localInputToIso('')).toBeNull();
    expect(isoToLocalInput(null)).toBe('');
  });

  it('describes discounts and prefills drafts from saved codes', () => {
    expect(describePromoDiscount(PROMO)).toBe('10% off (max ₹500)');
    expect(describePromoDiscount({ discountType: 'FLAT', discountValue: 1500, maxDiscountInr: null })).toBe(
      '₹1,500 off',
    );
    const draft = draftFromPromo(PROMO);
    expect(draft).toMatchObject({ editingId: 'p1', code: 'MONSOON10', maxDiscountInr: '500', minSubtotalInr: '' });
  });
});

describe('parseGroupDiscount', () => {
  it('accepts both blank or a valid pair', () => {
    expect(parseGroupDiscount('', ' ')).toEqual({ ok: true, minSeats: null, percent: null });
    expect(parseGroupDiscount('4', '10')).toEqual({ ok: true, minSeats: 4, percent: 10 });
  });

  it.each([
    ['4', '', /both/],
    ['1', '10', /2–20/],
    ['4', '60', /1 to 50/],
    ['4', '7.5', /1 to 50/],
  ])('rejects %s seats / %s%%', (seats, percent, message) => {
    const result = parseGroupDiscount(seats, percent);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(message);
  });
});

describe('promo code role access', () => {
  it('limits the promo tab to operations, finance, and super admins', () => {
    expect(getAllowedTabs('super_admin')).toContain('promos');
    expect(getAllowedTabs('operations_manager')).toContain('promos');
    expect(getAllowedTabs('finance_manager')).toContain('promos');
    expect(getAllowedTabs('content_manager')).not.toContain('promos');
    expect(getRoleCapabilities('content_manager').canManagePromoCodes).toBe(false);
  });
});

describe('<AdminPromoCodesSection>', () => {
  it('lists codes with discount, scope, usage, and status', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(jsonResponse([PROMO]));
    render(<AdminPromoCodesSection getToken={getToken} trips={TRIPS} />);

    const row = (await screen.findByText('MONSOON10')).closest('tr');
    expect(row).not.toBeNull();
    const cells = within(row as HTMLElement);
    expect(cells.getByText('10% off (max ₹500)')).toBeInTheDocument();
    expect(cells.getByText(/2\+ travellers · 1 per email · Netravathi Peak Trek/)).toBeInTheDocument();
    expect(cells.getByText('3 / 50')).toBeInTheDocument();
    expect(cells.getByText('Live')).toBeInTheDocument();
  });

  it('shows the empty state and creates a code', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
      if (init?.method === 'POST') {
        return jsonResponse({ ...PROMO, id: 'p2', ...bodyOf(init), uses: 0 }, 201);
      }
      return jsonResponse([]);
    });
    render(<AdminPromoCodesSection getToken={getToken} trips={TRIPS} />);
    expect(await screen.findByText(/No promo codes yet/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'New Promo Code' }));
    fireEvent.change(screen.getByLabelText('Code'), { target: { value: 'flat500' } });
    fireEvent.change(screen.getByLabelText('Discount type'), { target: { value: 'FLAT' } });
    fireEvent.change(screen.getByLabelText('Discount (₹)'), { target: { value: '500' } });
    fireEvent.click(screen.getByLabelText('Kedarkantha Trek'));
    fireEvent.click(screen.getByRole('button', { name: 'Create Code' }));

    expect(await screen.findByText('Created FLAT500.')).toBeInTheDocument();
    const postCall = fetchSpy.mock.calls.find(([, init]) => init?.method === 'POST');
    expect(String(postCall?.[0])).toContain('/api/admin/promo-codes');
    expect(bodyOf(postCall?.[1])).toMatchObject({
      code: 'FLAT500',
      discountType: 'FLAT',
      discountValue: 500,
      maxDiscountInr: null,
      tripIds: ['trip-2'],
    });
  });

  it('blocks invalid input before calling the API', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(jsonResponse([]));
    render(<AdminPromoCodesSection getToken={getToken} trips={TRIPS} />);
    await screen.findByText(/No promo codes yet/);

    fireEvent.click(screen.getByRole('button', { name: 'New Promo Code' }));
    fireEvent.change(screen.getByLabelText('Code'), { target: { value: 'BIG' } });
    fireEvent.change(screen.getByLabelText('Discount (%)'), { target: { value: '95' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create Code' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(/at most 90%/);
    expect(fetchSpy.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false);
  });

  it('edits without resending the code and keeps trip scope when trips are unavailable', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
      if (init?.method === 'PATCH') return jsonResponse({ ...PROMO, ...bodyOf(init) });
      return jsonResponse([PROMO]);
    });
    render(<AdminPromoCodesSection getToken={getToken} trips={[]} />);

    fireEvent.click(await screen.findByRole('button', { name: 'Edit MONSOON10' }));
    expect(screen.getByLabelText('Code')).toBeDisabled();
    expect(screen.getByText(/Limited to 1 trip/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Discount (%)'), { target: { value: '15' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));

    expect(await screen.findByText('Saved MONSOON10.')).toBeInTheDocument();
    const patch = fetchSpy.mock.calls.find(([, init]) => init?.method === 'PATCH');
    expect(String(patch?.[0])).toContain('/api/admin/promo-codes/p1');
    const body = bodyOf(patch?.[1]);
    expect(body.discountValue).toBe(15);
    expect(body).not.toHaveProperty('code');
    expect(body).not.toHaveProperty('tripIds');
  });

  it('pauses a code and surfaces the conflict when deleting a used code', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
      if (init?.method === 'PATCH') return jsonResponse({ ...PROMO, isActive: false });
      if (init?.method === 'DELETE') {
        return jsonResponse(
          {
            error: {
              code: 'conflict',
              message: 'This promo code has been used. Deactivate it instead.',
            },
          },
          409,
        );
      }
      return jsonResponse([PROMO]);
    });
    render(<AdminPromoCodesSection getToken={getToken} trips={TRIPS} />);

    fireEvent.click(await screen.findByRole('button', { name: 'Pause MONSOON10' }));
    expect(await screen.findByText('MONSOON10 is paused.')).toBeInTheDocument();
    expect(screen.getByText('Paused')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Delete MONSOON10' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm delete MONSOON10' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/Deactivate it instead/);
    expect(screen.getByText('MONSOON10')).toBeInTheDocument();
  });

  it('shows a retryable load error', async () => {
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(jsonResponse({ error: { code: 'x', message: 'Boom' } }, 500))
      .mockResolvedValue(jsonResponse([PROMO]));
    render(<AdminPromoCodesSection getToken={getToken} trips={TRIPS} />);

    fireEvent.click(await screen.findByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('MONSOON10')).toBeInTheDocument();
  });
});
