import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { vi } from 'vitest';
import { LoyaltySettingsPanel } from '../src/components/admin/loyalty/LoyaltySettingsPanel';

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('LoyaltySettingsPanel', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('loads settings, updates the worked example live, and saves', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/api/admin/loyalty/settings') && (!init?.method || init.method === 'GET')) {
        return json({
          enabled: false,
          pointsPer1000Inr: 0,
          inrPerPoint: 0,
          minRedeemPoints: 0,
          maxRedeemPercent: 0,
          expiryMonths: null,
          tiers: [],
        });
      }
      if (url.endsWith('/api/admin/loyalty/settings') && init?.method === 'PUT') {
        return json(JSON.parse(String(init.body)));
      }
      return json({ detail: 'not found' }, 404);
    });

    render(<LoyaltySettingsPanel getToken={async () => 'token-123'} />);

    const checkbox = await screen.findByLabelText(/Enable loyalty programme/i);
    fireEvent.click(checkbox);
    fireEvent.change(screen.getByLabelText(/Points earned per ₹1,000/i), {
      target: { value: '50' },
    });
    fireEvent.change(screen.getByLabelText(/Rupee value per point/i), {
      target: { value: '2' },
    });
    fireEvent.change(screen.getByLabelText(/Max redeem % of trip fare/i), {
      target: { value: '20' },
    });

    // Worked example for ₹5,000 booking: 250 pts (₹500 value), max discount ₹1,000
    expect(screen.getByText(/250 pts/i)).toBeInTheDocument();
    expect(screen.getByText(/₹500 value/i)).toBeInTheDocument();
    expect(screen.getByText(/20% cap/i)).toBeInTheDocument();
    expect(screen.getAllByText(/₹1,000/).length).toBeGreaterThanOrEqual(2);

    fireEvent.click(screen.getByRole('button', { name: /Save loyalty settings/i }));

    await waitFor(() => {
      expect(screen.getByText(/Loyalty settings saved/i)).toBeInTheDocument();
    });
    const putCall = fetchMock.mock.calls.find((c) => c[1]?.method === 'PUT');
    expect(putCall).toBeTruthy();
  });

  it('needs a cap when points have a value, and a name for every tier', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
      json({
        enabled: true,
        pointsPer1000Inr: 50,
        inrPerPoint: 0.25,
        minRedeemPoints: 0,
        maxRedeemPercent: 0,
        expiryMonths: null,
        tiers: [],
      }),
    );
    render(<LoyaltySettingsPanel getToken={async () => 'token-123'} />);
    const save = await screen.findByRole('button', { name: /Save loyalty settings/i });
    fireEvent.click(save);
    expect(screen.getByRole('alert')).toHaveTextContent(/maximum share/i);
    fireEvent.change(screen.getByLabelText(/Max redeem %/i), { target: { value: '20' } });
    fireEvent.click(screen.getByRole('button', { name: /Add tier/i }));
    fireEvent.click(save);
    expect(screen.getByRole('alert')).toHaveTextContent(/every tier a name/i);
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'PUT')).toBe(false);
  });
});
