import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AdminOnlineBookingSwitch } from '../src/components/admin/AdminOnlineBookingSwitch';

describe('AdminOnlineBookingSwitch', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('pauses with a message, saves an updated message, and resumes online booking', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/api/admin/online-booking') && (!init?.method || init.method === 'GET')) {
        return new Response(JSON.stringify({ enabled: true, message: null }), { status: 200 });
      }
      if (url.endsWith('/api/admin/online-booking') && init?.method === 'PUT') {
        const body = JSON.parse(String(init.body));
        return new Response(JSON.stringify(body), { status: 200 });
      }
      return new Response(JSON.stringify({ error: { message: 'Unexpected call' } }), {
        status: 500,
      });
    });

    const getToken = vi.fn().mockResolvedValue('ops-token');
    render(<AdminOnlineBookingSwitch getToken={getToken} canManage />);

    expect(await screen.findByText('Open')).toBeInTheDocument();
    expect(
      screen.getByText(
        'Pausing stops new website reservations only. Existing bookings, payments and offline bookings keep working.',
      ),
    ).toBeInTheDocument();

    const input = screen.getByLabelText('Message shown to customers');
    fireEvent.change(input, { target: { value: '  Paused for permit updates.  ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Pause online booking' }));

    expect(await screen.findByText('Paused')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Online booking paused.');
    expect(screen.getByRole('button', { name: 'Save message' })).toBeInTheDocument();

    const pauseCall = fetchSpy.mock.calls.find(([, init]) => init?.method === 'PUT');
    expect(JSON.parse(String(pauseCall?.[1]?.body))).toEqual({
      enabled: false,
      message: 'Paused for permit updates.',
    });

    fireEvent.click(screen.getByRole('button', { name: 'Resume online booking' }));
    expect(await screen.findByText('Open')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Online booking resumed.');
  });

  it('shows an error alert and never displays Open when loading fails', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ error: { message: 'Server unavailable' } }), {
        status: 500,
      }),
    );

    const getToken = vi.fn().mockResolvedValue('ops-token');
    render(<AdminOnlineBookingSwitch getToken={getToken} canManage />);

    expect(await screen.findByRole('alert')).toHaveTextContent('Server unavailable');
    expect(screen.queryByText('Open')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Pause online booking' })).not.toBeInTheDocument();
  });

  it('renders status only without inputs or buttons when canManage is false', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({ enabled: false, message: 'Temporarily closed for maintenance.' }),
        { status: 200 },
      ),
    );

    const getToken = vi.fn().mockResolvedValue('finance-token');
    render(<AdminOnlineBookingSwitch getToken={getToken} canManage={false} />);

    expect(await screen.findByText('Paused')).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByText(/Temporarily closed for maintenance\./)).toBeInTheDocument(),
    );
    expect(screen.queryByLabelText('Message shown to customers')).not.toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('pauses and resumes offers, and keeps points and credit for a super admin', async () => {
    const state: Record<string, unknown> = {
      enabled: true,
      message: null,
      onlinePaymentsPaused: false,
      promoCodesPaused: false,
      squadReferralsPaused: false,
      groupDiscountsPaused: false,
      loyaltyPaused: false,
      travelCreditPaused: false,
    };
    const sent: unknown[] = [];
    let fail = false;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      if (init?.method === 'PATCH') {
        expect(String(input)).toMatch(/\/api\/admin\/online-booking\/pauses$/);
        if (fail) {
          return new Response(JSON.stringify({ error: { message: 'Server unavailable' } }), {
            status: 500,
          });
        }
        const body = JSON.parse(String(init.body));
        sent.push(body);
        Object.assign(state, body);
      }
      return new Response(JSON.stringify(state), { status: 200 });
    });
    const getToken = vi.fn().mockResolvedValue('token');

    const ops = render(<AdminOnlineBookingSwitch getToken={getToken} canManage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Pause promo codes' }));
    expect(await screen.findByRole('button', { name: 'Resume promo codes' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Pause loyalty points' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Pause travel credit' })).not.toBeInTheDocument();
    ops.unmount();

    render(<AdminOnlineBookingSwitch getToken={getToken} canManage isSuperAdmin />);
    fireEvent.click(await screen.findByRole('button', { name: 'Resume promo codes' }));
    expect(await screen.findByRole('button', { name: 'Pause promo codes' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Pause group discounts' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Resume group discounts' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Pause group discounts' }));
    await screen.findByRole('button', { name: 'Resume group discounts' });
    fireEvent.click(screen.getByRole('button', { name: 'Pause travel credit' }));
    expect(await screen.findByRole('button', { name: 'Resume travel credit' })).toBeInTheDocument();
    expect(sent).toEqual([
      { promoCodesPaused: true },
      { promoCodesPaused: false },
      { groupDiscountsPaused: true },
      { groupDiscountsPaused: false },
      { groupDiscountsPaused: true },
      { travelCreditPaused: true },
    ]);

    // A failed save must not look paused.
    fail = true;
    fireEvent.click(screen.getByRole('button', { name: 'Pause online payments' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Server unavailable');
    expect(screen.getByRole('button', { name: 'Pause online payments' })).toBeInTheDocument();
  });
});
