import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AdminWaitlistSection } from '../src/components/admin/AdminWaitlistSection';
import * as adminCmsApi from '../src/services/adminCmsApi';
import * as waitlistOffersApi from '../src/services/waitlistOffersApi';
import type { AdminWaitlistEntry } from '../src/types/admin';

vi.mock('../src/services/adminCmsApi', () => ({
  fetchAdminWaitlist: vi.fn(),
  deleteAdminWaitlistEntry: vi.fn(),
}));

vi.mock('../src/services/waitlistOffersApi', () => ({
  offerAdminWaitlistSeats: vi.fn(),
  withdrawAdminWaitlistOffer: vi.fn(),
  regenerateAdminWaitlistOfferLink: vi.fn(),
}));

const BASE_ENTRY: AdminWaitlistEntry = {
  id: 'w-1',
  batchId: 'b-1',
  batchCode: 'NET-01',
  tripTitle: 'Netravathi Peak',
  startDate: '2027-01-10',
  seatsLeft: 2,
  name: 'Asha Nair',
  email: 'asha@example.com',
  phone: '+919800000001',
  seatsRequested: 2,
  whatsappOptIn: true,
  notifiedAt: null,
  notificationStatus: null,
  offerStatus: 'WAITING',
  offeredAt: null,
  offerExpiresAt: null,
  offerBookingReference: null,
  createdAt: '2026-12-20T10:00:00Z',
};

describe('AdminWaitlistSection offer actions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('offers seats, shows one-time link with copy, regenerates, and withdraws', async () => {
    const offeredEntry: AdminWaitlistEntry = {
      ...BASE_ENTRY,
      seatsLeft: 0,
      offerStatus: 'OFFERED',
      offeredAt: '2026-12-21T10:00:00Z',
      offerExpiresAt: '2026-12-21T22:00:00Z',
      notificationStatus: 'skipped:offer_manual',
    };
    const expiredEntry: AdminWaitlistEntry = {
      ...offeredEntry,
      seatsLeft: 2,
      offerStatus: 'EXPIRED',
    };

    vi.mocked(adminCmsApi.fetchAdminWaitlist).mockResolvedValue([BASE_ENTRY]);
    vi.mocked(waitlistOffersApi.offerAdminWaitlistSeats).mockResolvedValue({
      entry: offeredEntry,
      offerUrl: 'https://rawescape.in/waitlist-offer#t=first-link',
    });
    vi.mocked(waitlistOffersApi.regenerateAdminWaitlistOfferLink).mockResolvedValue({
      entry: offeredEntry,
      offerUrl: 'https://rawescape.in/waitlist-offer#t=second-link',
    });
    vi.mocked(waitlistOffersApi.withdrawAdminWaitlistOffer).mockResolvedValue(expiredEntry);

    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });

    render(<AdminWaitlistSection getToken={async () => 'admin-jwt'} />);

    expect(await screen.findByText('WAITING')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Offer seats to Asha Nair/i }));

    await waitFor(() => {
      expect(waitlistOffersApi.offerAdminWaitlistSeats).toHaveBeenCalledWith('admin-jwt', 'w-1');
    });
    expect(screen.getByLabelText('Generated offer link')).toHaveValue(
      'https://rawescape.in/waitlist-offer#t=first-link',
    );
    expect(screen.getByText('OFFERED')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /^Copy$/i }));
    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith('https://rawescape.in/waitlist-offer#t=first-link');
    });

    fireEvent.click(screen.getByRole('button', { name: /Generate new offer link for Asha Nair/i }));
    await waitFor(() => {
      expect(waitlistOffersApi.regenerateAdminWaitlistOfferLink).toHaveBeenCalledWith(
        'admin-jwt',
        'w-1',
      );
    });
    expect(screen.getByLabelText('Generated offer link')).toHaveValue(
      'https://rawescape.in/waitlist-offer#t=second-link',
    );

    fireEvent.click(screen.getByRole('button', { name: /Withdraw offer for Asha Nair/i }));
    await waitFor(() => {
      expect(waitlistOffersApi.withdrawAdminWaitlistOffer).toHaveBeenCalledWith(
        'admin-jwt',
        'w-1',
      );
    });
    expect(screen.getByText('EXPIRED')).toBeInTheDocument();
  });

  it('shows accepted booking reference chip', async () => {
    vi.mocked(adminCmsApi.fetchAdminWaitlist).mockResolvedValue([
      {
        ...BASE_ENTRY,
        offerStatus: 'ACCEPTED',
        offerBookingReference: 'RE-XYZ1234567',
      },
    ]);

    render(<AdminWaitlistSection getToken={async () => 'admin-jwt'} />);

    expect(await screen.findByText('ACCEPTED')).toBeInTheDocument();
    expect(screen.getByText('RE-XYZ1234567')).toBeInTheDocument();
  });
});
