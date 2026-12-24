import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { HelmetProvider } from 'react-helmet-async';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { WaitlistOfferPage } from '../src/pages/WaitlistOfferPage';
import { ApiError } from '../src/services/apiError';
import * as landingApi from '../src/services/landingApi';
import * as waitlistOffersApi from '../src/services/waitlistOffersApi';

vi.mock('../src/services/waitlistOffersApi', () => ({
  resolveWaitlistOffer: vi.fn(),
  acceptWaitlistOffer: vi.fn(),
  declineWaitlistOffer: vi.fn(),
}));

vi.mock('../src/services/landingApi', () => ({
  fetchRefundRules: vi.fn(),
}));

function renderPage() {
  return render(
    <HelmetProvider>
      <MemoryRouter initialEntries={['/waitlist-offer']}>
        <Routes>
          <Route path="/waitlist-offer" element={<WaitlistOfferPage />} />
          <Route
            path="/booking/:bookingId"
            element={<div data-testid="booking-redirect-target">Booking page</div>}
          />
        </Routes>
      </MemoryRouter>
    </HelmetProvider>,
  );
}

describe('WaitlistOfferPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(landingApi.fetchRefundRules).mockResolvedValue(null);
    window.history.replaceState(null, '', '/waitlist-offer');
  });

  it('strips hash token, shows hold countdown, and redirects on accept', async () => {
    window.history.replaceState(null, '', '/waitlist-offer#t=offer-tok-123456');
    const expiresAt = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();

    vi.mocked(waitlistOffersApi.resolveWaitlistOffer).mockResolvedValue({
      tripTitle: 'Netravathi Peak',
      tripSlug: 'netravathi-peak',
      pricePerSeatInr: 2500,
      packages: [],
      batchCode: 'NET-202',
      startDate: '2027-01-10',
      endDate: '2027-01-12',
      seatsRequested: 2,
      status: 'OFFERED',
      expiresAt,
      firstName: 'Asha',
    });
    vi.mocked(waitlistOffersApi.acceptWaitlistOffer).mockResolvedValue({
      publicReference: 'RE-ABCDEF1234',
      lookupToken: 'signed-tok-xyz',
    });

    renderPage();

    await waitFor(() => {
      expect(waitlistOffersApi.resolveWaitlistOffer).toHaveBeenCalledWith(
        'offer-tok-123456',
        expect.anything(),
      );
    });
    expect(window.location.hash).toBe('');
    expect(await screen.findByText(/We're holding 2 seats for you/i)).toBeInTheDocument();
    expect(screen.getByText(/these seats become your reservation and you pay/i)).toBeInTheDocument();
    expect(screen.getByText(/confirmed only after payment/i)).toBeInTheDocument();
    
    const countdown = screen.getByRole('status');
    expect(countdown).toHaveAttribute('aria-live', 'polite');
    expect(countdown.textContent).toMatch(/left/i);

    fireEvent.click(screen.getByRole('button', { name: /Accept & reserve seats/i }));

    await waitFor(() => {
      expect(waitlistOffersApi.acceptWaitlistOffer).toHaveBeenCalledWith('offer-tok-123456', {
        acceptedPolicyId: null,
        packageId: null,
      });
    });
    expect(await screen.findByTestId('booking-redirect-target')).toBeInTheDocument();
  });

  it('requires confirmation before declining and renders declined state', async () => {
    window.history.replaceState(null, '', '/waitlist-offer#t=offer-tok-decline');
    vi.mocked(waitlistOffersApi.resolveWaitlistOffer).mockResolvedValue({
      tripTitle: 'Kodikuthimala',
      tripSlug: 'netravathi-peak',
      pricePerSeatInr: 2500,
      packages: [],
      batchCode: 'KOD-101',
      startDate: '2027-02-01',
      endDate: '2027-02-02',
      seatsRequested: 1,
      status: 'OFFERED',
      expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
      firstName: 'Ravi',
    });
    vi.mocked(waitlistOffersApi.declineWaitlistOffer).mockResolvedValue({
      tripTitle: 'Kodikuthimala',
      tripSlug: 'netravathi-peak',
      pricePerSeatInr: 2500,
      packages: [],
      batchCode: 'KOD-101',
      startDate: '2027-02-01',
      endDate: '2027-02-02',
      seatsRequested: 1,
      status: 'DECLINED',
      expiresAt: null,
      firstName: 'Ravi',
    });

    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: /Decline offer/i }));
    expect(waitlistOffersApi.declineWaitlistOffer).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: /Yes, decline and release seats/i }));
    await waitFor(() => {
      expect(waitlistOffersApi.declineWaitlistOffer).toHaveBeenCalledWith('offer-tok-decline');
    });
    expect(await screen.findByRole('heading', { name: /Offer declined/i })).toBeInTheDocument();
  });

  it('shows expired state and invalid link state', async () => {
    window.history.replaceState(null, '', '/waitlist-offer#t=expired-tok-999');
    vi.mocked(waitlistOffersApi.resolveWaitlistOffer).mockResolvedValueOnce({
      tripTitle: 'Wayanad',
      tripSlug: 'netravathi-peak',
      pricePerSeatInr: 2500,
      packages: [],
      batchCode: 'WAY-01',
      startDate: '2027-03-01',
      endDate: '2027-03-02',
      seatsRequested: 2,
      status: 'EXPIRED',
      expiresAt: new Date(Date.now() - 60_000).toISOString(),
      firstName: 'Meera',
    });

    const first = renderPage();
    expect(
      await screen.findByRole('heading', { name: /This offer has expired/i }),
    ).toBeInTheDocument();
    first.unmount();

    window.history.replaceState(null, '', '/waitlist-offer#t=bad-tok-000');
    vi.mocked(waitlistOffersApi.resolveWaitlistOffer).mockRejectedValueOnce(
      new ApiError('This offer link is not valid.', 410, 'waitlist_offer_invalid'),
    );
    renderPage();
    expect(await screen.findByText('This offer link is not valid.')).toBeInTheDocument();
  });
  it('asks for a package and the refund rules before accepting, like checkout', async () => {
    window.history.replaceState(null, '', '/waitlist-offer#t=offer-tok-777777');
    vi.mocked(waitlistOffersApi.resolveWaitlistOffer).mockResolvedValue({
      tripTitle: 'Kedarkantha',
      tripSlug: 'kedarkantha',
      pricePerSeatInr: 9000,
      packages: [
        { id: 'pkg-dorm', name: 'Dorm stay', priceInr: 9000 },
        { id: 'pkg-tent', name: 'Tent stay', priceInr: 9800 },
      ],
      batchCode: 'KED-01',
      startDate: '2027-01-10',
      endDate: '2027-01-14',
      seatsRequested: 1,
      status: 'OFFERED',
      expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
      firstName: 'Ravi',
    });
    vi.mocked(landingApi.fetchRefundRules).mockResolvedValue({
      policyId: 'pol-1',
      name: 'Standard',
      effectiveFrom: '2026-12-01',
      rules: {
        tiers: [{ minDaysBefore: 7, refundPercent: 50 }],
        operatorRefundPercent: 100,
        weatherRefundPercent: 50,
        noShowRefundPercent: 0,
      },
    });
    vi.mocked(waitlistOffersApi.acceptWaitlistOffer).mockResolvedValue({
      publicReference: 'RE-PKG0000001',
      lookupToken: 'tok',
    });
    renderPage();

    expect(await screen.findByText('Cancellation and refund rules')).toBeInTheDocument();
    const accept = screen.getByRole('button', { name: /Accept & reserve seats/i });
    fireEvent.click(accept);
    expect(await screen.findByRole('alert')).toHaveTextContent('Choose a package first.');

    fireEvent.click(screen.getByRole('radio', { name: /Tent stay/i }));
    fireEvent.click(accept);
    expect(await screen.findByRole('alert')).toHaveTextContent(/accept the cancellation/i);
    expect(waitlistOffersApi.acceptWaitlistOffer).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('checkbox', { name: /I have read and accept/i }));
    fireEvent.click(accept);
    await waitFor(() => {
      expect(waitlistOffersApi.acceptWaitlistOffer).toHaveBeenCalledWith('offer-tok-777777', {
        acceptedPolicyId: 'pol-1',
        packageId: 'pkg-tent',
      });
    });
  });
});
